use crate::common::{
    JPEG, PNG, TempDir, WEBP, app, app_in, get, map_id, map_path, put_map, put_token, send,
    token_path,
};
use axum::{body::Body, http::StatusCode};
use mavtt::proto::{MapUploaded, TokenUploaded};
use prost::Message as _;

#[tokio::test]
async fn root_serves_index_html() {
    let reply = send(&app().0, get("/")).await;
    assert_eq!(reply.status, StatusCode::OK);
    let body = String::from_utf8(reply.body).unwrap();
    assert!(body.contains("fixture index"), "unexpected body: {body}");
}

#[tokio::test]
async fn unknown_path_is_not_found() {
    let reply = send(&app().0, get("/does-not-exist")).await;
    assert_eq!(reply.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn map_is_not_found_before_any_upload() {
    let reply = send(&app().0, get(&map_path(PNG))).await;
    assert_eq!(reply.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn uploaded_map_is_served_at_its_hash_with_its_type() {
    for (bytes, expected) in [
        (PNG, "image/png"),
        (JPEG, "image/jpeg"),
        (WEBP, "image/webp"),
    ] {
        let (app, _, _data) = app();
        let reply = send(&app, put_map(bytes)).await;
        assert_eq!(reply.status, StatusCode::OK, "upload of {expected}");
        assert_eq!(reply.headers["content-type"], "application/x-protobuf");
        let uploaded = MapUploaded::decode(&reply.body[..]).unwrap();
        assert_eq!(uploaded.map.unwrap().id, map_id(bytes));
        assert!(!uploaded.has_scene);

        let reply = send(&app, get(&map_path(bytes))).await;
        assert_eq!(reply.status, StatusCode::OK);
        assert_eq!(reply.headers["content-type"], expected);
        assert_eq!(reply.body, bytes);
    }
}

#[tokio::test]
async fn map_may_be_cached_forever() {
    let (app, _, _data) = app();
    send(&app, put_map(PNG)).await;
    let reply = send(&app, get(&map_path(PNG))).await;
    assert_eq!(
        reply.headers["cache-control"],
        "public, max-age=31536000, immutable"
    );
}

#[tokio::test]
async fn earlier_maps_are_still_served() {
    let (app, _, _data) = app();
    send(&app, put_map(PNG)).await;
    send(&app, put_map(JPEG)).await;

    assert_eq!(send(&app, get(&map_path(PNG))).await.body, PNG);
    assert_eq!(send(&app, get(&map_path(JPEG))).await.body, JPEG);
}

#[tokio::test]
async fn malformed_map_ids_are_not_found() {
    let (app, _, _data) = app();
    send(&app, put_map(PNG)).await;
    let upper = map_path(PNG)
        .to_uppercase()
        .replace("/API/MAP/", "/api/map/");
    for path in ["/api/map/abc", "/api/map/not-hex", upper.as_str()] {
        assert_eq!(
            send(&app, get(path)).await.status,
            StatusCode::NOT_FOUND,
            "{path}"
        );
    }
}

#[tokio::test]
async fn non_image_upload_is_rejected_and_keeps_the_map() {
    let (app, _, _data) = app();
    send(&app, put_map(PNG)).await;

    let reply = send(&app, put_map("GIF89a not supported")).await;
    assert_eq!(reply.status, StatusCode::UNSUPPORTED_MEDIA_TYPE);

    assert_eq!(send(&app, get(&map_path(PNG))).await.body, PNG);
}

#[tokio::test]
async fn empty_upload_is_rejected() {
    let reply = send(&app().0, put_map(Body::empty())).await;
    assert_eq!(reply.status, StatusCode::UNSUPPORTED_MEDIA_TYPE);
}

#[tokio::test]
async fn oversized_upload_is_rejected() {
    let mut bytes = PNG.to_vec();
    bytes.resize(mavtt::MAX_MAP_BYTES + 1, 0);
    let reply = send(&app().0, put_map(bytes)).await;
    assert_eq!(reply.status, StatusCode::PAYLOAD_TOO_LARGE);
}

#[tokio::test]
async fn upload_at_the_limit_is_accepted() {
    let mut bytes = PNG.to_vec();
    bytes.resize(mavtt::MAX_MAP_BYTES, 0);
    let reply = send(&app().0, put_map(bytes)).await;
    assert_eq!(reply.status, StatusCode::OK);
}

#[tokio::test]
async fn uploaded_token_image_is_served_at_its_hash_with_its_type() {
    for (bytes, expected) in [
        (PNG, "image/png"),
        (JPEG, "image/jpeg"),
        (WEBP, "image/webp"),
    ] {
        let (app, _, _data) = app();
        let reply = send(&app, put_token(bytes)).await;
        assert_eq!(reply.status, StatusCode::OK, "upload of {expected}");
        assert_eq!(reply.headers["content-type"], "application/x-protobuf");
        let uploaded = TokenUploaded::decode(&reply.body[..]).unwrap();
        assert_eq!(uploaded.image_id, map_id(bytes));
        assert!(!uploaded.has_token);

        let reply = send(&app, get(&token_path(bytes))).await;
        assert_eq!(reply.status, StatusCode::OK);
        assert_eq!(reply.headers["content-type"], expected);
        assert_eq!(
            reply.headers["cache-control"],
            "public, max-age=31536000, immutable"
        );
        assert_eq!(reply.body, bytes);
    }
}

#[tokio::test]
async fn maps_and_token_images_are_kept_apart() {
    let (app, _, _data) = app();
    send(&app, put_map(PNG)).await;
    send(&app, put_token(JPEG)).await;

    assert_eq!(
        send(&app, get(&token_path(PNG))).await.status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        send(&app, get(&map_path(JPEG))).await.status,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn non_image_token_upload_is_rejected() {
    let reply = send(&app().0, put_token("GIF89a not supported")).await;
    assert_eq!(reply.status, StatusCode::UNSUPPORTED_MEDIA_TYPE);
}

#[tokio::test]
async fn token_uploads_have_their_own_limit() {
    let mut bytes = PNG.to_vec();
    bytes.resize(mavtt::MAX_TOKEN_BYTES, 0);
    assert_eq!(
        send(&app().0, put_token(bytes.clone())).await.status,
        StatusCode::OK
    );

    bytes.push(0);
    assert_eq!(
        send(&app().0, put_token(bytes)).await.status,
        StatusCode::PAYLOAD_TOO_LARGE
    );
}

#[tokio::test]
async fn maps_are_still_served_after_a_restart() {
    let data = TempDir::new();
    {
        let (app, shutdown) = app_in(&data);
        send(&app, put_map(PNG)).await;
        shutdown.save();
    }
    let (app, _) = app_in(&data);
    let reply = send(&app, get(&map_path(PNG))).await;
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(reply.body, PNG);
}

#[tokio::test]
async fn token_images_no_token_uses_are_gone_after_a_restart() {
    let data = TempDir::new();
    {
        let (app, shutdown) = app_in(&data);
        send(&app, put_token(PNG)).await;
        assert_eq!(
            send(&app, get(&token_path(PNG))).await.status,
            StatusCode::OK
        );
        shutdown.save();
    }
    let (app, _) = app_in(&data);
    assert_eq!(
        send(&app, get(&token_path(PNG))).await.status,
        StatusCode::NOT_FOUND
    );
}
