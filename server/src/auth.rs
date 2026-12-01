use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use axum::{
    extract::State,
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::IntoResponse,
    Json,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::sync::Arc;

use crate::AppState;

pub const SESSION_COOKIE: &str = "dailies_session";
pub const SESSION_TTL_SECS: i64 = 90 * 24 * 60 * 60; // 90 days

#[derive(Debug, Clone, Serialize)]
pub struct AuthUser {
    pub id: i64,
    pub username: String,
}

#[derive(Deserialize)]
pub struct AuthPayload {
    pub username: String,
    pub password: String,
    #[serde(default)]
    pub device_name: String,
}

#[derive(Serialize)]
pub struct AuthResponse {
    pub user: AuthUser,
    pub token: String,
}

#[derive(Serialize)]
pub struct MeResponse {
    pub user: Option<AuthUser>,
    pub signup_enabled: bool,
}

#[derive(Serialize)]
pub struct ErrorBody {
    pub error: String,
}

pub fn json_error(status: StatusCode, msg: impl Into<String>) -> axum::response::Response {
    (status, Json(ErrorBody { error: msg.into() })).into_response()
}

pub fn hash_token(token: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(token.as_bytes());
    let digest = hasher.finalize();
    URL_SAFE_NO_PAD.encode(digest)
}

fn generate_token() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

fn hash_password(password: &str) -> Result<String, String> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| e.to_string())
}

fn verify_password(password: &str, hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(hash) else {
        return false;
    };
    Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

fn validate_username(u: &str) -> Result<(), &'static str> {
    if u.len() < 3 || u.len() > 32 {
        return Err("Username must be 3–32 characters.");
    }
    if !u
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err("Username may only contain letters, numbers, _ and -.");
    }
    Ok(())
}

fn validate_password(p: &str) -> Result<(), &'static str> {
    if p.len() < 8 {
        return Err("Password must be at least 8 characters.");
    }
    if p.len() > 128 {
        return Err("Password is too long.");
    }
    Ok(())
}

pub fn client_ip(headers: &HeaderMap) -> String {
    if let Some(xff) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
        if let Some(first) = xff.split(',').next() {
            let trimmed = first.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
    }
    if let Some(real_ip) = headers.get("x-real-ip").and_then(|v| v.to_str().ok()) {
        let trimmed = real_ip.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    "unknown".to_string()
}

pub fn extract_token(headers: &HeaderMap) -> Option<String> {
    if let Some(auth) = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()) {
        if let Some(tok) = auth.strip_prefix("Bearer ").or_else(|| auth.strip_prefix("bearer ")) {
            let trimmed = tok.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    if let Some(cookie_hdr) = headers.get(header::COOKIE).and_then(|v| v.to_str().ok()) {
        for part in cookie_hdr.split(';') {
            let part = part.trim();
            if let Some((k, v)) = part.split_once('=') {
                if k.trim() == SESSION_COOKIE {
                    let val = v.trim();
                    if !val.is_empty() {
                        return Some(val.to_string());
                    }
                }
            }
        }
    }
    None
}

pub fn authenticate(state: &AppState, headers: &HeaderMap) -> Option<AuthUser> {
    let token = extract_token(headers)?;
    let token_hash = hash_token(&token);
    state
        .db
        .find_session_user(&token_hash)
        .ok()
        .flatten()
        .map(|(id, username)| AuthUser { id, username })
}

fn is_https(headers: &HeaderMap, force_secure: bool) -> bool {
    if force_secure {
        return true;
    }
    headers
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .map(|v| v.eq_ignore_ascii_case("https"))
        .unwrap_or(false)
}

fn session_cookie_header(token: &str, max_age: i64, secure: bool) -> HeaderValue {
    let sec = if secure { "; Secure" } else { "" };
    let val = format!(
        "{SESSION_COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age}{sec}"
    );
    HeaderValue::from_str(&val).unwrap()
}

pub async fn register(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(payload): Json<AuthPayload>,
) -> axum::response::Response {
    if !state.allow_signup {
        return json_error(StatusCode::FORBIDDEN, "Signups are currently disabled.");
    }
    let ip = client_ip(&headers);
    if !state.auth_limiter.check(&ip) {
        return json_error(StatusCode::TOO_MANY_REQUESTS, "Too many attempts. Try again in a minute.");
    }

    let username = payload.username.trim().to_string();
    if let Err(msg) = validate_username(&username) {
        return json_error(StatusCode::BAD_REQUEST, msg);
    }
    if let Err(msg) = validate_password(&payload.password) {
        return json_error(StatusCode::BAD_REQUEST, msg);
    }

    let password = payload.password;
    let hash_res = tokio::task::spawn_blocking(move || hash_password(&password)).await;
    let password_hash = match hash_res {
        Ok(Ok(h)) => h,
        _ => return json_error(StatusCode::INTERNAL_SERVER_ERROR, "Failed to secure password."),
    };

    let user = match state.db.create_user(&username, &password_hash) {
        Ok(Some(u)) => u,
        Ok(None) => return json_error(StatusCode::CONFLICT, "Username is already taken."),
        Err(e) => {
            tracing::error!("create_user error: {e}");
            return json_error(StatusCode::INTERNAL_SERVER_ERROR, "Database error.");
        }
    };

    let token = generate_token();
    let token_hash = hash_token(&token);
    let device = payload.device_name.chars().take(64).collect::<String>();
    if let Err(e) = state
        .db
        .create_session(&token_hash, user.id, &device, SESSION_TTL_SECS)
    {
        tracing::error!("create_session error: {e}");
        return json_error(StatusCode::INTERNAL_SERVER_ERROR, "Could not start session.");
    }

    let secure = is_https(&headers, state.cookie_secure);
    let mut resp = (
        StatusCode::CREATED,
        Json(AuthResponse {
            user: AuthUser {
                id: user.id,
                username: user.username,
            },
            token: token.clone(),
        }),
    )
        .into_response();
    resp.headers_mut().append(
        header::SET_COOKIE,
        session_cookie_header(&token, SESSION_TTL_SECS, secure),
    );
    resp
}

pub async fn login(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(payload): Json<AuthPayload>,
) -> axum::response::Response {
    let ip = client_ip(&headers);
    if !state.auth_limiter.check(&ip) {
        return json_error(StatusCode::TOO_MANY_REQUESTS, "Too many attempts. Try again in a minute.");
    }

    let username = payload.username.trim().to_string();
    if username.is_empty() || payload.password.is_empty() {
        return json_error(StatusCode::BAD_REQUEST, "Username and password are required.");
    }

    let user_opt = match state.db.find_user_by_username(&username) {
        Ok(u) => u,
        Err(e) => {
            tracing::error!("find_user error: {e}");
            return json_error(StatusCode::INTERNAL_SERVER_ERROR, "Database error.");
        }
    };

    let Some(user) = user_opt else {
        return json_error(StatusCode::UNAUTHORIZED, "Invalid username or password.");
    };

    let password = payload.password;
    let stored_hash = user.password_hash.clone();
    let valid = tokio::task::spawn_blocking(move || verify_password(&password, &stored_hash))
        .await
        .unwrap_or(false);

    if !valid {
        return json_error(StatusCode::UNAUTHORIZED, "Invalid username or password.");
    }

    let token = generate_token();
    let token_hash = hash_token(&token);
    let device = payload.device_name.chars().take(64).collect::<String>();
    if let Err(e) = state
        .db
        .create_session(&token_hash, user.id, &device, SESSION_TTL_SECS)
    {
        tracing::error!("create_session error: {e}");
        return json_error(StatusCode::INTERNAL_SERVER_ERROR, "Could not start session.");
    }

    let secure = is_https(&headers, state.cookie_secure);
    let mut resp = (
        StatusCode::OK,
        Json(AuthResponse {
            user: AuthUser {
                id: user.id,
                username: user.username,
            },
            token: token.clone(),
        }),
    )
        .into_response();
    resp.headers_mut().append(
        header::SET_COOKIE,
        session_cookie_header(&token, SESSION_TTL_SECS, secure),
    );
    resp
}

pub async fn logout(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> axum::response::Response {
    if let Some(token) = extract_token(&headers) {
        let token_hash = hash_token(&token);
        let _ = state.db.delete_session(&token_hash);
    }
    let secure = is_https(&headers, state.cookie_secure);
    let mut resp = (StatusCode::OK, Json(serde_json::json!({ "ok": true }))).into_response();
    resp.headers_mut()
        .append(header::SET_COOKIE, session_cookie_header("", 0, secure));
    resp
}

pub async fn me(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let user = authenticate(&state, &headers);
    Json(MeResponse {
        user,
        signup_enabled: state.allow_signup,
    })
}
