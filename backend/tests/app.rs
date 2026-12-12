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
