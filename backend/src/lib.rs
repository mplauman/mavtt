use std::{
    env, fs, io,
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant},
};

use axum::{
    Router,
    body::Bytes,
    extract::{DefaultBodyLimit, MatchedPath, Path as UrlPath, RawQuery, Request, State},
    http::{StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use sha2::{Digest, Sha256};
use tower_http::services::ServeDir;

mod grid_estimator;
mod images;
mod metrics;
mod reports;
mod room;
mod store;
#[cfg(test)]
mod test_support;
mod ws;

use grid_estimator::{GridEstimate, GridEstimator};
use images::Kind;
use metrics::Metrics;
use room::Room;

pub use room::{DEFAULT_LEAVE_GRACE, OpenError};

pub mod proto {
    include!(concat!(env!("OUT_DIR"), "/mavtt.v1.rs"));
}

pub const MAX_MAP_BYTES: usize = 50 * 1024 * 1024;

pub const MAX_TOKEN_BYTES: usize = 10 * 1024 * 1024;

pub const DEFAULT_WS_IDLE_TIMEOUT: Duration = Duration::from_secs(15 * 60);

pub const DEFAULT_WS_CHAOS_DROP_INTERVAL: Duration = Duration::from_secs(30 * 60);

#[derive(Clone, Copy, Debug)]
pub struct WsConfig {
    pub idle_timeout: Duration,
    pub chaos_drop_interval: Duration,
}

impl Default for WsConfig {
    fn default() -> Self {
        Self {
            idle_timeout: DEFAULT_WS_IDLE_TIMEOUT,
            chaos_drop_interval: DEFAULT_WS_CHAOS_DROP_INTERVAL,
        }
    }
}

/// Parses a duration environment variable, falling back to `default` when unset.
pub fn parse_duration_env(name: &str, default: Duration) -> io::Result<Duration> {
    match env::var(name) {
        Ok(raw) => parse_duration(&raw)
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, format!("{name}: {e}"))),
        Err(env::VarError::NotPresent) => Ok(default),
        Err(e) => Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("{name}: {e}"),
        )),
    }
}

pub fn parse_duration(raw: &str) -> Result<Duration, String> {
    let duration = humantime::parse_duration(raw.trim()).map_err(|e| e.to_string())?;
    if duration.is_zero() {
        Err("must be greater than zero".to_owned())
    } else {
        Ok(duration)
    }
}

#[derive(Clone)]
struct AppState {
    room: Arc<Room>,
    estimator: Option<Arc<GridEstimator>>,
    metrics: Metrics,
    data_dir: PathBuf,
    ws: WsConfig,
}

impl axum::extract::FromRef<AppState> for Arc<Room> {
    fn from_ref(state: &AppState) -> Self {
        state.room.clone()
    }
}

impl axum::extract::FromRef<AppState> for Metrics {
    fn from_ref(state: &AppState) -> Self {
        state.metrics.clone()
    }
}

impl axum::extract::FromRef<AppState> for WsConfig {
    fn from_ref(state: &AppState) -> Self {
        state.ws
    }
}

#[derive(Clone)]
pub struct Shutdown(Arc<Room>, Metrics);

impl Shutdown {
    pub fn close_connections(&self) {
        self.0.close();
    }

    pub fn save(&self) {
        self.0.save();
        self.1.shutdown();
    }
}

pub fn app(
    static_dir: impl AsRef<Path>,
    data_dir: impl AsRef<Path>,
) -> Result<(Router, Shutdown), OpenError> {
    app_with_config(
        static_dir,
        data_dir,
        room::DEFAULT_LEAVE_GRACE,
        WsConfig::default(),
    )
}

pub fn app_with_leave_grace(
    static_dir: impl AsRef<Path>,
    data_dir: impl AsRef<Path>,
    leave_grace: Duration,
) -> Result<(Router, Shutdown), OpenError> {
    app_with_config(static_dir, data_dir, leave_grace, WsConfig::default())
}

pub fn app_with_config(
    static_dir: impl AsRef<Path>,
    data_dir: impl AsRef<Path>,
    leave_grace: Duration,
    ws: WsConfig,
) -> Result<(Router, Shutdown), OpenError> {
    let metrics = Metrics::new().map_err(OpenError::Metrics)?;
    let (room, saver) = Room::open(data_dir.as_ref(), leave_grace, metrics.clone())?;
    let room = Arc::new(room);
    metrics.register_room_gauges(Arc::downgrade(&room));
    saver.run(Arc::downgrade(&room));
    let models_dir = env::var("MODELS_DIR").unwrap_or_else(|_| "/models".to_owned());
    let estimator = GridEstimator::load_from_dir(Path::new(&models_dir)).map(Arc::new);
    let state = AppState {
        room: room.clone(),
        estimator,
        metrics: metrics.clone(),
        data_dir: data_dir.as_ref().to_path_buf(),
        ws,
    };
    let router = Router::new()
        .route("/healthz", get(healthz))
        .route("/readyz", get(readyz))
        .route("/metrics", get(get_metrics))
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
        .route(
            "/api/border",
            put(put_border).layer(DefaultBodyLimit::max(MAX_TOKEN_BYTES)),
        )
        .route("/api/border/{id}", get(get_border_image))
        .route("/api/border/{id}/thumb", get(get_border_thumb))
        .route(
            "/api/report",
            post(post_report).layer(DefaultBodyLimit::max(reports::MAX_REPORT_BYTES)),
        )
        .route("/api/ws", get(ws::upgrade))
        .with_state(state)
        .fallback_service(ServeDir::new(static_dir))
        .layer(middleware::from_fn_with_state(
            metrics.clone(),
            track_http_metrics,
        ));
    Ok((router, Shutdown(room, metrics)))
}

async fn track_http_metrics(
    State(metrics): State<Metrics>,
    request: Request,
    next: Next,
) -> Response {
    let method = request.method().as_str().to_owned();
    let route = request
        .extensions()
        .get::<MatchedPath>()
        .map_or("/*", MatchedPath::as_str)
        .to_owned();
    let started = Instant::now();
    let response = next.run(request).await;
    metrics.record_http(
        &method,
        &route,
        response.status().as_u16(),
        started.elapsed(),
    );
    response
}

async fn get_metrics(State(metrics): State<Metrics>) -> Response {
    match metrics.render_prometheus() {
        Ok(body) => ([(header::CONTENT_TYPE, prometheus::TEXT_FORMAT)], body).into_response(),
        Err(e) => {
            eprintln!("encoding metrics failed: {e}");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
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

async fn get_border_image(State(room): State<Arc<Room>>, UrlPath(id): UrlPath<String>) -> Response {
    serve_image(room, Kind::Border, &id).await
}

async fn get_border_thumb(State(room): State<Arc<Room>>, UrlPath(id): UrlPath<String>) -> Response {
    serve_thumb(room, Kind::Border, &id).await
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
    let estimator = state.estimator.clone();
    let metrics = state.metrics.clone();
    store_uploaded_image(
        &state.room,
        &state.metrics,
        Kind::Map,
        bytes,
        move |bytes| {
            let started = Instant::now();
            let (estimate, outcome) = match estimator.as_deref() {
                Some(est) => match est.estimate(bytes) {
                    Some(estimate) => (Some(estimate), "estimated"),
                    None => (None, "skipped"),
                },
                None => (None, "disabled"),
            };
            metrics.record_grid_estimate(outcome, started.elapsed());
            estimate
        },
    )
    .await
}

async fn put_token(State(state): State<AppState>, bytes: Bytes) -> Response {
    let (id, ()) =
        match store_uploaded_image(&state.room, &state.metrics, Kind::Token, bytes, |_| ()).await {
            Ok(res) => res,
            Err(status) => return status.into_response(),
        };
    let has_token = state.room.add_token_image(id);
    protobuf(proto::TokenUploaded {
        image_id: id.to_vec(),
        has_token,
    })
}

async fn put_border(State(state): State<AppState>, bytes: Bytes) -> Response {
    let (id, ()) = match store_uploaded_image(
        &state.room,
        &state.metrics,
        Kind::Border,
        bytes,
        |_| (),
    )
    .await
    {
        Ok(res) => res,
        Err(status) => return status.into_response(),
    };
    let has_border = state.room.add_border_image(id);
    protobuf(proto::BorderUploaded {
        image_id: id.to_vec(),
        has_border,
    })
}

async fn store_uploaded_image<T: Send + 'static>(
    room: &Arc<Room>,
    metrics: &Metrics,
    kind: Kind,
    bytes: Bytes,
    after_store: impl FnOnce(&Bytes) -> T + Send + 'static,
) -> Result<([u8; 32], T), StatusCode> {
    image_type(&bytes).ok_or(StatusCode::UNSUPPORTED_MEDIA_TYPE)?;
    metrics.record_image_upload(kind.label(), bytes.len());
    let room = room.clone();
    tokio::task::spawn_blocking(move || {
        let id: [u8; 32] = Sha256::digest(&bytes).into();
        room.store_image(kind, &id, &bytes)?;
        Ok((id, after_store(&bytes)))
    })
    .await
    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
    .map_err(|e: std::io::Error| {
        eprintln!("storing an image failed: {e}");
        StatusCode::INTERNAL_SERVER_ERROR
    })
}

async fn post_report(State(state): State<AppState>, bytes: Bytes) -> Response {
    let data_dir = state.data_dir.clone();
    match tokio::task::spawn_blocking(move || reports::save_report(&data_dir, &bytes)).await {
        Ok(Ok(saved)) => match serde_json::to_vec(&saved) {
            Ok(body) => (
                StatusCode::CREATED,
                [(header::CONTENT_TYPE, "application/json")],
                body,
            )
                .into_response(),
            Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
        },
        Ok(Err(reports::ReportError::Invalid)) => StatusCode::BAD_REQUEST.into_response(),
        Ok(Err(reports::ReportError::Io(e))) => {
            eprintln!("saving a bug report failed: {e}");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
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
    for (byte, pair) in id.iter_mut().zip(digits.as_chunks::<2>().0) {
        *byte = nibble(pair[0])? << 4 | nibble(pair[1])?;
    }
    Some(id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_duration_accepts_positive_humantime_durations() {
        assert_eq!(parse_duration("15m").unwrap(), Duration::from_secs(15 * 60));
        assert_eq!(parse_duration(" 60s ").unwrap(), Duration::from_secs(60));
        assert_eq!(parse_duration("500ms").unwrap(), Duration::from_millis(500));
        assert_eq!(
            parse_duration("1h 30m").unwrap(),
            Duration::from_secs(90 * 60)
        );
    }

    #[test]
    fn parse_duration_rejects_empty_zero_and_invalid_inputs() {
        for invalid in [
            "",
            "   ",
            "0",
            "0s",
            "0m",
            "off",
            "abc",
            "-5s",
            "900",
            "m",
            "999999999999999999h",
        ] {
            assert!(parse_duration(invalid).is_err(), "{invalid}");
        }
    }
}
