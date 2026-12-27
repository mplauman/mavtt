use axum::http::StatusCode;
use mavtt::proto::{
    CreateToken, SizeToken, Snapshot, Token, TokenChanged, TokenDeleted, VariantFit,
    server_message::Body,
};

use super::harness::{
    IDENTITY, SQUARES, Server, body, changed_variants, room_with_a_token, sized, snapshot, token,
    token_added, variant,
};
use crate::common::{JPEG, PNG, WEBP, map_id, token_path};

#[test]
fn new_tokens_are_added_for_everyone() {
    let server = Server::start();
    server.upload_token(PNG);
    let (mut sender, mut observer) = server.connect_pair();

    sender.create_token(PNG, "  Goblin  ");

    assert_eq!(sender.next(), token_added(token(1, PNG, "Goblin")));
    assert_eq!(observer.next(), token_added(token(1, PNG, "Goblin")));
    assert_eq!(
        server.connect().next(),
        body(Body::Snapshot(Snapshot {
            tokens: vec![token(1, PNG, "Goblin")],
            ..Snapshot::default()
        }))
    );
}

#[test]
fn uploading_a_token_image_alone_shows_nothing() {
    let server = Server::start();
    let mut client = server.connect_ready();

    assert!(!server.upload_token(PNG));
    client.ripple(0.0, 0.0);
    let mut other = server.connect();
    assert_eq!(other.next(), snapshot(Vec::new(), 0));
}

#[test]
fn an_image_keeps_its_one_token() {
    let server = Server::start();
    server.upload_token(PNG);
    server.upload_token(JPEG);
    let mut client = server.connect_ready();

    client.create_token(PNG, "Goblin");
    client.create_token(PNG, "Another goblin");
    client.create_token(JPEG, "Owlbear");

    assert_eq!(client.next(), token_added(token(1, PNG, "Goblin")));
    assert_eq!(client.next(), token_added(token(2, JPEG, "Owlbear")));
    assert!(server.upload_token(PNG));
}

#[test]
fn tokens_for_images_the_room_does_not_hold_or_long_names_are_ignored() {
    let server = Server::start();
    server.upload_token(PNG);
    server.upload(JPEG);
    let mut client = server.connect_ready();

    client.create_token(JPEG, "Map");
    client.create_token(PNG, &"x".repeat(65));
    client.create_token(PNG, &"é".repeat(64));

    assert_eq!(client.next(), token_added(token(1, PNG, &"é".repeat(64))));
}

#[test]
fn tokens_keep_their_size_and_fit() {
    let server = Server::start();
    server.upload_token(PNG);
    let mut client = server.connect_ready();

    client.create_sized_token(CreateToken {
        image_id: map_id(PNG),
        name: "Owlbear".to_owned(),
        width: 2.0,
        height: 2.0,
        transform: IDENTITY.to_vec(),
        ..CreateToken::default()
    });

    let owlbear = Token {
        width: 2.0,
        height: 2.0,
        variants: vec![variant(1, PNG, &IDENTITY)],
        ..token(1, PNG, "Owlbear")
    };
    assert_eq!(client.next(), token_added(owlbear.clone()));
    assert_eq!(
        server.connect().next(),
        body(Body::Snapshot(Snapshot {
            tokens: vec![owlbear],
            ..Snapshot::default()
        }))
    );
}

#[test]
fn tokens_with_unusable_sizes_or_fits_are_ignored() {
    let server = Server::start();
    server.upload_token(PNG);
    let mut client = server.connect_ready();
    let sized = |width: f64, height: f64, transform: &[f64]| CreateToken {
        image_id: map_id(PNG),
        width,
        height,
        transform: transform.to_vec(),
        ..CreateToken::default()
    };

    for size in [0.0, -1.0, f64::NAN, f64::INFINITY] {
        client.create_sized_token(sized(size, 1.0, &SQUARES));
        client.create_sized_token(sized(1.0, size, &SQUARES));
    }
    client.create_sized_token(sized(1.0, 1.0, &SQUARES[..8]));
    client.create_sized_token(sized(
        1.0,
        1.0,
        &[1.0, 2.0, 0.0, 2.0, 4.0, 0.0, 0.0, 0.0, 1.0],
    ));
    client.create_sized_token(sized(0.5, 0.5, &[]));

    assert_eq!(
        client.next(),
        token_added(Token {
            width: 0.5,
            height: 0.5,
            variants: vec![variant(1, PNG, &IDENTITY)],
            ..token(1, PNG, "")
        })
    );
}

#[test]
fn resizing_a_token_tells_everyone_and_sticks() {
    let server = room_with_a_token();
    let (mut sizer, mut observer) = server.connect_pair();

    sizer.size_token(sized(1, 2.0));

    let changed = Token {
        width: 2.0,
        height: 2.0,
        variants: vec![variant(1, PNG, &IDENTITY)],
        ..token(1, PNG, "Goblin")
    };
    let message = body(Body::TokenChanged(TokenChanged {
        token: Some(changed.clone()),
    }));
    assert_eq!(sizer.next(), message);
    assert_eq!(observer.next(), message);
    assert_eq!(server.snapshot().tokens, [changed]);
}

#[test]
fn unusable_or_unchanged_sizes_and_unknown_tokens_are_ignored() {
    let server = room_with_a_token();
    let mut client = server.connect_ready();

    client.size_token(sized(9, 2.0));
    client.size_token(sized(1, 0.0));
    client.size_token(sized(1, f64::NAN));
    client.size_token(SizeToken {
        fits: vec![VariantFit {
            variant_id: 1,
            transform: vec![0.0; 9],
            ..VariantFit::default()
        }],
        ..sized(1, 2.0)
    });
    client.size_token(SizeToken {
        fits: vec![VariantFit {
            variant_id: 1,
            transform: SQUARES.to_vec(),
            ..VariantFit::default()
        }],
        ..sized(1, 1.0)
    });
    client.size_token(sized(1, 3.0));

    let Some(Body::TokenChanged(TokenChanged { token: Some(token) })) = client.next().body else {
        panic!("expected a changed token");
    };
    assert_eq!(token.width, 3.0);
}

#[test]
fn renaming_a_token_tells_everyone_and_sticks() {
    let server = room_with_a_token();
    let (mut renamer, mut observer) = server.connect_pair();

    renamer.rename_token(1, "  Goblin Boss ");

    let changed = Token {
        variants: vec![variant(1, PNG, &SQUARES)],
        ..token(1, PNG, "Goblin Boss")
    };
    let message = body(Body::TokenChanged(TokenChanged {
        token: Some(changed.clone()),
    }));
    assert_eq!(renamer.next(), message);
    assert_eq!(observer.next(), message);
    assert_eq!(server.snapshot().tokens, [changed]);
}

#[test]
fn deleting_a_token_removes_it_its_image_and_its_placements_everywhere() {
    let server = room_with_a_token();
    let mut client = server.connect_ready();
    client.place_token(2, 1, 0.0, 0.0);
    client.next();
    client.set_current_scene(1);
    client.next();
    client.place_token(1, 1, 5.0, 5.0);
    client.next();

    client.delete_token(9);
    client.delete_token(1);

    assert_eq!(
        client.next(),
        body(Body::TokenDeleted(TokenDeleted { token_id: 1 }))
    );
    let snapshot = server.snapshot();
    assert_eq!(snapshot.tokens, []);
    assert!(snapshot.scenes.iter().all(|s| s.placed.is_empty()));
    assert_eq!(server.status_of(&token_path(PNG)), StatusCode::NOT_FOUND);
    assert!(!server.upload_token(PNG));
}

#[test]
fn variants_added_to_a_token_tell_everyone_and_mark_their_images_as_used() {
    let server = room_with_a_token();
    server.upload_token(JPEG);
    server.upload_token(WEBP);
    let (mut adder, mut observer) = server.connect_pair();

    adder.add_variants(9, &[JPEG]);
    adder.add_variants(1, &[PNG]);
    adder.add_variants(1, &[JPEG, WEBP]);

    let expected = vec![
        variant(1, PNG, &SQUARES),
        variant(2, JPEG, &SQUARES),
        variant(3, WEBP, &SQUARES),
    ];
    let message = adder.next();
    assert_eq!(observer.next(), message);
    assert_eq!(changed_variants(message), expected);
    assert!(server.upload_token(JPEG));
    assert_eq!(server.snapshot().tokens[0].variants, expected);
}

#[test]
fn removing_a_variant_drops_its_image_and_placements_but_never_the_last_one() {
    let server = room_with_a_token();
    server.upload_token(JPEG);
    let mut client = server.connect_ready();
    client.add_variants(1, &[JPEG]);
    client.next();
    client.place_token(2, 1, 0.0, 0.0);
    client.next();

    client.remove_variant(1, 9);
    client.remove_variant(1, 1);
    client.remove_variant(1, 2);

    assert_eq!(
        changed_variants(client.next()),
        [variant(2, JPEG, &SQUARES)]
    );
    assert!(server.snapshot().scenes[1].placed.is_empty());
    assert_eq!(server.status_of(&token_path(PNG)), StatusCode::NOT_FOUND);
    assert_eq!(server.status_of(&token_path(JPEG)), StatusCode::OK);
}

#[test]
fn setting_token_collections_normalizes_and_broadcasts_changed_tokens() {
    let server = room_with_a_token();
    server.upload_token(JPEG);
    let (mut editor, mut observer) = server.connect_pair();

    editor.create_sized_token(CreateToken {
        image_id: map_id(JPEG),
        name: "Wolf".to_owned(),
        width: 1.0,
        height: 1.0,
        transform: SQUARES.to_vec(),
        collections: vec!["  Beasts ".to_owned(), "beasts".to_owned(), "".to_owned()],
        ..CreateToken::default()
    });
    let wolf = Token {
        collections: vec!["Beasts".to_owned()],
        ..token(2, JPEG, "Wolf")
    };
    assert_eq!(editor.next(), token_added(wolf.clone()));
    assert_eq!(observer.next(), token_added(wolf));

    editor.set_token_collections(
        vec![1, 2, 99],
        vec!["  Beasts ".to_owned(), "Session 1".to_owned()],
    );

    let expected_1 = Token {
        collections: vec!["Beasts".to_owned(), "Session 1".to_owned()],
        ..token(1, PNG, "Goblin")
    };
    let expected_2 = Token {
        collections: vec!["Beasts".to_owned(), "Session 1".to_owned()],
        ..token(2, JPEG, "Wolf")
    };
    for expected in [expected_1.clone(), expected_2.clone()] {
        let message = body(Body::TokenChanged(TokenChanged {
            token: Some(expected),
        }));
        assert_eq!(editor.next(), message);
        assert_eq!(observer.next(), message);
    }

    assert_eq!(server.snapshot().tokens, [expected_1, expected_2]);
}

#[test]
fn tokens_with_source_and_baked_images_round_trip_and_refit_via_ws() {
    let server = Server::start();
    server.upload_token(PNG);
    server.upload_token(JPEG);
    server.upload_token(WEBP);
    let mut client = server.connect_ready();

    client.create_sized_token(CreateToken {
        image_id: map_id(JPEG),
        name: "Knight".to_owned(),
        width: 1.0,
        height: 1.0,
        transform: IDENTITY.to_vec(),
        source_image_id: map_id(PNG),
        source_transform: SQUARES.to_vec(),
        border_id: 3,
        framing_edited: true,
        ..CreateToken::default()
    });

    let created = match client.next().body {
        Some(Body::TokenAdded(added)) => added.token.unwrap(),
        other => panic!("expected TokenAdded, got {other:?}"),
    };
    assert_eq!(created.variants[0].image_id, map_id(JPEG));
    assert_eq!(created.variants[0].source_image_id, map_id(PNG));
    assert_eq!(created.variants[0].source_transform, SQUARES);
    assert_eq!(created.variants[0].border_id, 3);
    assert!(created.variants[0].framing_edited);

    // Refit with a newly baked image (WEBP) and updated border_id/source_transform.
    client.size_token(SizeToken {
        token_id: 1,
        width: 2.0,
        height: 2.0,
        fits: vec![VariantFit {
            variant_id: 1,
            transform: IDENTITY.to_vec(),
            image_id: map_id(WEBP),
            source_transform: IDENTITY.to_vec(),
            border_id: Some(4),
            framing_edited: Some(false),
        }],
    });

    let changed = match client.next().body {
        Some(Body::TokenChanged(c)) => c.token.unwrap(),
        other => panic!("expected TokenChanged, got {other:?}"),
    };
    assert_eq!(changed.width, 2.0);
    assert_eq!(changed.variants[0].image_id, map_id(WEBP));
    assert_eq!(changed.variants[0].source_image_id, map_id(PNG));
    assert_eq!(changed.variants[0].source_transform, IDENTITY);
    assert_eq!(changed.variants[0].border_id, 4);
    assert!(!changed.variants[0].framing_edited);
    // Replaced baked image (JPEG) is dropped, while source (PNG) and new baked (WEBP) stay.
    assert_eq!(server.status_of(&token_path(JPEG)), StatusCode::NOT_FOUND);
    assert_eq!(server.status_of(&token_path(PNG)), StatusCode::OK);
    assert_eq!(server.status_of(&token_path(WEBP)), StatusCode::OK);
}
