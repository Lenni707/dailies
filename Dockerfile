# syntax=docker/dockerfile:1

FROM rust:1.85-bookworm AS builder
WORKDIR /build

# Cache dependencies first
COPY server/Cargo.toml server/Cargo.lock ./
RUN mkdir -p src && echo 'fn main() {}' > src/main.rs
RUN cargo build --release && rm -rf src

# Build the real server binary
COPY server/src ./src
RUN touch src/main.rs && cargo build --release

FROM debian:bookworm-slim AS runtime
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --create-home --home-dir /app dailies \
    && mkdir -p /data /app/static \
    && chown -R dailies:dailies /data /app

WORKDIR /app
COPY --from=builder /build/target/release/dailies-server /usr/local/bin/dailies-server
COPY --chown=dailies:dailies index.html account.html style.css catalog.js app.js account.js manifest.webmanifest robots.txt sitemap.xml /app/static/
COPY --chown=dailies:dailies icons /app/static/icons

USER dailies
ENV PORT=8080 \
    STATIC_DIR=/app/static \
    DATABASE_PATH=/data/dailies.db \
    ALLOW_SIGNUP=true \
    COOKIE_SECURE=true

VOLUME ["/data"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD curl -fsS http://127.0.0.1:8080/api/health || exit 1

CMD ["dailies-server"]
