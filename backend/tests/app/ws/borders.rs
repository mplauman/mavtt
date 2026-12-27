use axum::http::StatusCode;
use mavtt::proto::{
    BorderAdded, BorderChanged, BorderDeleted, CreateBorder, Snapshot, UpdateBorder,
    server_message::Body,
};

use super::harness::{IDENTITY, SQUARES, Server, body, border_asset};
use crate::common::{JPEG, PNG, WEBP, border_path, map_id};

#[test]
fn borders_are_created_updated_deleted_and_persisted_across_restart() {
    let server = Server::start();
    assert!(!server.upload_border(PNG));
    assert!(!server.upload_border(JPEG));
    assert!(!server.upload_border(WEBP));
    let (mut sender, mut observer) = server.connect_pair();

    sender.create_border(CreateBorder {
        name: "  Gold Ring  ".to_owned(),
        image_id: map_id(PNG),
        mask_image_id: map_id(JPEG),
        transform: IDENTITY.to_vec(),
        source_image_id: map_id(WEBP),
        source_transform: IDENTITY.to_vec(),
        mask_mode: String::new(),
    });

    let expected = border_asset(1, "Gold Ring", PNG, JPEG, WEBP, "flood");
    assert_eq!(
        sender.next(),
        body(Body::BorderAdded(BorderAdded {
            border: Some(expected.clone()),
        }))
    );
    assert_eq!(
        observer.next(),
        body(Body::BorderAdded(BorderAdded {
            border: Some(expected.clone()),
        }))
    );
    assert!(server.upload_border(PNG));

    sender.update_border(UpdateBorder {
        border_id: 1,
        name: "Silver Ring".to_owned(),
        image_id: map_id(JPEG),
        mask_image_id: map_id(JPEG),
        transform: SQUARES.to_vec(),
        source_transform: SQUARES.to_vec(),
        mask_mode: "circle".to_owned(),
    });

    let mut updated = border_asset(1, "Silver Ring", JPEG, JPEG, WEBP, "circle");
    updated.transform = SQUARES.to_vec();
    updated.source_transform = SQUARES.to_vec();
    assert_eq!(
        sender.next(),
        body(Body::BorderChanged(BorderChanged {
            border: Some(updated.clone()),
        }))
    );
    assert_eq!(
        observer.next(),
        body(Body::BorderChanged(BorderChanged {
            border: Some(updated.clone()),
        }))
    );
    // PNG was replaced as baked image and is no longer held.
    assert_eq!(server.status_of(&border_path(PNG)), StatusCode::NOT_FOUND);

    sender.leave();
    observer.leave();

    let server = server.restart();
    assert_eq!(
        server.connect().next(),
        body(Body::Snapshot(Snapshot {
            borders: vec![updated],
            ..Snapshot::default()
        }))
    );

    let (mut sender, mut observer) = server.connect_pair();
    sender.delete_border(1);
    assert_eq!(
        sender.next(),
        body(Body::BorderDeleted(BorderDeleted { border_id: 1 }))
    );
    assert_eq!(
        observer.next(),
        body(Body::BorderDeleted(BorderDeleted { border_id: 1 }))
    );
    assert_eq!(server.status_of(&border_path(JPEG)), StatusCode::NOT_FOUND);
    assert_eq!(server.status_of(&border_path(WEBP)), StatusCode::NOT_FOUND);
}

#[test]
fn invalid_border_requests_are_ignored() {
    let server = Server::start();
    server.upload_border(PNG);
    let mut client = server.connect_ready();

    // Missing images, invalid mask_mode, invalid transform, and overlong name are ignored.
    client.create_border(CreateBorder {
        name: "Bad".to_owned(),
        image_id: map_id(JPEG),
        mask_image_id: map_id(PNG),
        transform: IDENTITY.to_vec(),
        source_image_id: map_id(PNG),
        source_transform: IDENTITY.to_vec(),
        mask_mode: "flood".to_owned(),
    });
    client.create_border(CreateBorder {
        name: "Bad".to_owned(),
        image_id: map_id(PNG),
        mask_image_id: map_id(PNG),
        transform: IDENTITY.to_vec(),
        source_image_id: map_id(PNG),
        source_transform: IDENTITY.to_vec(),
        mask_mode: "triangle".to_owned(),
    });
    client.create_border(CreateBorder {
        name: "x".repeat(65),
        image_id: map_id(PNG),
        mask_image_id: map_id(PNG),
        transform: IDENTITY.to_vec(),
        source_image_id: map_id(PNG),
        source_transform: IDENTITY.to_vec(),
        mask_mode: "circle".to_owned(),
    });
    client.create_border(CreateBorder {
        name: "Good".to_owned(),
        image_id: map_id(PNG),
        mask_image_id: map_id(PNG),
        transform: IDENTITY.to_vec(),
        source_image_id: map_id(PNG),
        source_transform: IDENTITY.to_vec(),
        mask_mode: "circle".to_owned(),
    });

    assert_eq!(
        client.next(),
        body(Body::BorderAdded(BorderAdded {
            border: Some(border_asset(1, "Good", PNG, PNG, PNG, "circle")),
        }))
    );
}
