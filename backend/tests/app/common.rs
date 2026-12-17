//! Helpers shared by the integration tests.

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{HeaderMap, Request, StatusCode},
};
use sha2::{Digest, Sha256};
use tower::ServiceExt;

pub const PNG: &[u8] = b"\x89PNG\r\n\x1a\nrest of a png";
pub const JPEG: &[u8] = b"\xff\xd8\xff\xe0rest of a jpeg";
pub const WEBP: &[u8] = b"RIFF\x00\x00\x00\x00WEBPVP8 rest";

pub fn app() -> (Router, mavtt::Shutdown) {
    mavtt::app(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/tests/fixtures/static"
    ))
}

pub struct Reply {
    pub status: StatusCode,
    pub headers: HeaderMap,
    pub body: Vec<u8>,
}

pub async fn send(app: &Router, request: Request<Body>) -> Reply {
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    Reply {
        status,
        headers,
        body: body.to_vec(),
    }
}

pub fn get(path: &str) -> Request<Body> {
    Request::get(path).body(Body::empty()).unwrap()
}

pub fn put_map(body: impl Into<Body>) -> Request<Body> {
    Request::put("/api/map").body(body.into()).unwrap()
}

pub fn put_token(body: impl Into<Body>) -> Request<Body> {
    Request::put("/api/token").body(body.into()).unwrap()
}

/// The map id the server gives `bytes`.
pub fn map_id(bytes: &[u8]) -> Vec<u8> {
    Sha256::digest(bytes).to_vec()
}

pub fn map_path(bytes: &[u8]) -> String {
    format!("/api/map/{}", hex(bytes))
}

pub fn token_path(bytes: &[u8]) -> String {
    format!("/api/token/{}", hex(bytes))
}

fn hex(bytes: &[u8]) -> String {
    map_id(bytes).iter().map(|b| format!("{b:02x}")).collect()
}
