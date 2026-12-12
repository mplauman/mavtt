use std::path::Path;

use axum::{Router, routing::get};
use tower_http::services::ServeDir;

/// Builds the application: the HTTP API under `/api`, and the static frontend
/// from `static_dir` for everything else.
pub fn app(static_dir: impl AsRef<Path>) -> Router {
    Router::new()
        .route("/api/hello", get(hello))
        .fallback_service(ServeDir::new(static_dir))
}

async fn hello() -> &'static str {
    "Hello from the backend"
}
