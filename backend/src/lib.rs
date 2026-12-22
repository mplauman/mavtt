use std::{env, fs, path::Path, sync::Arc, time::Duration};

use axum::{
    Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path as UrlPath, RawQuery, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, put},
};
use sha2::{Digest, Sha256};
use tower_http::services::ServeDir;

mod grid_estimator;
mod images;
mod room;
mod store;
mod ws;

use grid_estimator::{GridEstimate, GridEstimator};
use images::Kind;
use room::Room;

pub use room::OpenError;

pub mod proto {
    include!(concat!(env!("OUT_DIR"), "/mavtt.v1.rs"));
}

pub const MAX_MAP_BYTES: usize = 50 * 1024 * 1024;

pub const MAX_TOKEN_BYTES: usize = 10 * 1024 * 1024;

#[derive(Clone)]
struct AppState {
    room: Arc<Room>,
    estimator: Option<Arc<GridEstimator>>,
}

impl axum::extract::FromRef<AppState> for Arc<Room> {
    fn from_ref(state: &AppState) -> Self {
        state.room.clone()
    }
}
#[derive(Clone)]
pub struct Shutdown(Arc<Room>);

impl Shutdown {
    pub fn close_connections(&self) {
        self.0.close();
    }

    pub fn save(&self) {
        self.0.save();
    }
}

pub fn app(
    static_dir: impl AsRef<Path>,
    data_dir: impl AsRef<Path>,
) -> Result<(Router, Shutdown), OpenError> {
    app_with_leave_grace(static_dir, data_dir, room::DEFAULT_LEAVE_GRACE)
}

pub fn app_with_leave_grace(
    static_dir: impl AsRef<Path>,
    data_dir: impl AsRef<Path>,
    leave_grace: Duration,
) -> Result<(Router, Shutdown), OpenError> {
    let (room, saver) = Room::open(data_dir.as_ref(), leave_grace)?;
    let room = Arc::new(room);
    saver.run(Arc::downgrade(&room));
    let models_dir = env::var("MODELS_DIR").unwrap_or_else(|_| "/models".to_owned());
    let estimator = GridEstimator::load_from_dir(Path::new(&models_dir)).map(Arc::new);
    let state = AppState {
        room: room.clone(),
        estimator,
    };
    let router = Router::new()
        .route("/healthz", get(healthz))
        .route("/readyz", get(readyz))
        .route(
            "/api/map",
            put(put_map).layer(DefaultBodyLimit::max(MAX_MAP_BYTES)),
        )
        .route("/api/map/{id}", get(get_map))
        .route("/api/map/{id}/thumb", get(get_map_thumb))
        .route(
            "/api/token",
            put(put_token).layer(DefaultBodyLimit::max(MAX_TOKEN_BYTES)),
        )
        .route("/api/token/{id}", get(get_token_image))
        .route("/api/token/{id}/thumb", get(get_token_thumb))
        .route("/api/ws", get(ws::upgrade))
        .with_state(state)
        .fallback_service(ServeDir::new(static_dir));
    Ok((router, Shutdown(room)))
}

async fn healthz() -> StatusCode {
    StatusCode::OK
}

async fn readyz(State(room): State<Arc<Room>>) -> StatusCode {
    if room.is_closed() {
        StatusCode::SERVICE_UNAVAILABLE
    } else {
        StatusCode::OK
    }
}

async fn get_map(State(room): State<Arc<Room>>, UrlPath(id): UrlPath<String>) -> Response {
    serve_image(room, Kind::Map, &id).await
}

async fn get_map_thumb(State(room): State<Arc<Room>>, UrlPath(id): UrlPath<String>) -> Response {
    serve_thumb(room, Kind::Map, &id).await
}

async fn get_token_image(State(room): State<Arc<Room>>, UrlPath(id): UrlPath<String>) -> Response {
    serve_image(room, Kind::Token, &id).await
}

async fn get_token_thumb(State(room): State<Arc<Room>>, UrlPath(id): UrlPath<String>) -> Response {
    serve_thumb(room, Kind::Token, &id).await
}

async fn serve_image(room: Arc<Room>, kind: Kind, id: &str) -> Response {
    let Some(id) = parse_hex(id).filter(|id| room.holds_image(kind, id)) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let path = room.image_path(kind, &id);
    let bytes = match tokio::task::spawn_blocking(move || fs::read(path)).await {
        Ok(Ok(bytes)) => bytes,
        Ok(Err(e)) => {
            eprintln!("reading an image failed: {e}");
            return StatusCode::NOT_FOUND.into_response();
        }
        Err(_) => return StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    };
    image_response(bytes)
}

async fn serve_thumb(room: Arc<Room>, kind: Kind, id: &str) -> Response {
    let Some(id) = parse_hex(id).filter(|id| room.holds_image(kind, id)) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let bytes =
        match tokio::task::spawn_blocking(move || room.read_or_create_thumb(kind, &id)).await {
            Ok(Ok(bytes)) => bytes,
            Ok(Err(e)) => {
                eprintln!("reading a thumbnail failed: {e}");
                return StatusCode::NOT_FOUND.into_response();
            }
            Err(_) => return StatusCode::INTERNAL_SERVER_ERROR.into_response(),
        };
    image_response(bytes)
}

fn image_response(bytes: Vec<u8>) -> Response {
    let Some(content_type) = image_type(&bytes) else {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    };
    (
        [
            (header::CONTENT_TYPE, content_type),
            (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
        ],
        bytes,
    )
        .into_response()
}

async fn put_map(
    State(state): State<AppState>,
    RawQuery(query): RawQuery,
    bytes: Bytes,
) -> Response {
    let (id, estimate) = match store_map(&state, bytes).await {
        Ok(res) => res,
        Err(status) => return status.into_response(),
    };
    let name = query.as_deref().and_then(name_param).unwrap_or_default();
    let has_scene = state.room.add_map_with_transform(id, &name, estimate);
    protobuf(proto::MapUploaded {
        map: Some(proto::MapRef { id: id.to_vec() }),
        has_scene,
    })
}

async fn store_map(
    state: &AppState,
    bytes: Bytes,
) -> Result<([u8; 32], Option<GridEstimate>), StatusCode> {
    image_type(&bytes).ok_or(StatusCode::UNSUPPORTED_MEDIA_TYPE)?;
    let room = state.room.clone();
    let estimator = state.estimator.clone();
    tokio::task::spawn_blocking(move || {
        let id: [u8; 32] = Sha256::digest(&bytes).into();
        room.store_image(Kind::Map, &id, &bytes)?;
        let estimate = estimator.as_deref().and_then(|est| est.estimate(&bytes));
        Ok((id, estimate))
    })
    .await
    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
    .map_err(|e: std::io::Error| {
        eprintln!("storing an image failed: {e}");
        StatusCode::INTERNAL_SERVER_ERROR
    })
}

async fn put_token(State(room): State<Arc<Room>>, bytes: Bytes) -> Response {
    let id = match store_image(&room, Kind::Token, bytes).await {
        Ok(id) => id,
        Err(status) => return status.into_response(),
    };
    let has_token = room.add_token_image(id);
    protobuf(proto::TokenUploaded {
        image_id: id.to_vec(),
        has_token,
    })
}

async fn store_image(room: &Arc<Room>, kind: Kind, bytes: Bytes) -> Result<[u8; 32], StatusCode> {
    image_type(&bytes).ok_or(StatusCode::UNSUPPORTED_MEDIA_TYPE)?;
    let room = room.clone();
    tokio::task::spawn_blocking(move || {
        let id: [u8; 32] = Sha256::digest(&bytes).into();
        room.store_image(kind, &id, &bytes).map(|()| id)
    })
    .await
    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
    .map_err(|e| {
        eprintln!("storing an image failed: {e}");
        StatusCode::INTERNAL_SERVER_ERROR
    })
}

fn protobuf(message: impl prost::Message) -> Response {
    (
        [(header::CONTENT_TYPE, "application/x-protobuf")],
        message.encode_to_vec(),
    )
        .into_response()
}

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

fn name_param(query: &str) -> Option<String> {
    let value = query
        .split('&')
        .find_map(|pair| pair.strip_prefix("name="))?;
    let mut bytes = Vec::with_capacity(value.len());
    let mut rest = value.as_bytes();
    while let Some((&first, tail)) = rest.split_first() {
        match first {
            b'+' => bytes.push(b' '),
            b'%' => {
                let digits = tail.get(..2)?;
                let text = std::str::from_utf8(digits).ok()?;
                bytes.push(u8::from_str_radix(text, 16).ok()?);
                rest = &tail[2..];
                continue;
            }
            other => bytes.push(other),
        }
        rest = tail;
    }
    String::from_utf8(bytes).ok()
}

pub(crate) fn parse_hex(text: &str) -> Option<[u8; 32]> {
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
