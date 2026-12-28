use std::{
    env, fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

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

pub const STATIC_DIR: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/static");

pub struct TempDir(PathBuf);

impl TempDir {
    pub fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = env::temp_dir().join(format!("mavtt-app-{}-{n}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    pub fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

pub fn app() -> (Router, mavtt::Shutdown, TempDir) {
    let data = TempDir::new();
    let (router, shutdown) = app_in(&data);
    (router, shutdown, data)
}

pub fn app_in(data: &TempDir) -> (Router, mavtt::Shutdown) {
    mavtt::app(STATIC_DIR, data.path()).unwrap()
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

pub fn put_named_map(body: impl Into<Body>, name: &str) -> Request<Body> {
    let query: String = name
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' => (b as char).to_string(),
            b' ' => "+".to_owned(),
            _ => format!("%{b:02X}"),
        })
        .collect();
    Request::put(format!("/api/map?name={query}"))
        .body(body.into())
        .unwrap()
}

pub fn put_token(body: impl Into<Body>) -> Request<Body> {
    Request::put("/api/token").body(body.into()).unwrap()
}

pub fn put_border(body: impl Into<Body>) -> Request<Body> {
    Request::put("/api/border").body(body.into()).unwrap()
}

pub fn post_report(body: impl Into<Body>) -> Request<Body> {
    Request::post("/api/report").body(body.into()).unwrap()
}

pub fn map_id(bytes: &[u8]) -> Vec<u8> {
    Sha256::digest(bytes).to_vec()
}

pub fn map_path(bytes: &[u8]) -> String {
    format!("/api/map/{}", hex(bytes))
}

pub fn token_path(bytes: &[u8]) -> String {
    format!("/api/token/{}", hex(bytes))
}

pub fn border_path(bytes: &[u8]) -> String {
    format!("/api/border/{}", hex(bytes))
}

pub fn border_thumb_path(bytes: &[u8]) -> String {
    format!("/api/border/{}/thumb", hex(bytes))
}

fn hex(bytes: &[u8]) -> String {
    map_id(bytes).iter().map(|b| format!("{b:02x}")).collect()
}
