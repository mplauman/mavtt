use mavtt::proto::{
    AddFogStroke, FogPoint, FogReset, FogStroke, FogStrokeAdded, client_message,
    server_message::Body,
};

use super::harness::{body, room_with_a_token};

#[test]
fn fog_strokes_and_reset_broadcast_and_persist_across_snapshots() {
    let server = room_with_a_token();
    let mut editor = server.connect();
    let mut observer = server.connect();
    let _ = editor.next(); // Snapshot
    let _ = observer.next(); // Snapshot

    editor.ask(client_message::Body::AddFogStroke(AddFogStroke {
        scene_id: 2,
        reveal: false,
        radius: 32.0,
        points: vec![FogPoint { x: 10.0, y: 20.0 }, FogPoint { x: 40.0, y: 50.0 }],
        request_id: 42,
        restore_id: 0,
    }));
    let expected_add = body(Body::FogStrokeAdded(FogStrokeAdded {
        scene_id: 2,
        stroke: Some(FogStroke {
            id: 1,
            reveal: false,
            radius: 32.0,
            points: vec![FogPoint { x: 10.0, y: 20.0 }, FogPoint { x: 40.0, y: 50.0 }],
        }),
        request_id: 42,
    }));
    assert_eq!(editor.next(), expected_add);
    assert_eq!(observer.next(), expected_add);

    let Some(Body::Snapshot(snap)) = server.connect().next().body else {
        panic!("expected snapshot");
    };
    assert_eq!(snap.scenes[1].fog_strokes.len(), 1);
    assert!(!snap.scenes[1].fog_filled);

    editor.reset_fog(2, true);
    let expected_reset = body(Body::FogReset(FogReset {
        scene_id: 2,
        fog_filled: true,
        strokes: Vec::new(),
    }));
    assert_eq!(editor.next(), expected_reset);
    assert_eq!(observer.next(), expected_reset);
}
