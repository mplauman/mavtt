use std::time::Duration;

use mavtt::proto::{Pull, Ripple, server_message::Body};
use tokio_tungstenite::tungstenite::Message;

use super::harness::{Server, body, scene, snapshot};
use crate::common::PNG;

#[test]
fn new_connection_gets_hello_then_an_empty_snapshot() {
    let server = Server::start();
    assert_eq!(server.connect().next(), snapshot(Vec::new(), 0));
}

#[test]
fn shutdown_closes_connections() {
    let server = Server::start();
    let mut client = server.connect();
    client.next();

    server.shutdown.close_connections();

    assert!(matches!(client.0.read(), Ok(Message::Close(_))));
}

#[test]
fn join_is_answered_with_a_snapshot_that_lists_you() {
    let server = Server::start();
    server.show(PNG);
    let mut client = server.connect();
    client.next();

    client.join("Pike");

    let Some(Body::Snapshot(snapshot)) = client.next().body else {
        panic!("expected a snapshot");
    };
    assert_eq!(snapshot.scenes, [scene(1, PNG)]);
    assert_eq!(snapshot.current_scene, 1);
    assert_eq!(
        snapshot.players.iter().map(|p| &p.name).collect::<Vec<_>>(),
        ["Pike"]
    );
}

#[test]
fn snapshots_list_players_in_the_order_they_joined() {
    let server = Server::start();
    let mut first = server.connect();
    let mut second = server.connect();
    first.next();
    second.next();

    second.join("Vex");
    assert_eq!(second.next_players(), ["Vex"]);
    assert_eq!(first.next_joined().name, "Vex");
    first.join("Grog");
    assert_eq!(first.next_players(), ["Vex", "Grog"]);
    assert_eq!(second.next_joined().name, "Grog");

    assert_eq!(server.connect().next_players(), ["Vex", "Grog"]);
}

#[test]
fn players_with_the_same_name_get_different_ids() {
    let server = Server::start();
    let mut first = server.connect();
    let mut second = server.connect();
    first.next();
    second.next();
    first.join("Matt");
    first.next();
    assert_eq!(second.next_joined().name, "Matt");
    second.join("Matt");

    let Some(Body::Snapshot(snapshot)) = second.next().body else {
        panic!("expected a snapshot");
    };
    let [a, b] = &snapshot.players[..] else {
        panic!("expected two players, got {:?}", snapshot.players);
    };
    assert_eq!((a.name.as_str(), b.name.as_str()), ("Matt", "Matt"));
    assert_ne!(a.id, b.id);
}

#[test]
fn names_are_trimmed_and_unacceptable_ones_ignored() {
    let server = Server::start();
    let mut client = server.connect();
    client.next();

    client.join("   ");
    client.join(&"x".repeat(33));
    client.join(&format!("  {}  ", "é".repeat(32)));

    assert_eq!(client.next_players(), ["é".repeat(32)]);
}

#[test]
fn joining_again_renames_you_and_broadcasts_the_new_name() {
    let server = Server::start();
    let mut client = server.connect();
    let mut observer = server.connect();
    client.next();
    observer.next();
    client.join("Pike");
    client.next();
    let joined = observer.next_joined();
    assert_eq!(joined.name, "Pike");

    client.join("Pike Trickfoot");

    assert_eq!(client.next_players(), ["Pike Trickfoot"]);
    let renamed = observer.next_joined();
    assert_eq!(renamed.id, joined.id);
    assert_eq!(renamed.name, "Pike Trickfoot");
}

#[test]
fn closed_connections_leave_after_the_grace_period() {
    let server = Server::with_leave_grace(Duration::from_millis(80));
    let mut leaving = server.connect();
    let mut staying = server.connect();
    leaving.next();
    staying.next();
    leaving.join("Scanlan");
    leaving.next();
    let scanlan = staying.next_joined();
    staying.join("Keyleth");
    staying.next();

    leaving.leave();

    assert_eq!(server.connect().next_players(), ["Scanlan", "Keyleth"]);
    assert_eq!(staying.next_left(), scanlan.id);
    assert_eq!(server.connect().next_players(), ["Keyleth"]);
}

#[test]
fn unjoined_disconnect_never_broadcasts_leave() {
    let server = Server::with_leave_grace(Duration::from_millis(20));
    let unjoined = server.connect();
    let mut observer = server.connect();
    observer.next();

    unjoined.leave();
    std::thread::sleep(Duration::from_millis(50));
    server.show(PNG);

    observer.expect_new_map(PNG);
    observer.expect_new_current(scene(1, PNG));
}

#[test]
fn reconnecting_within_grace_keeps_the_player_without_flicker() {
    let server = Server::with_leave_grace(Duration::from_millis(200));
    let mut first = server.connect();
    let mut observer = server.connect();
    first.next();
    observer.next();

    first.join_session("Pike", b"tab-1");
    let Some(Body::Snapshot(initial)) = first.next().body else {
        panic!("expected a snapshot");
    };
    let pike = observer.next_joined();
    assert_eq!(initial.players, std::slice::from_ref(&pike));

    first.leave();

    let mut reconnected = server.connect();
    reconnected.next();
    reconnected.join_session("Pike", b"tab-1");
    let Some(Body::Snapshot(resumed)) = reconnected.next().body else {
        panic!("expected a snapshot");
    };
    assert_eq!(resumed.players, [pike]);

    std::thread::sleep(Duration::from_millis(250));
    server.show(PNG);
    observer.expect_new_map(PNG);
    observer.expect_new_current(scene(1, PNG));
}

#[test]
fn reconnecting_after_grace_expires_joins_as_a_new_player() {
    let server = Server::with_leave_grace(Duration::from_millis(40));
    let mut first = server.connect();
    let mut observer = server.connect();
    first.next();
    observer.next();

    first.join_session("Pike", b"tab-1");
    first.next();
    let old_pike = observer.next_joined();

    first.leave();
    assert_eq!(observer.next_left(), old_pike.id);

    let mut returned = server.connect();
    returned.next();
    returned.join_session("Pike", b"tab-1");
    returned.next();
    let new_pike = observer.next_joined();
    assert_eq!(new_pike.name, "Pike");
    assert_ne!(new_pike.id, old_pike.id);
}

#[test]
fn ripple_broadcasts_to_other_connections_without_echo() {
    let server = Server::start();
    let mut sender = server.connect();
    let mut observer = server.connect();
    sender.next();
    observer.next();

    sender.ripple(120.5, -40.25);

    assert_eq!(
        observer.next(),
        body(Body::Ripple(Ripple {
            x: 120.5,
            y: -40.25,
        }))
    );
    server.show(PNG);
    sender.expect_new_map(PNG);
    sender.expect_new_current(scene(1, PNG));
}

#[test]
fn non_finite_ripples_are_ignored() {
    let server = Server::start();
    let mut sender = server.connect();
    let mut observer = server.connect();
    sender.next();
    observer.next();

    sender.ripple(f64::NAN, 0.0);
    sender.ripple(f64::INFINITY, 1.0);
    sender.ripple(10.0, 20.0);

    assert_eq!(
        observer.next(),
        body(Body::Ripple(Ripple { x: 10.0, y: 20.0 }))
    );
}

#[test]
fn pull_broadcasts_to_others_and_targets_single_player() {
    let server = Server::start();
    let mut sender = server.connect();
    sender.next();
    sender.join("Alice");
    let _ = sender.next(); // Alice snapshot

    let mut bob = server.connect();
    bob.next();
    bob.join("Bob");
    let _ = bob.next(); // Bob snapshot
    let Some(Body::PlayerJoined(bob_joined)) = sender.next().body else {
        panic!("expected PlayerJoined for Bob");
    };
    let bob_id = bob_joined.player.unwrap().id;

    let mut carol = server.connect();
    carol.next();
    carol.join("Carol");
    let _ = carol.next(); // Carol snapshot
    let _ = sender.next(); // Carol joined
    let _ = bob.next(); // Carol joined

    // All-player pull goes to Bob and Carol, not Alice.
    sender.pull(100.0, 200.0, 1.5, None);
    let expected_all = body(Body::Pull(Pull {
        x: 100.0,
        y: 200.0,
        scale: 1.5,
        target_player_id: None,
    }));
    assert_eq!(bob.next(), expected_all);
    assert_eq!(carol.next(), expected_all);

    // Single-player pull targeting Bob goes only to Bob (not Carol or Alice).
    sender.pull(50.0, -25.0, 2.0, Some(bob_id));
    assert_eq!(
        bob.next(),
        body(Body::Pull(Pull {
            x: 50.0,
            y: -25.0,
            scale: 2.0,
            target_player_id: None,
        }))
    );

    // Carol did not receive Bob's targeted pull; verify with a subsequent ripple.
    sender.ripple(1.0, 2.0);
    assert_eq!(carol.next(), body(Body::Ripple(Ripple { x: 1.0, y: 2.0 })));
}
