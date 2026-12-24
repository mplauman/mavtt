use axum::http::StatusCode;
use mavtt::proto::{
    Grid, GridChanged, MapCollectionsChanged, MapDeleted, Scene, SceneCollectionsChanged,
    SceneDeleted, server_message::Body,
};

use super::harness::{
    IDENTITY, SQUARES, Server, body, grid, grid_changed, grid_of, map_added, map_asset, scene,
    scene_added, scene_changed, scene_with, snapshot, snapshot_with,
};
use crate::common::{JPEG, PNG, WEBP, map_id, map_path};

#[test]
fn snapshot_includes_the_current_map() {
    let server = Server::start();
    server.show(PNG);
    assert_eq!(server.connect().next(), snapshot(vec![scene(1, PNG)], 1));
}

#[test]
fn new_map_starts_a_scene_for_every_connection() {
    let server = Server::start();
    let mut first = server.connect();
    let mut second = server.connect();
    first.next();
    second.next();

    server.show(PNG);

    for client in [&mut first, &mut second] {
        client.expect_new_map(PNG);
        client.expect_new_current(scene(1, PNG));
    }
}

#[test]
fn showing_a_map_again_makes_another_scene_with_it() {
    let server = Server::start();
    let mut client = server.connect();
    client.next();

    server.show(PNG);
    server.show(JPEG);
    server.show(PNG);

    client.expect_new_map(PNG);
    client.expect_new_current(scene(1, PNG));
    client.expect_new_map(JPEG);
    client.expect_new_current(scene(2, JPEG));
    client.expect_new_current(scene(3, PNG));
    assert_eq!(
        server.connect().next(),
        snapshot(vec![scene(1, PNG), scene(2, JPEG), scene(3, PNG)], 3)
    );
}

#[test]
fn setting_the_grid_tells_every_connection_including_the_sender() {
    let server = Server::start();
    server.show(PNG);
    let mut sender = server.connect();
    let mut observer = server.connect();
    sender.next();
    observer.next();

    sender.set_grid(PNG, &SQUARES, true);

    assert_eq!(sender.next(), grid_changed(PNG, grid(SQUARES, true)));
    assert_eq!(observer.next(), grid_changed(PNG, grid(SQUARES, true)));
    assert_eq!(
        server.connect().next(),
        snapshot(vec![scene_with(1, PNG, grid(SQUARES, true))], 1)
    );
}

#[test]
fn the_grid_stays_with_its_map() {
    let server = Server::start();
    server.drop_map(PNG, &SQUARES, true, true);
    let mut client = server.connect();
    client.next();

    server.show(JPEG);
    client.expect_new_map(JPEG);
    client.expect_new_current(scene(2, JPEG));

    server.drop_map(PNG, &SQUARES, true, true);
    let squares = grid(SQUARES, true);
    client.expect_new_current(scene_with(3, PNG, squares.clone()));
    assert_eq!(
        server.connect().next(),
        snapshot(
            vec![
                scene_with(1, PNG, squares.clone()),
                scene(2, JPEG),
                scene_with(3, PNG, squares)
            ],
            3
        )
    );
}

#[test]
fn uploading_adds_the_map_for_everyone_without_a_scene() {
    let server = Server::start();
    let mut client = server.connect();
    client.next();

    server.upload_named(PNG, "Goblin Caves");
    server.upload_named(PNG, "Another name");

    let caves = map_asset(PNG, "Goblin Caves", grid(IDENTITY, false));
    assert_eq!(client.next(), map_added(caves.clone()));
    assert_eq!(
        server.connect().next(),
        snapshot_with(Vec::new(), 0, vec![caves])
    );
}

#[test]
fn map_names_are_trimmed_and_long_ones_dropped() {
    let server = Server::start();
    server.upload_named(PNG, " Caves ");
    server.upload_named(JPEG, &"é".repeat(65));

    assert_eq!(
        server.connect().next(),
        snapshot_with(
            Vec::new(),
            0,
            vec![
                map_asset(PNG, "Caves", grid(IDENTITY, false)),
                map_asset(JPEG, "", grid(IDENTITY, false))
            ]
        )
    );
}

#[test]
fn a_new_scene_arrives_with_its_grid() {
    let server = Server::start();
    let mut client = server.connect();
    client.next();

    server.drop_map(PNG, &SQUARES, true, true);

    client.expect_new_map(PNG);
    assert_eq!(client.next(), grid_changed(PNG, grid(SQUARES, true)));
    client.expect_new_current(scene_with(1, PNG, grid(SQUARES, true)));
}

#[test]
fn scenes_that_are_not_made_current_are_added_for_everyone() {
    let server = Server::start();
    server.show(PNG);
    let mut client = server.connect();
    client.next();

    server.drop_map(JPEG, &SQUARES, true, false);

    let jpeg = scene_with(2, JPEG, grid(SQUARES, true));
    client.expect_new_map(JPEG);
    assert_eq!(client.next(), grid_changed(JPEG, grid(SQUARES, true)));
    assert_eq!(client.next(), scene_added(jpeg.clone()));
    assert_eq!(
        server.connect().next(),
        snapshot(vec![scene(1, PNG), jpeg], 1)
    );
}

#[test]
fn a_new_scene_with_another_grid_realigns_its_map() {
    let server = Server::start();
    server.show(PNG);
    let mut client = server.connect();
    client.next();

    server.drop_map(PNG, &SQUARES, true, false);

    assert_eq!(client.next(), grid_changed(PNG, grid(SQUARES, true)));
    assert_eq!(
        client.next(),
        scene_added(scene_with(2, PNG, grid(SQUARES, true)))
    );
}

#[test]
fn scenes_for_maps_the_room_does_not_hold_or_unusable_grids_are_ignored() {
    let server = Server::start();
    server.upload(PNG);
    let mut client = server.connect();
    client.next();

    client.create_scene(JPEG, Some(grid(IDENTITY, false)), true, "");
    client.create_scene(
        PNG,
        Some(grid_of(
            &[1.0, 2.0, 0.0, 2.0, 4.0, 0.0, 0.0, 0.0, 1.0],
            false,
        )),
        true,
        "",
    );
    client.create_scene(PNG, Some(grid(SQUARES, false)), true, "");

    assert_eq!(client.next(), grid_changed(PNG, grid(SQUARES, false)));
    client.expect_new_current(scene_with(1, PNG, grid(SQUARES, false)));
}

#[test]
fn grids_for_another_map_are_ignored() {
    let server = Server::start();
    server.show(PNG);
    let mut client = server.connect();
    client.next();

    client.set_grid(JPEG, &SQUARES, true);
    client.set_grid(PNG, &IDENTITY, true);

    assert_eq!(client.next(), grid_changed(PNG, grid(IDENTITY, true)));
}

#[test]
fn unusable_transforms_are_ignored() {
    let server = Server::start();
    server.show(PNG);
    let mut client = server.connect();
    client.next();

    client.set_grid(PNG, &SQUARES[..8], true);
    client.set_grid(
        PNG,
        &[f64::NAN, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0],
        true,
    );
    client.set_grid(PNG, &[1.0, 2.0, 0.0, 2.0, 4.0, 0.0, 0.0, 0.0, 1.0], true);
    client.set_grid(PNG, &SQUARES, true);

    assert_eq!(client.next(), grid_changed(PNG, grid(SQUARES, true)));
}

#[test]
fn an_empty_transform_means_identity() {
    let server = Server::start();
    server.show(PNG);
    let mut client = server.connect();
    client.next();
    client.set_grid(PNG, &SQUARES, false);
    client.next();

    client.set_grid(PNG, &[], true);

    assert_eq!(client.next(), grid_changed(PNG, grid(IDENTITY, true)));
}

#[test]
fn an_unchanged_grid_is_not_sent_again() {
    let server = Server::start();
    server.show(PNG);
    let mut client = server.connect();
    client.next();

    client.set_grid(PNG, &IDENTITY, false);
    client.set_grid(PNG, &SQUARES, false);

    assert_eq!(client.next(), grid_changed(PNG, grid(SQUARES, false)));
}

#[test]
fn any_scenes_grid_can_be_set() {
    let server = Server::start();
    server.show(PNG);
    server.show(JPEG);
    let mut client = server.connect();
    client.next();

    client.set_grid(PNG, &SQUARES, true);
    client.set_grid(JPEG, &SQUARES, true);

    assert_eq!(client.next(), grid_changed(PNG, grid(SQUARES, true)));
    assert_eq!(client.next(), grid_changed(JPEG, grid(SQUARES, true)));
}

#[test]
fn grids_of_maps_without_a_scene_can_be_set() {
    let server = Server::start();
    server.upload(JPEG);
    let mut client = server.connect();
    client.next();

    client.set_grid(JPEG, &SQUARES, true);

    assert_eq!(client.next(), grid_changed(JPEG, grid(SQUARES, true)));
}

#[test]
fn uploads_say_whether_the_map_has_a_scene() {
    let server = Server::start();
    assert!(!server.upload(PNG));
    assert!(!server.upload(PNG));
    server.show(PNG);
    assert!(server.upload(PNG));
}

#[test]
fn a_scene_made_without_a_grid_keeps_the_maps_grid() {
    let server = Server::start();
    server.drop_map(PNG, &SQUARES, true, true);
    server.show(JPEG);
    let mut client = server.connect();
    client.next();

    client.create_scene(PNG, None, true, "");

    let squares = grid(SQUARES, true);
    client.expect_new_current(scene_with(3, PNG, squares.clone()));
    assert_eq!(
        server.connect().next(),
        snapshot(
            vec![
                scene_with(1, PNG, squares.clone()),
                scene(2, JPEG),
                scene_with(3, PNG, squares)
            ],
            3
        )
    );
}

#[test]
fn the_grid_carries_its_scale() {
    let server = Server::start();
    let leagues = Grid {
        distance: 10.0,
        unit: "leagues".to_owned(),
        ..grid(SQUARES, true)
    };
    server.upload(PNG);
    let mut client = server.connect();
    client.next();

    client.create_scene(PNG, Some(leagues.clone()), true, "");

    assert_eq!(client.next(), grid_changed(PNG, leagues.clone()));
    client.expect_new_current(scene_with(1, PNG, leagues));
}

#[test]
fn unusable_scales_are_ignored() {
    let server = Server::start();
    server.show(PNG);
    let mut client = server.connect();
    client.next();

    for distance in [0.0, -5.0, f64::NAN, f64::INFINITY] {
        client.set_whole_grid(
            PNG,
            Grid {
                distance,
                ..grid(SQUARES, true)
            },
        );
    }
    client.set_whole_grid(
        PNG,
        Grid {
            unit: "x".repeat(17),
            ..grid(SQUARES, true)
        },
    );
    let longest = Grid {
        distance: 1.5,
        unit: "é".repeat(16),
        ..grid(SQUARES, true)
    };
    client.set_whole_grid(PNG, longest.clone());

    assert_eq!(client.next(), grid_changed(PNG, longest));
}

#[test]
fn scenes_keep_the_name_they_were_made_with() {
    let server = Server::start();
    server.upload(PNG);
    let mut client = server.connect();
    client.next();

    client.create_scene(PNG, None, false, "  Goblin Caves  ");
    client.create_scene(PNG, None, true, "Somewhere else");

    let caves = Scene {
        name: "Goblin Caves".to_owned(),
        ..scene(1, PNG)
    };
    let elsewhere = Scene {
        name: "Somewhere else".to_owned(),
        ..scene(2, PNG)
    };
    assert_eq!(client.next(), scene_added(caves.clone()));
    client.expect_new_current(elsewhere.clone());
    assert_eq!(server.connect().next(), snapshot(vec![caves, elsewhere], 2));
}

#[test]
fn scene_names_that_are_too_long_are_ignored() {
    let server = Server::start();
    server.upload(PNG);
    let mut client = server.connect();
    client.next();

    client.create_scene(PNG, None, true, &"x".repeat(65));
    client.create_scene(PNG, None, true, &"é".repeat(64));

    client.expect_new_current(Scene {
        name: "é".repeat(64),
        ..scene(1, PNG)
    });
}

#[test]
fn setting_the_current_scene_switches_everyone() {
    let server = Server::start();
    server.show(PNG);
    server.show(JPEG);
    let mut sender = server.connect();
    let mut observer = server.connect();
    sender.next();
    observer.next();

    sender.set_current_scene(1);

    assert_eq!(sender.next(), scene_changed(1));
    assert_eq!(observer.next(), scene_changed(1));
    assert_eq!(
        server.connect().next(),
        snapshot(vec![scene(1, PNG), scene(2, JPEG)], 1)
    );
}

#[test]
fn setting_an_unknown_or_current_scene_is_ignored() {
    let server = Server::start();
    server.show(PNG);
    server.show(JPEG);
    let mut client = server.connect();
    client.next();

    client.set_current_scene(0);
    client.set_current_scene(3);
    client.set_current_scene(2);
    client.set_current_scene(1);

    assert_eq!(client.next(), scene_changed(1));
}

#[test]
fn realigning_a_map_that_is_not_current_tells_everyone() {
    let server = Server::start();
    server.show(PNG);
    server.show(JPEG);
    let mut client = server.connect();
    client.next();

    server.drop_map(PNG, &SQUARES, true, false);

    assert_eq!(client.next(), grid_changed(PNG, grid(SQUARES, true)));
}

#[test]
fn deleting_a_scene_keeps_its_map() {
    let server = Server::start();
    server.show(PNG);
    server.show(JPEG);
    let mut client = server.connect();
    client.next();

    client.delete_scene(9);
    client.delete_scene(1);

    assert_eq!(
        client.next(),
        body(Body::SceneDeleted(SceneDeleted { scene_id: 1 }))
    );
    assert_eq!(
        server.connect().next(),
        snapshot_with(
            vec![scene(2, JPEG)],
            2,
            vec![
                map_asset(PNG, "", grid(IDENTITY, false)),
                map_asset(JPEG, "", grid(IDENTITY, false))
            ]
        )
    );
    assert_eq!(server.status_of(&map_path(PNG)), StatusCode::OK);
    assert!(!server.upload(PNG));
}

#[test]
fn deleting_a_map_deletes_it_and_every_scene_on_it_for_everyone() {
    let server = Server::start();
    server.show(PNG);
    server.show(JPEG);
    server.show(PNG);
    let mut sender = server.connect();
    let mut observer = server.connect();
    sender.next();
    observer.next();

    sender.delete_map(WEBP);
    sender.delete_map(PNG);

    for client in [&mut sender, &mut observer] {
        assert_eq!(
            client.next(),
            body(Body::SceneDeleted(SceneDeleted { scene_id: 1 }))
        );
        assert_eq!(
            client.next(),
            body(Body::SceneDeleted(SceneDeleted { scene_id: 3 }))
        );
        assert_eq!(
            client.next(),
            body(Body::MapDeleted(MapDeleted {
                map_id: map_id(PNG)
            }))
        );
    }
    assert_eq!(server.connect().next(), snapshot(vec![scene(2, JPEG)], 0));
    assert_eq!(server.status_of(&map_path(PNG)), StatusCode::NOT_FOUND);

    let server = server.restart();
    assert_eq!(server.connect().next(), snapshot(vec![scene(2, JPEG)], 0));
    assert_eq!(server.status_of(&map_path(PNG)), StatusCode::NOT_FOUND);
    assert!(!server.upload(PNG));
}

#[test]
fn deleting_the_current_scene_leaves_no_scene() {
    let server = Server::start();
    server.show(PNG);
    server.show(JPEG);
    let mut client = server.connect();
    client.next();

    client.delete_scene(2);

    assert_eq!(
        client.next(),
        body(Body::SceneDeleted(SceneDeleted { scene_id: 2 }))
    );
    assert_eq!(
        server.connect().next(),
        snapshot_with(
            vec![scene(1, PNG)],
            0,
            vec![
                map_asset(PNG, "", grid(IDENTITY, false)),
                map_asset(JPEG, "", grid(IDENTITY, false))
            ]
        )
    );
}

#[test]
fn scene_grid_overrides_are_scoped_and_resettable() {
    let server = Server::start();
    server.upload(PNG);
    let mut editor = server.connect();
    let mut observer = server.connect();
    let _ = editor.next();
    let _ = observer.next();

    editor.create_scene(PNG, None, true, "Day");
    let _ = editor.next();
    let _ = editor.next();
    let _ = observer.next();
    let _ = observer.next();

    editor.create_scene(PNG, None, false, "Night");
    let _ = editor.next();
    let _ = observer.next();

    let override_grid = Grid {
        transform: SQUARES.to_vec(),
        show: true,
        distance: 10.0,
        unit: "'".to_owned(),
    };
    editor.set_scene_grid(2, Some(override_grid.clone()));
    let expected_override = body(Body::GridChanged(GridChanged {
        map_id: map_id(PNG),
        grid: Some(override_grid.clone()),
        scene_id: Some(2),
        grid_override: true,
    }));
    assert_eq!(editor.next(), expected_override);
    assert_eq!(observer.next(), expected_override);

    // Updating the map grid broadcasts scene_id = None; scene 2 keeps its override on reconnect.
    let map_grid = Grid {
        transform: IDENTITY.to_vec(),
        show: false,
        distance: 1.0,
        unit: "m".to_owned(),
    };
    editor.set_whole_grid(PNG, map_grid.clone());
    assert_eq!(editor.next(), grid_changed(PNG, map_grid.clone()));
    assert_eq!(observer.next(), grid_changed(PNG, map_grid.clone()));

    let Some(Body::Snapshot(snap)) = server.connect().next().body else {
        panic!("expected snapshot");
    };
    assert_eq!(snap.scenes[0].grid, Some(map_grid.clone()));
    assert!(!snap.scenes[0].grid_override);
    assert_eq!(snap.scenes[1].grid, Some(override_grid));
    assert!(snap.scenes[1].grid_override);

    // Resetting scene 2's override restores the map's grid.
    editor.set_scene_grid(2, None);
    let expected_reset = body(Body::GridChanged(GridChanged {
        map_id: map_id(PNG),
        grid: Some(map_grid),
        scene_id: Some(2),
        grid_override: false,
    }));
    assert_eq!(editor.next(), expected_reset);
    assert_eq!(observer.next(), expected_reset);
}

#[test]
fn setting_scene_and_map_collections_normalizes_and_broadcasts() {
    let server = Server::start();
    server.show(PNG);
    let mut editor = server.connect();
    let mut observer = server.connect();
    editor.next();
    observer.next();

    editor.set_scene_collections(
        1,
        vec![
            "  Towns ".to_owned(),
            "towns".to_owned(),
            "Act 1".to_owned(),
        ],
    );
    let expected_scene = body(Body::SceneCollectionsChanged(SceneCollectionsChanged {
        scene_id: 1,
        collections: vec!["Act 1".to_owned(), "Towns".to_owned()],
    }));
    assert_eq!(editor.next(), expected_scene);
    assert_eq!(observer.next(), expected_scene);

    editor.set_map_collections(PNG, vec!["  Battlemaps ".to_owned(), "Forest".to_owned()]);
    let expected_map = body(Body::MapCollectionsChanged(MapCollectionsChanged {
        map_id: map_id(PNG),
        collections: vec!["Battlemaps".to_owned(), "Forest".to_owned()],
    }));
    assert_eq!(editor.next(), expected_map);
    assert_eq!(observer.next(), expected_map);

    let Some(Body::Snapshot(snap)) = server.connect().next().body else {
        panic!("expected snapshot");
    };
    assert_eq!(snap.scenes[0].collections, vec!["Act 1", "Towns"]);
    assert_eq!(snap.maps[0].collections, vec!["Battlemaps", "Forest"]);
}
