use mavtt::proto::{
    Move, PlaceToken, PlacedToken, TokenPlaced, TokensHiddenChanged, server_message::Body,
};

use super::harness::{
    body, placed, room_with_a_token, token_moved, token_placed, token_removed, tokens_moved,
};
use crate::common::JPEG;

#[test]
fn placing_a_token_tells_everyone_and_stays_with_its_scene() {
    let server = room_with_a_token();
    let mut sender = server.connect();
    let mut observer = server.connect();
    sender.next();
    observer.next();

    sender.place_token(2, 1, 120.5, -8.0);
    sender.place_token(2, 1, 0.0, 0.0);

    let first = placed(1, 1, 120.5, -8.0);
    let second = placed(2, 1, 0.0, 0.0);
    assert_eq!(sender.next(), token_placed(2, first));
    assert_eq!(observer.next(), token_placed(2, first));
    assert_eq!(observer.next(), token_placed(2, second));
    let Some(Body::Snapshot(snapshot)) = server.connect().next().body else {
        panic!("expected a snapshot");
    };
    assert_eq!(snapshot.scenes[0].placed, []);
    assert_eq!(snapshot.scenes[1].placed, [first, second]);
}

#[test]
fn tokens_placed_on_another_scene_unknown_tokens_or_non_finite_spots_are_ignored() {
    let server = room_with_a_token();
    let mut client = server.connect();
    client.next();

    client.place_token(1, 1, 0.0, 0.0);
    client.place_token(2, 9, 0.0, 0.0);
    client.place_token(2, 1, f64::NAN, 0.0);
    client.place_token(2, 1, 0.0, f64::INFINITY);
    client.place_token(2, 1, 5.0, 6.0);

    assert_eq!(client.next(), token_placed(2, placed(1, 1, 5.0, 6.0)));
}

#[test]
fn moving_a_placed_token_tells_everyone_and_stays_with_its_scene() {
    let server = room_with_a_token();
    let mut mover = server.connect();
    let mut observer = server.connect();
    mover.next();
    observer.next();
    mover.place_token(2, 1, 0.0, 0.0);
    mover.next();
    observer.next();

    mover.move_token(2, 1, 10.0, 20.0);
    mover.move_token(2, 1, 30.5, -4.0);

    assert_eq!(mover.next(), token_moved(2, 1, 10.0, 20.0));
    assert_eq!(mover.next(), token_moved(2, 1, 30.5, -4.0));
    assert_eq!(observer.next(), token_moved(2, 1, 10.0, 20.0));
    assert_eq!(observer.next(), token_moved(2, 1, 30.5, -4.0));
    let Some(Body::Snapshot(snapshot)) = server.connect().next().body else {
        panic!("expected a snapshot");
    };
    assert_eq!(snapshot.scenes[1].placed, [placed(1, 1, 30.5, -4.0)]);
}

#[test]
fn moves_on_another_scene_of_unknown_tokens_or_to_non_finite_spots_are_ignored() {
    let server = room_with_a_token();
    let mut client = server.connect();
    client.next();
    client.place_token(2, 1, 0.0, 0.0);
    client.next();

    client.move_token(1, 1, 5.0, 5.0);
    client.move_token(2, 9, 5.0, 5.0);
    client.move_token(2, 1, f64::NAN, 5.0);
    client.move_token(2, 1, 5.0, f64::NEG_INFINITY);
    client.move_token(2, 1, 7.0, 8.0);
    assert_eq!(client.next(), token_moved(2, 1, 7.0, 8.0));

    client.set_current_scene(1);
    client.next();
    client.move_token(2, 1, 9.0, 9.0);
    client.place_token(1, 1, 1.0, 1.0);
    assert_eq!(client.next(), token_placed(1, placed(2, 1, 1.0, 1.0)));
}

#[test]
fn removing_a_placed_token_tells_everyone_and_leaves_its_scene() {
    let server = room_with_a_token();
    let mut remover = server.connect();
    let mut observer = server.connect();
    remover.next();
    observer.next();
    remover.place_token(2, 1, 0.0, 0.0);
    remover.place_token(2, 1, 5.0, 5.0);
    for _ in 0..2 {
        remover.next();
        observer.next();
    }

    remover.remove_token(2, 1);

    assert_eq!(remover.next(), token_removed(2, 1));
    assert_eq!(observer.next(), token_removed(2, 1));
    let Some(Body::Snapshot(snapshot)) = server.connect().next().body else {
        panic!("expected a snapshot");
    };
    assert_eq!(snapshot.scenes[1].placed, [placed(2, 1, 5.0, 5.0)]);
}

#[test]
fn removals_on_another_scene_or_of_unknown_tokens_are_ignored() {
    let server = room_with_a_token();
    let mut client = server.connect();
    client.next();
    client.place_token(2, 1, 0.0, 0.0);
    client.next();

    client.remove_token(1, 1);
    client.remove_token(2, 9);
    client.remove_token(2, 1);
    client.remove_token(2, 1);
    client.place_token(2, 1, 3.0, 4.0);

    assert_eq!(client.next(), token_removed(2, 1));
    assert_eq!(client.next(), token_placed(2, placed(2, 1, 3.0, 4.0)));
}

#[test]
fn placing_echoes_the_request_and_can_restore_a_removed_id() {
    let server = room_with_a_token();
    let mut client = server.connect();
    client.next();
    client.place_token(2, 1, 0.0, 0.0);
    client.next();
    client.remove_token(2, 1);
    client.next();

    let restore = |restore_id, request_id| PlaceToken {
        scene_id: 2,
        token_id: 1,
        x: 7.0,
        y: 8.0,
        request_id,
        restore_id,
        variant_id: 1,
        hidden: false,
    };
    client.place(restore(5, 10));
    client.place(restore(1, 11));
    client.place(restore(1, 12));
    client.place_token(2, 1, 0.0, 0.0);

    assert_eq!(
        client.next(),
        body(Body::TokenPlaced(TokenPlaced {
            scene_id: 2,
            placed: Some(placed(1, 1, 7.0, 8.0)),
            request_id: 11,
        }))
    );
    assert_eq!(client.next(), token_placed(2, placed(2, 1, 0.0, 0.0)));
}

#[test]
fn moving_several_tokens_at_once_tells_everyone_in_one_message() {
    let server = room_with_a_token();
    let mut mover = server.connect();
    let mut observer = server.connect();
    mover.next();
    observer.next();
    mover.place_token(2, 1, 0.0, 0.0);
    mover.place_token(2, 1, 5.0, 5.0);
    for _ in 0..2 {
        mover.next();
        observer.next();
    }

    let moves = vec![
        Move {
            placed_id: 1,
            x: 10.0,
            y: 20.0,
        },
        Move {
            placed_id: 2,
            x: 15.0,
            y: 25.0,
        },
    ];
    mover.move_tokens(2, moves.clone());

    assert_eq!(mover.next(), tokens_moved(2, moves.clone()));
    assert_eq!(observer.next(), tokens_moved(2, moves));
    let Some(Body::Snapshot(snapshot)) = server.connect().next().body else {
        panic!("expected a snapshot");
    };
    assert_eq!(
        snapshot.scenes[1].placed,
        [placed(1, 1, 10.0, 20.0), placed(2, 1, 15.0, 25.0)]
    );
}

#[test]
fn a_group_move_keeps_only_its_usable_moves() {
    let server = room_with_a_token();
    let mut client = server.connect();
    client.next();
    client.place_token(2, 1, 0.0, 0.0);
    client.next();

    client.move_tokens(
        2,
        vec![
            Move {
                placed_id: 9,
                x: 1.0,
                y: 1.0,
            },
            Move {
                placed_id: 1,
                x: f64::NAN,
                y: 1.0,
            },
        ],
    );
    client.move_tokens(
        2,
        vec![
            Move {
                placed_id: 9,
                x: 1.0,
                y: 1.0,
            },
            Move {
                placed_id: 1,
                x: 3.0,
                y: 4.0,
            },
        ],
    );

    assert_eq!(client.next(), token_moved(2, 1, 3.0, 4.0));
}

#[test]
fn placements_keep_the_variant_they_were_placed_with() {
    let server = room_with_a_token();
    server.upload_token(JPEG);
    let mut client = server.connect();
    client.next();
    client.add_variants(1, &[JPEG]);
    client.next();

    client.place(PlaceToken {
        scene_id: 2,
        token_id: 1,
        variant_id: 9,
        ..PlaceToken::default()
    });
    client.place(PlaceToken {
        scene_id: 2,
        token_id: 1,
        variant_id: 2,
        ..PlaceToken::default()
    });

    assert_eq!(
        client.next(),
        token_placed(
            2,
            PlacedToken {
                variant_id: 2,
                ..placed(1, 1, 0.0, 0.0)
            }
        )
    );
}

#[test]
fn hiding_and_showing_placed_tokens_broadcasts_and_persists_across_snapshots() {
    let server = room_with_a_token();
    let mut editor = server.connect();
    let mut observer = server.connect();
    let _ = editor.next(); // Snapshot
    let _ = observer.next(); // Snapshot

    editor.place_token(2, 1, 10.0, 20.0);
    let _ = editor.next(); // TokenPlaced
    let _ = observer.next(); // TokenPlaced

    editor.set_tokens_hidden(2, vec![1], true);
    let expected = body(Body::TokensHiddenChanged(TokensHiddenChanged {
        scene_id: 2,
        placed_ids: vec![1],
        hidden: true,
    }));
    assert_eq!(editor.next(), expected);
    assert_eq!(observer.next(), expected);

    let Some(Body::Snapshot(snap)) = server.connect().next().body else {
        panic!("expected snapshot");
    };
    assert!(snap.scenes[1].placed[0].hidden);

    editor.set_tokens_hidden(2, vec![1], false);
    let expected_shown = body(Body::TokensHiddenChanged(TokensHiddenChanged {
        scene_id: 2,
        placed_ids: vec![1],
        hidden: false,
    }));
    assert_eq!(editor.next(), expected_shown);
    assert_eq!(observer.next(), expected_shown);
}
