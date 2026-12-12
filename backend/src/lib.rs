use std::{
    path::Path,
    sync::{Arc, RwLock},
};

use axum::{
    Router,
    body::Bytes,
    extract::{DefaultBodyLimit, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::get,
};
use tower_http::services::ServeDir;

/// Largest accepted map upload; see docs/decisions/2026-12-12-map-upload.md.
pub const MAX_MAP_BYTES: usize = 50 * 1024 * 1024;

/// The current map image, held in memory.
#[derive(Clone)]
struct Map {
    bytes: Bytes,
    content_type: &'static str,
}

type SharedMap = Arc<RwLock<Option<Map>>>;

/// Builds the application: the HTTP API under `/api`, and the static frontend
/// from `static_dir` for everything else.
pub fn app(static_dir: impl AsRef<Path>) -> Router {
    let map: SharedMap = Arc::default();
    Router::new()
        .route("/api/hello", get(hello))
        .route(
            "/api/map",
            get(get_map)
                .put(put_map)
                .layer(DefaultBodyLimit::max(MAX_MAP_BYTES)),
        )
        .with_state(map)
        .fallback_service(ServeDir::new(static_dir))
}

async fn hello() -> &'static str {
    "Hello from the backend"
}

async fn get_map(State(map): State<SharedMap>) -> Response {
    let current = map.read().unwrap_or_else(|e| e.into_inner()).clone();
    match current {
        Some(Map {
            bytes,
            content_type,
        }) => (
            [
                (header::CONTENT_TYPE, content_type),
                (header::CACHE_CONTROL, "no-store"),
            ],
            bytes,
        )
            .into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn put_map(State(map): State<SharedMap>, bytes: Bytes) -> StatusCode {
    let Some(content_type) = image_type(&bytes) else {
        return StatusCode::UNSUPPORTED_MEDIA_TYPE;
    };
    *map.write().unwrap_or_else(|e| e.into_inner()) = Some(Map {
        bytes,
        content_type,
    });
    StatusCode::NO_CONTENT
}

/// Recognises PNG, JPEG and WebP by their leading bytes.
fn image_type(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}
