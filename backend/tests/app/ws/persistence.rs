use axum::http::StatusCode;
use mavtt::proto::{Scene, Snapshot, server_message::Body};

use super::harness::{
    IDENTITY, SQUARES, Server, body, map_asset, placed, scene, token, token_added, token_placed,
};
use crate::common::{JPEG, PNG, WEBP, map_path, token_path};

#[test]
fn changes_are_numbered_and_snapshots_say_how_far_they_reach() {
    let server = Server::start();
    assert_eq!(server.connect().next_sequenced().seq, 0);
    server.show(PNG);
    let mut client = server.connect();
    assert_eq!(client.next_sequenced().seq, 3);

    client.set_grid(PNG, &SQUARES, true);

    let changed = client.next_sequenced();
    assert!(matches!(changed.body, Some(Body::GridChanged(_))));
    assert_eq!(changed.seq, 4);
    assert_eq!(server.connect().next_sequenced().seq, 4);
}

#[test]
fn ripples_are_not_numbered() {
    let server = Server::start();
    server.show(PNG);
    let mut sender = server.connect();
    let mut observer = server.connect();
    sender.next();
    observer.next();

    sender.ripple(1.0, 2.0);

    let ripple = observer.next_sequenced();
    assert!(matches!(ripple.body, Some(Body::Ripple(_))));
    assert_eq!(ripple.seq, 0);
    assert_eq!(server.connect().next_sequenced().seq, 3);
}

#[test]
fn a_joiners_snapshot_reaches_the_join_others_were_told_about() {
    let server = Server::start();
    let mut joiner = server.connect();
    let mut observer = server.connect();
    joiner.next();
    observer.next();

    joiner.join("Ann");

    let joined = observer.next_sequenced();
    assert!(matches!(joined.body, Some(Body::PlayerJoined(_))));
    assert_eq!(joined.seq, 1);
    assert_eq!(joiner.next_sequenced().seq, 1);
}

#[test]
fn the_room_survives_a_restart() {
    let server = Server::start();
    server.upload_named(PNG, "Town");
    server.show(PNG);
    server.show(JPEG);
    server.upload_token(WEBP);
    let mut client = server.connect();
    client.next();
    client.create_token(WEBP, "Goblin");
    assert_eq!(client.next(), token_added(token(1, WEBP, "Goblin")));
    client.place_token(2, 1, 5.0, 6.0);
    client.next();
    client.delete_scene(1);
    client.next();
    client.leave();

    let server = server.restart();

    let mut client = server.connect();
    assert_eq!(
        client.next(),
        body(Body::Snapshot(Snapshot {
            players: Vec::new(),
            scenes: vec![Scene {
                placed: vec![placed(1, 1, 5.0, 6.0)],
                ..scene(2, JPEG)
            }],
            current_scene: 2,
            tokens: vec![token(1, WEBP, "Goblin")],
            maps: {
                let mut maps = vec![
                    map_asset(PNG, "Town", super::harness::grid(IDENTITY, false)),
                    map_asset(JPEG, "", super::harness::grid(IDENTITY, false)),
                ];
                maps.sort_by(|a, b| a.id.cmp(&b.id));
                maps
            },
        }))
    );
    assert_eq!(server.status_of(&map_path(PNG)), StatusCode::OK);
    assert_eq!(server.status_of(&token_path(WEBP)), StatusCode::OK);
    assert!(!server.upload(PNG));

    client.place_token(2, 1, 7.0, 8.0);
    assert_eq!(client.next(), token_placed(2, placed(2, 1, 7.0, 8.0)));
}
