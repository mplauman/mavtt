use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use tower::ServiceExt;

fn app() -> Router {
    mavtt::app(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/tests/fixtures/static"
    ))
}

async fn get(path: &str) -> (StatusCode, String) {
    let request = Request::get(path).body(Body::empty()).unwrap();
    let response = app().oneshot(request).await.unwrap();
    let status = response.status();
    let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (status, String::from_utf8(body.to_vec()).unwrap())
}

#[tokio::test]
async fn hello_returns_greeting() {
    assert_eq!(
        get("/api/hello").await,
        (StatusCode::OK, "Hello from the backend".to_owned())
    );
}

#[tokio::test]
async fn root_serves_index_html() {
    let (status, body) = get("/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.contains("fixture index"), "unexpected body: {body}");
}

#[tokio::test]
async fn unknown_path_is_not_found() {
    let (status, _) = get("/does-not-exist").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

const PNG: &[u8] = b"\x89PNG\r\n\x1a\nrest of a png";
const JPEG: &[u8] = b"\xff\xd8\xff\xe0rest of a jpeg";
const WEBP: &[u8] = b"RIFF\x00\x00\x00\x00WEBPVP8 rest";

async fn send(app: &Router, request: Request<Body>) -> (StatusCode, Option<String>, Vec<u8>) {
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let content_type = response
        .headers()
        .get("content-type")
        .map(|v| v.to_str().unwrap().to_owned());
    let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (status, content_type, body.to_vec())
}

fn put_map(body: impl Into<Body>) -> Request<Body> {
    Request::put("/api/map").body(body.into()).unwrap()
}

fn get_map() -> Request<Body> {
    Request::get("/api/map").body(Body::empty()).unwrap()
}

#[tokio::test]
async fn map_is_not_found_before_any_upload() {
    let (status, _, _) = send(&app(), get_map()).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn uploaded_map_is_served_with_its_type() {
    for (bytes, expected) in [
        (PNG, "image/png"),
        (JPEG, "image/jpeg"),
        (WEBP, "image/webp"),
    ] {
        let app = app();
        let (status, _, _) = send(&app, put_map(bytes)).await;
        assert_eq!(status, StatusCode::NO_CONTENT, "upload of {expected}");

        let (status, content_type, body) = send(&app, get_map()).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(content_type.as_deref(), Some(expected));
        assert_eq!(body, bytes);
    }
}

#[tokio::test]
async fn new_upload_replaces_the_map() {
    let app = app();
    send(&app, put_map(PNG)).await;
    send(&app, put_map(JPEG)).await;

    let (_, content_type, body) = send(&app, get_map()).await;
    assert_eq!(content_type.as_deref(), Some("image/jpeg"));
    assert_eq!(body, JPEG);
}

#[tokio::test]
async fn non_image_upload_is_rejected_and_keeps_the_map() {
    let app = app();
    send(&app, put_map(PNG)).await;

    let (status, _, _) = send(&app, put_map("GIF89a not supported")).await;
    assert_eq!(status, StatusCode::UNSUPPORTED_MEDIA_TYPE);

    let (_, _, body) = send(&app, get_map()).await;
    assert_eq!(body, PNG);
}

#[tokio::test]
async fn empty_upload_is_rejected() {
    let (status, _, _) = send(&app(), put_map(Body::empty())).await;
    assert_eq!(status, StatusCode::UNSUPPORTED_MEDIA_TYPE);
}

#[tokio::test]
async fn oversized_upload_is_rejected() {
    let mut bytes = PNG.to_vec();
    bytes.resize(mavtt::MAX_MAP_BYTES + 1, 0);
    let (status, _, _) = send(&app(), put_map(bytes)).await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
}

#[tokio::test]
async fn upload_at_the_limit_is_accepted() {
    let mut bytes = PNG.to_vec();
    bytes.resize(mavtt::MAX_MAP_BYTES, 0);
    let (status, _, _) = send(&app(), put_map(bytes)).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
}
