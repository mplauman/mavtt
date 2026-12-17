use std::{path::Path, sync::Arc, time::Duration};

use axum::{
    Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path as UrlPath, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, put},
};
use prost::Message as _;
use sha2::{Digest, Sha256};
use tower_http::services::ServeDir;

mod room;
mod ws;

use room::{Map, Room};

/// Types generated from `proto/mavtt/v1/room.proto`.
pub mod proto {
    include!(concat!(env!("OUT_DIR"), "/mavtt.v1.rs"));
}

/// Largest accepted map upload; see docs/decisions/2026-12-12-map-upload-revised.md.
pub const MAX_MAP_BYTES: usize = 50 * 1024 * 1024;

/// Closes the server's WebSockets, which would otherwise keep a graceful
/// shutdown waiting forever.
pub struct Shutdown(Arc<Room>);

impl Shutdown {
    pub fn close_connections(&self) {
        self.0.close();
    }
}

/// Builds the application: the HTTP API and WebSocket under `/api`, and the
/// static frontend from `static_dir` for everything else.
pub fn app(static_dir: impl AsRef<Path>) -> (Router, Shutdown) {
    app_with_leave_grace(static_dir, room::DEFAULT_LEAVE_GRACE)
}

/// Like [`app`], with a custom grace period before a closed connection leaves
/// the room's player list.
pub fn app_with_leave_grace(
    static_dir: impl AsRef<Path>,
    leave_grace: Duration,
) -> (Router, Shutdown) {
    let room = Arc::new(Room::with_leave_grace(leave_grace));
    let router = Router::new()
        .route(
            "/api/map",
            put(put_map).layer(DefaultBodyLimit::max(MAX_MAP_BYTES)),
        )
        .route("/api/map/{id}", get(get_map))
        .route("/api/ws", get(ws::upgrade))
        .with_state(room.clone())
        .fallback_service(ServeDir::new(static_dir));
    (router, Shutdown(room))
}

async fn get_map(State(room): State<Arc<Room>>, UrlPath(id): UrlPath<String>) -> Response {
    match parse_hex(&id).and_then(|id| room.map(&id)) {
        Some(map) => (
            [
                (header::CONTENT_TYPE, map.content_type),
                // The URL names the content, so it can never change.
                (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
            ],
            map.bytes,
        )
            .into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

/// Keeps the image in the body and answers with a protobuf `MapUploaded`.
/// Shows it to nobody until a scene is made for it.
async fn put_map(State(room): State<Arc<Room>>, bytes: Bytes) -> Response {
    let Some(content_type) = image_type(&bytes) else {
        return StatusCode::UNSUPPORTED_MEDIA_TYPE.into_response();
    };
    // Hashing 50 MiB takes long enough to stall other requests on this thread.
    let hashed = bytes.clone();
    let Ok(id) =
        tokio::task::spawn_blocking(move || -> [u8; 32] { Sha256::digest(&hashed).into() }).await
    else {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    };
    let has_scene = room.add_map(Map {
        id,
        bytes,
        content_type,
    });
    let body = proto::MapUploaded {
        map: Some(proto::MapRef { id: id.to_vec() }),
        has_scene,
    }
    .encode_to_vec();
    ([(header::CONTENT_TYPE, "application/x-protobuf")], body).into_response()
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

/// Parses a SHA-256 written as 64 lowercase hex digits.
fn parse_hex(text: &str) -> Option<[u8; 32]> {
    let digits = text.as_bytes();
    if digits.len() != 64 {
        return None;
    }
    let nibble = |d: u8| match d {
        b'0'..=b'9' => Some(d - b'0'),
        b'a'..=b'f' => Some(d - b'a' + 10),
        _ => None,
    };
    let mut id = [0; 32];
    for (byte, pair) in id.iter_mut().zip(digits.chunks_exact(2)) {
        *byte = nibble(pair[0])? << 4 | nibble(pair[1])?;
    }
    Some(id)
}
