use std::{path::Path, sync::Arc, time::Duration};

use axum::{
    Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path as UrlPath, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, put},
};
use sha2::{Digest, Sha256};
use tower_http::services::ServeDir;

mod room;
mod ws;

use room::{Image, Room};

/// Types generated from `proto/mavtt/v1/room.proto`.
pub mod proto {
    include!(concat!(env!("OUT_DIR"), "/mavtt.v1.rs"));
}

/// Largest accepted map upload; see docs/decisions/2026-12-12-map-upload-revised.md.
pub const MAX_MAP_BYTES: usize = 50 * 1024 * 1024;

/// Largest accepted token upload; see docs/decisions/2026-12-17-token-upload.md.
pub const MAX_TOKEN_BYTES: usize = 10 * 1024 * 1024;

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
        .route(
            "/api/token",
            put(put_token).layer(DefaultBodyLimit::max(MAX_TOKEN_BYTES)),
        )
        .route("/api/token/{id}", get(get_token_image))
        .route("/api/ws", get(ws::upgrade))
        .with_state(room.clone())
        .fallback_service(ServeDir::new(static_dir));
    (router, Shutdown(room))
}

async fn get_map(State(room): State<Arc<Room>>, UrlPath(id): UrlPath<String>) -> Response {
    serve_image(parse_hex(&id).and_then(|id| room.map(&id)))
}

async fn get_token_image(State(room): State<Arc<Room>>, UrlPath(id): UrlPath<String>) -> Response {
    serve_image(parse_hex(&id).and_then(|id| room.token_image(&id)))
}

fn serve_image(image: Option<Image>) -> Response {
    match image {
        Some(image) => (
            [
                (header::CONTENT_TYPE, image.content_type),
                // The URL names the content, so it can never change.
                (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
            ],
            image.bytes,
        )
            .into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

/// Keeps the image in the body and answers with a protobuf `MapUploaded`.
/// Shows it to nobody until a scene is made for it.
async fn put_map(State(room): State<Arc<Room>>, bytes: Bytes) -> Response {
    let image = match read_image(bytes).await {
        Ok(image) => image,
        Err(status) => return status.into_response(),
    };
    let id = image.id;
    let has_scene = room.add_map(image);
    protobuf(proto::MapUploaded {
        map: Some(proto::MapRef { id: id.to_vec() }),
        has_scene,
    })
}

/// Keeps the image in the body and answers with a protobuf `TokenUploaded`.
/// Shows it to nobody until a token is made for it.
async fn put_token(State(room): State<Arc<Room>>, bytes: Bytes) -> Response {
    let image = match read_image(bytes).await {
        Ok(image) => image,
        Err(status) => return status.into_response(),
    };
    let id = image.id;
    let has_token = room.add_token_image(image);
    protobuf(proto::TokenUploaded {
        image_id: id.to_vec(),
        has_token,
    })
}

/// `bytes` as an image named by its hash, unless it isn't a supported type.
async fn read_image(bytes: Bytes) -> Result<Image, StatusCode> {
    let content_type = image_type(&bytes).ok_or(StatusCode::UNSUPPORTED_MEDIA_TYPE)?;
    // Hashing 50 MiB takes long enough to stall other requests on this thread.
    let hashed = bytes.clone();
    let id = tokio::task::spawn_blocking(move || -> [u8; 32] { Sha256::digest(&hashed).into() })
        .await
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    Ok(Image {
        id,
        bytes,
        content_type,
    })
}

fn protobuf(message: impl prost::Message) -> Response {
    (
        [(header::CONTENT_TYPE, "application/x-protobuf")],
        message.encode_to_vec(),
    )
        .into_response()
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
