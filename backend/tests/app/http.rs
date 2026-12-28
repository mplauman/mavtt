use crate::common::{
    JPEG, PNG, TempDir, WEBP, app, app_in, border_path, border_thumb_path, get, map_id, map_path,
    post_report, put_border, put_map, put_token, send, token_path,
};
use axum::{body::Body, http::StatusCode};
use mavtt::proto::{BorderUploaded, MapUploaded, TokenUploaded};
use prost::Message as _;

#[tokio::test]
async fn root_serves_index_html() {
    let reply = send(&app().0, get("/")).await;
    assert_eq!(reply.status, StatusCode::OK);
    let body = String::from_utf8(reply.body).unwrap();
    assert!(body.contains("fixture index"), "unexpected body: {body}");
}

#[tokio::test]
async fn assets_serves_index_html_and_redirects_trailing_slash() {
    let (router, _, _data) = app();
    let reply = send(&router, get("/assets/")).await;
    assert_eq!(reply.status, StatusCode::OK);
    let body = String::from_utf8(reply.body).unwrap();
    assert!(body.contains("fixture assets"), "unexpected body: {body}");

    let redirect = send(&router, get("/assets")).await;
    assert_eq!(redirect.status, StatusCode::TEMPORARY_REDIRECT);
    assert_eq!(redirect.headers["location"], "/assets/");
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

#[tokio::test]
async fn uploaded_border_image_is_served_at_its_hash_with_its_type() {
    for (bytes, expected) in [
        (PNG, "image/png"),
        (JPEG, "image/jpeg"),
        (WEBP, "image/webp"),
    ] {
        let (app, _, _data) = app();
        let reply = send(&app, put_border(bytes)).await;
        assert_eq!(reply.status, StatusCode::OK, "upload of {expected}");
        assert_eq!(reply.headers["content-type"], "application/x-protobuf");
        let uploaded = BorderUploaded::decode(&reply.body[..]).unwrap();
        assert_eq!(uploaded.image_id, map_id(bytes));
        assert!(!uploaded.has_border);

        let reply = send(&app, get(&border_path(bytes))).await;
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
async fn border_thumbnail_and_isolation_and_restart_cleanup_work() {
    let data = TempDir::new();
    let png = encode_png(256, 256, true);
    {
        let (app, shutdown) = app_in(&data);
        send(&app, put_map(PNG)).await;
        send(&app, put_token(JPEG)).await;
        send(&app, put_border(png.clone())).await;

        assert_eq!(
            send(&app, get(&border_path(PNG))).await.status,
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            send(&app, get(&border_path(JPEG))).await.status,
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            send(&app, get(&token_path(&png))).await.status,
            StatusCode::NOT_FOUND
        );
        let thumb = send(&app, get(&border_thumb_path(&png))).await;
        assert_eq!(thumb.status, StatusCode::OK);
        assert_eq!(thumb.headers["content-type"], "image/webp");
        shutdown.save();
    }
    let (app, _) = app_in(&data);
    assert_eq!(
        send(&app, get(&border_path(&png))).await.status,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn non_image_and_oversized_border_uploads_are_rejected() {
    let reply = send(&app().0, put_border("GIF89a not supported")).await;
    assert_eq!(reply.status, StatusCode::UNSUPPORTED_MEDIA_TYPE);

    let mut bytes = PNG.to_vec();
    bytes.resize(mavtt::MAX_TOKEN_BYTES + 1, 0);
    let reply = send(&app().0, put_border(bytes)).await;
    assert_eq!(reply.status, StatusCode::PAYLOAD_TOO_LARGE);
}

fn encode_png(width: u32, height: u32, alpha: bool) -> Vec<u8> {
    let mut bytes = Vec::new();
    let img = if alpha {
        image::DynamicImage::ImageRgba8(image::RgbaImage::new(width, height))
    } else {
        image::DynamicImage::ImageRgb8(image::RgbImage::new(width, height))
    };
    img.write_to(
        &mut std::io::Cursor::new(&mut bytes),
        image::ImageFormat::Png,
    )
    .unwrap();
    bytes
}

#[tokio::test]
async fn map_thumbnail_is_downscaled_and_cached() {
    let (app, _, _data) = app();
    let png = encode_png(512, 256, false);
    send(&app, put_map(png.clone())).await;

    let reply = send(&app, get(&format!("{}/thumb", map_path(&png)))).await;
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(reply.headers["content-type"], "image/jpeg");
    assert_eq!(
        reply.headers["cache-control"],
        "public, max-age=31536000, immutable"
    );
    let thumb = image::load_from_memory(&reply.body).unwrap();
    assert_eq!((thumb.width(), thumb.height()), (128, 64));
}

#[tokio::test]
async fn token_thumbnail_preserves_alpha() {
    let (app, _, _data) = app();
    let png = encode_png(256, 256, true);
    send(&app, put_token(png.clone())).await;

    let reply = send(&app, get(&format!("{}/thumb", token_path(&png)))).await;
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(reply.headers["content-type"], "image/webp");
    let thumb = image::load_from_memory(&reply.body).unwrap();
    assert_eq!((thumb.width(), thumb.height()), (128, 128));
}

#[tokio::test]
async fn missing_thumbnail_is_generated_on_request() {
    let (app, _, data) = app();
    let png = encode_png(512, 256, false);
    send(&app, put_map(png.clone())).await;

    let hex_id: String = map_id(&png).iter().map(|b| format!("{b:02x}")).collect();
    let thumb_file = data.path().join("thumbs/maps").join(&hex_id);
    assert!(thumb_file.exists());
    std::fs::remove_file(&thumb_file).unwrap();

    let reply = send(&app, get(&format!("{}/thumb", map_path(&png)))).await;
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(reply.headers["content-type"], "image/jpeg");
    assert!(thumb_file.exists());
}

#[tokio::test]
async fn thumbnails_are_not_found_when_missing_or_wrong_kind() {
    let (app, _, _data) = app();
    let png = encode_png(64, 64, false);
    send(&app, put_map(png.clone())).await;

    assert_eq!(
        send(&app, get(&format!("{}/thumb", token_path(&png))))
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        send(&app, get("/api/map/abc/thumb")).await.status,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn healthz_returns_ok_even_when_closing() {
    let (app, shutdown, _data) = app();
    assert_eq!(send(&app, get("/healthz")).await.status, StatusCode::OK);

    shutdown.close_connections();
    assert_eq!(send(&app, get("/healthz")).await.status, StatusCode::OK);
}

#[tokio::test]
async fn readyz_returns_ok_until_closing() {
    let (app, shutdown, _data) = app();
    assert_eq!(send(&app, get("/readyz")).await.status, StatusCode::OK);

    shutdown.close_connections();
    assert_eq!(
        send(&app, get("/readyz")).await.status,
        StatusCode::SERVICE_UNAVAILABLE
    );
}

#[tokio::test]
async fn metrics_exposes_prometheus_telemetry() {
    let (app, _shutdown, _data) = app();

    assert_eq!(send(&app, get("/healthz")).await.status, StatusCode::OK);

    let uploaded = send(&app, put_map(PNG)).await;
    assert_eq!(uploaded.status, StatusCode::OK);
    assert_eq!(
        send(&app, get(&format!("{}/thumb", map_path(PNG))))
            .await
            .status,
        StatusCode::OK
    );
    // Wait for the background Saver (1s SAVE_DELAY + redb commit) to record a save.
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    let text = loop {
        let reply = send(&app, get("/metrics")).await;
        assert_eq!(reply.status, StatusCode::OK);
        let text = String::from_utf8(reply.body).unwrap();
        if text.contains("mavtt_room_save_duration_seconds_bucket")
            || std::time::Instant::now() >= deadline
        {
            break text;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    };
    assert!(text.contains("http_server_request_count_total"), "{text}");
    assert!(text.contains("http_route=\"/healthz\""), "{text}");
    assert!(text.contains("http_route=\"/api/map\""), "{text}");
    assert!(
        text.contains("http_server_request_duration_seconds_bucket"),
        "{text}"
    );
    assert!(
        text.contains("mavtt_image_upload_size_bytes_bucket"),
        "{text}"
    );
    assert!(text.contains("mavtt_thumb_requests_total"), "{text}");
    assert!(text.contains("mavtt_room_maps"), "{text}");
    assert!(text.contains("mavtt_room_scenes"), "{text}");
    assert!(
        text.contains("mavtt_room_save_duration_seconds_bucket"),
        "{text}"
    );
}

#[tokio::test]
async fn post_report_saves_json_under_reports_and_validates_payload() {
    let (app, _shutdown, data) = app();

    let bad = post_report(r#"{"note":"hi","report":"not-an-object"}"#);
    assert_eq!(send(&app, bad).await.status, StatusCode::BAD_REQUEST);

    let too_large = post_report(vec![b'x'; 65 * 1024]);
    assert_eq!(
        send(&app, too_large).await.status,
        StatusCode::PAYLOAD_TOO_LARGE
    );

    let ok = post_report(
        r#"{"note":"  pressed C after fog  ","report":{"errors":[{"message":"boom"}]}}"#,
    );
    let reply = send(&app, ok).await;
    assert_eq!(reply.status, StatusCode::CREATED);
    let parsed: serde_json::Value = serde_json::from_slice(&reply.body).unwrap();
    let id = parsed["id"].as_str().unwrap();

    let stored_path = data.path().join("reports").join(format!("{id}.json"));
    let stored: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&stored_path).unwrap()).unwrap();
    assert_eq!(stored["id"], id);
    assert_eq!(stored["note"], "pressed C after fog");
    assert_eq!(stored["report"]["errors"][0]["message"], "boom");
}
