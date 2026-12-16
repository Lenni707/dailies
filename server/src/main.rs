mod auth;
mod db;
mod groups;
mod ratelimit;
mod sync;

use axum::{
    extract::Request,
    http::{header, HeaderValue, Method},
    middleware::{self, Next},
    response::Response,
    routing::{delete, get, post},
    Json, Router,
};
use std::net::SocketAddr;
use std::sync::Arc;
use tower_http::{
    cors::{AllowOrigin, CorsLayer},
    limit::RequestBodyLimitLayer,
    services::ServeDir,
    trace::TraceLayer,
};

use db::Database;
use ratelimit::RateLimiter;

pub struct AppState {
    pub db: Database,
    pub allow_signup: bool,
    pub cookie_secure: bool,
    pub auth_limiter: RateLimiter,
}

async fn health() -> Json<serde_json::Value> {
    Json(serde_json::json!({ "ok": true }))
}

fn env_bool(key: &str, default: bool) -> bool {
    match std::env::var(key) {
        Ok(v) => matches!(v.trim().to_lowercase().as_str(), "1" | "true" | "yes" | "on"),
        Err(_) => default,
    }
}

async fn no_stale_cache(req: Request, next: Next) -> Response {
    let path = req.uri().path().to_string();
    let mut resp = next.run(req).await;
    let is_static_app = path == "/"
        || path.ends_with(".html")
        || path.ends_with(".css")
        || path.ends_with(".js")
        || path.ends_with(".webmanifest")
        || path.ends_with(".xml")
        || path.ends_with(".txt");
    if is_static_app {
        resp.headers_mut().insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-cache, must-revalidate"),
        );
    }
    resp
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "dailies_server=info,tower_http=info".into()),
        )
        .init();

    let db_path = std::env::var("DATABASE_PATH").unwrap_or_else(|_| "./data/dailies.db".into());
    let static_dir = std::env::var("STATIC_DIR").unwrap_or_else(|_| "..".into());
    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(8080);
    let allow_signup = env_bool("ALLOW_SIGNUP", true);
    let cookie_secure = env_bool("COOKIE_SECURE", false);

    let db = Database::open(&db_path).expect("failed to open SQLite database");

    let state = Arc::new(AppState {
        db,
        allow_signup,
        cookie_secure,
        auth_limiter: RateLimiter::new(60, 15),
    });

    // Allow Android WebView origin, GitHub Pages, production domain, and local dev origins
    let allowed_origins = vec![
        HeaderValue::from_static("https://appassets.androidplatform.net"),
        HeaderValue::from_static("https://lenni707.github.io"),
        HeaderValue::from_static("https://dailies.okoloki.com"),
        HeaderValue::from_static("http://localhost:8080"),
        HeaderValue::from_static("http://127.0.0.1:8080"),
    ];
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::list(allowed_origins))
        .allow_methods([Method::GET, Method::POST, Method::PUT, Method::DELETE, Method::OPTIONS])
        .allow_headers([header::CONTENT_TYPE, header::AUTHORIZATION])
        .allow_credentials(true);

    let api = Router::new()
        .route("/health", get(health))
        .route("/auth/register", post(auth::register))
        .route("/auth/login", post(auth::login))
        .route("/auth/logout", post(auth::logout))
        .route("/auth/me", get(auth::me))
        .route("/sync", get(sync::get_sync).put(sync::put_sync))
        .route("/groups", get(groups::list_groups).post(groups::create_group))
        .route("/groups/join", post(groups::join_group))
        .route("/groups/{id}", delete(groups::delete_group))
        .route("/groups/{id}/leave", delete(groups::leave_group))
        .route("/groups/{id}/scores", get(groups::get_group_scores))
        .with_state(state);

    let app = Router::new()
        .nest("/api", api)
        .fallback_service(ServeDir::new(&static_dir).append_index_html_on_directories(true))
        .layer(middleware::from_fn(no_stale_cache))
        .layer(RequestBodyLimitLayer::new(2 * 1024 * 1024)) // 2 MiB max payload
        .layer(cors)
        .layer(TraceLayer::new_for_http());

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    tracing::info!(
        "Dailies server listening on http://{addr} (db={db_path}, static={static_dir}, allow_signup={allow_signup})"
    );
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("failed to bind TCP listener");
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .expect("server error");
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sig) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sig.recv().await;
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
    tracing::info!("Shutting down cleanly...");
}
