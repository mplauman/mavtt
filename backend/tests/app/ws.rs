use std::{net::TcpStream, time::Duration};

use axum::{Router, http::StatusCode};
use mavtt::proto::{
    AddFogStroke, AddVariants, ClientMessage, CreateScene, CreateToken, DeleteMap, DeleteScene,
    DeleteToken, FogPoint, FogReset, FogStroke, FogStrokeAdded, Grid, GridChanged, Hello, Join,
    MapAdded, MapAsset, MapCollectionsChanged, MapDeleted, MapRef, MapUploaded, Move, MoveTokens,
    NewVariant, PlaceToken, PlacedToken, Player, PlayerJoined, PlayerLeft, ProtocolVersion, Pull,
    RemoveToken, RemoveVariant, RenameToken, ResetFog, Ripple, Scene, SceneAdded, SceneChanged,
    SceneCollectionsChanged, SceneDeleted, ServerMessage, SetCurrentScene, SetGrid,
    SetMapCollections, SetSceneCollections, SetTokenCollections, SetTokensHidden, SizeToken,
    Snapshot, Token, TokenAdded, TokenChanged, TokenDeleted, TokenPlaced, TokenRemoved,
    TokenUploaded, TokensHiddenChanged, TokensMoved, Variant, VariantFit, client_message,
    server_message::Body,
};
use prost::Message as _;
use tokio::{net::TcpListener, runtime::Runtime};
use tokio_tungstenite::tungstenite::{self, Message, WebSocket, stream::MaybeTlsStream};

use crate::common::{
    JPEG, PNG, STATIC_DIR, TempDir, WEBP, get, map_id, map_path, put_named_map, put_token, send,
    token_path,
};

struct Server {
    runtime: Runtime,
    router: Router,
    shutdown: mavtt::Shutdown,
    url: String,
    data: TempDir,
}

impl Server {
    fn start() -> Self {
        Self::start_in(TempDir::new(), None)
    }

    fn with_leave_grace(grace: Duration) -> Self {
        Self::start_in(TempDir::new(), Some(grace))
    }

    fn restart(self) -> Self {
        self.shutdown.save();
        let Self {
            runtime,
            router,
            shutdown,
            data,
            ..
        } = self;
        drop((router, shutdown));
        drop(runtime);
        Self::start_in(data, None)
    }

    fn start_in(data: TempDir, leave_grace: Option<Duration>) -> Self {
        let (router, shutdown) = match leave_grace {
            Some(grace) => mavtt::app_with_leave_grace(STATIC_DIR, data.path(), grace),
            None => mavtt::app(STATIC_DIR, data.path()),
        }
        .unwrap();
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .unwrap();
        let listener = runtime.block_on(TcpListener::bind("127.0.0.1:0")).unwrap();
        let url = format!("ws://{}/api/ws", listener.local_addr().unwrap());
        let served = router.clone();
        runtime.spawn(async move { axum::serve(listener, served).await });
        Self {
            runtime,
            router,
            shutdown,
            url,
            data,
        }
    }

    fn connect(&self) -> Client {
        let (mut socket, _) = tungstenite::connect(&self.url).unwrap();
        if let MaybeTlsStream::Plain(stream) = socket.get_mut() {
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
        }
        let mut client = Client(socket);
        assert_eq!(
            client.next(),
            body(Body::Hello(Hello {
                protocol_version: ProtocolVersion::Current as u32
            }))
        );
        client
    }

    fn upload(&self, bytes: &[u8]) -> bool {
        self.upload_named(bytes, "")
    }

    fn upload_named(&self, bytes: &[u8], name: &str) -> bool {
        let reply = self
            .runtime
            .block_on(send(&self.router, put_named_map(bytes.to_vec(), name)));
        assert_eq!(reply.status, StatusCode::OK);
        MapUploaded::decode(&reply.body[..]).unwrap().has_scene
    }

    fn upload_token(&self, bytes: &[u8]) -> bool {
        let reply = self
            .runtime
            .block_on(send(&self.router, put_token(bytes.to_vec())));
        assert_eq!(reply.status, StatusCode::OK);
        TokenUploaded::decode(&reply.body[..]).unwrap().has_token
    }

    fn drop_map(&self, bytes: &[u8], transform: &[f64], show: bool, current: bool) {
        self.upload(bytes);
        let mut client = self.connect();
        client.next();
        client.create_scene(bytes, Some(grid_of(transform, show)), current, "");
        client.leave();
    }

    fn status_of(&self, path: &str) -> StatusCode {
        self.runtime.block_on(send(&self.router, get(path))).status
    }

    fn show(&self, bytes: &[u8]) {
        self.drop_map(bytes, &IDENTITY, false, true);
    }
}

struct Client(WebSocket<MaybeTlsStream<TcpStream>>);

impl Client {
    fn next(&mut self) -> ServerMessage {
        ServerMessage {
            seq: 0,
            ..self.next_sequenced()
        }
    }

    fn next_sequenced(&mut self) -> ServerMessage {
        match self.0.read().unwrap() {
            Message::Binary(bytes) => ServerMessage::decode(bytes).unwrap(),
            other => panic!("expected a binary frame, got {other:?}"),
        }
    }

    fn join(&mut self, name: &str) {
        self.join_session(name, &[]);
    }

    fn join_session(&mut self, name: &str, session_id: &[u8]) {
        let join = ClientMessage {
            body: Some(client_message::Body::Join(Join {
                name: name.to_owned(),
                session_id: session_id.to_vec(),
            })),
        };
        self.0
            .send(Message::Binary(join.encode_to_vec().into()))
            .unwrap();
    }

    fn ripple(&mut self, x: f64, y: f64) {
        let ripple = ClientMessage {
            body: Some(client_message::Body::Ripple(Ripple { x, y })),
        };
        self.0
            .send(Message::Binary(ripple.encode_to_vec().into()))
            .unwrap();
    }

    fn pull(&mut self, x: f64, y: f64, scale: f64, target_player_id: Option<u64>) {
        let pull = ClientMessage {
            body: Some(client_message::Body::Pull(Pull {
                x,
                y,
                scale,
                target_player_id,
            })),
        };
        self.0
            .send(Message::Binary(pull.encode_to_vec().into()))
            .unwrap();
    }

    fn set_grid(&mut self, map: &[u8], transform: &[f64], show: bool) {
        self.set_whole_grid(map, grid_of(transform, show));
    }

    fn set_whole_grid(&mut self, map: &[u8], grid: Grid) {
        let set = ClientMessage {
            body: Some(client_message::Body::SetGrid(SetGrid {
                map_id: map_id(map),
                grid: Some(grid),
                scene_id: None,
            })),
        };
        self.0
            .send(Message::Binary(set.encode_to_vec().into()))
            .unwrap();
    }

    fn set_scene_grid(&mut self, scene_id: u64, grid: Option<Grid>) {
        let set = ClientMessage {
            body: Some(client_message::Body::SetGrid(SetGrid {
                map_id: Vec::new(),
                grid,
                scene_id: Some(scene_id),
            })),
        };
        self.0
            .send(Message::Binary(set.encode_to_vec().into()))
            .unwrap();
    }

    fn create_scene(&mut self, map: &[u8], grid: Option<Grid>, current: bool, name: &str) {
        let create = ClientMessage {
            body: Some(client_message::Body::CreateScene(CreateScene {
                map_id: map_id(map),
                grid,
                current,
                name: name.to_owned(),
            })),
        };
        self.0
            .send(Message::Binary(create.encode_to_vec().into()))
            .unwrap();
    }

    fn create_token(&mut self, image: &[u8], name: &str) {
        self.create_sized_token(CreateToken {
            image_id: map_id(image),
            name: name.to_owned(),
            ..one_square()
        });
    }

    fn create_sized_token(&mut self, token: CreateToken) {
        let create = ClientMessage {
            body: Some(client_message::Body::CreateToken(token)),
        };
        self.0
            .send(Message::Binary(create.encode_to_vec().into()))
            .unwrap();
    }

    fn place_token(&mut self, scene_id: u64, token_id: u64, x: f64, y: f64) {
        self.place(PlaceToken {
            scene_id,
            token_id,
            x,
            y,
            variant_id: token_id,
            ..PlaceToken::default()
        });
    }

    fn place(&mut self, place: PlaceToken) {
        let place = ClientMessage {
            body: Some(client_message::Body::PlaceToken(place)),
        };
        self.0
            .send(Message::Binary(place.encode_to_vec().into()))
            .unwrap();
    }

    fn remove_token(&mut self, scene_id: u64, placed_id: u64) {
        let request = ClientMessage {
            body: Some(client_message::Body::RemoveToken(RemoveToken {
                scene_id,
                placed_id,
            })),
        };
        self.0
            .send(Message::Binary(request.encode_to_vec().into()))
            .unwrap();
    }

    fn move_token(&mut self, scene_id: u64, placed_id: u64, x: f64, y: f64) {
        self.move_tokens(scene_id, vec![Move { placed_id, x, y }]);
    }

    fn move_tokens(&mut self, scene_id: u64, moves: Vec<Move>) {
        let request = ClientMessage {
            body: Some(client_message::Body::MoveTokens(MoveTokens {
                scene_id,
                moves,
            })),
        };
        self.0
            .send(Message::Binary(request.encode_to_vec().into()))
            .unwrap();
    }

    fn ask(&mut self, body: client_message::Body) {
        let request = ClientMessage { body: Some(body) };
        self.0
            .send(Message::Binary(request.encode_to_vec().into()))
            .unwrap();
    }

    fn size_token(&mut self, size: SizeToken) {
        self.ask(client_message::Body::SizeToken(size));
    }

    fn add_variants(&mut self, token_id: u64, images: &[&[u8]]) {
        self.ask(client_message::Body::AddVariants(AddVariants {
            token_id,
            variants: images
                .iter()
                .map(|image| NewVariant {
                    image_id: map_id(image),
                    transform: SQUARES.to_vec(),
                })
                .collect(),
        }));
    }

    fn remove_variant(&mut self, token_id: u64, variant_id: u64) {
        self.ask(client_message::Body::RemoveVariant(RemoveVariant {
            token_id,
            variant_id,
        }));
    }

    fn delete_token(&mut self, token_id: u64) {
        self.ask(client_message::Body::DeleteToken(DeleteToken { token_id }));
    }

    fn delete_scene(&mut self, scene_id: u64) {
        self.ask(client_message::Body::DeleteScene(DeleteScene { scene_id }));
    }

    fn delete_map(&mut self, map: &[u8]) {
        self.ask(client_message::Body::DeleteMap(DeleteMap {
            map_id: map_id(map),
        }));
    }

    fn set_current_scene(&mut self, scene_id: u64) {
        let set = ClientMessage {
            body: Some(client_message::Body::SetCurrentScene(SetCurrentScene {
                scene_id,
            })),
        };
        self.0
            .send(Message::Binary(set.encode_to_vec().into()))
            .unwrap();
    }

    fn expect_new_map(&mut self, map: &[u8]) {
        assert_eq!(
            self.next(),
            map_added(map_asset(map, "", grid(IDENTITY, false)))
        );
    }

    fn expect_new_current(&mut self, scene: Scene) {
        let id = scene.id;
        assert_eq!(self.next(), scene_added(scene));
        assert_eq!(self.next(), scene_changed(id));
    }

    fn next_players(&mut self) -> Vec<String> {
        match self.next().body {
            Some(Body::Snapshot(snapshot)) => {
                snapshot.players.into_iter().map(|p| p.name).collect()
            }
            other => panic!("expected a snapshot, got {other:?}"),
        }
    }

    fn next_joined(&mut self) -> Player {
        match self.next().body {
            Some(Body::PlayerJoined(PlayerJoined {
                player: Some(player),
            })) => player,
            other => panic!("expected player_joined, got {other:?}"),
        }
    }

    fn next_left(&mut self) -> u64 {
        match self.next().body {
            Some(Body::PlayerLeft(PlayerLeft { id })) => id,
            other => panic!("expected player_left, got {other:?}"),
        }
    }

    fn leave(mut self) {
        self.0.close(None).unwrap();
        while self.0.read().is_ok() {}
    }
}

fn body(body: Body) -> ServerMessage {
    ServerMessage {
        seq: 0,
        body: Some(body),
    }
}

const IDENTITY: [f64; 9] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];

const SQUARES: [f64; 9] = [50.0, 0.0, 10.0, 0.0, 50.0, 20.0, 0.0, 0.0, 1.0];

fn grid_of(transform: &[f64], show: bool) -> Grid {
    Grid {
        transform: transform.to_vec(),
        show,
        distance: 5.0,
        unit: "ft".to_owned(),
    }
}

fn grid(transform: [f64; 9], show: bool) -> Grid {
    grid_of(&transform, show)
}

fn scene(id: u64, map: &[u8]) -> Scene {
    scene_with(id, map, grid(IDENTITY, false))
}

fn scene_with(id: u64, map: &[u8], grid: Grid) -> Scene {
    Scene {
        id,
        map: Some(MapRef { id: map_id(map) }),
        grid: Some(grid),
        name: String::new(),
        placed: Vec::new(),
        grid_override: false,
        collections: Vec::new(),
        fog_filled: false,
        fog_strokes: Vec::new(),
    }
}

fn grid_changed(map: &[u8], grid: Grid) -> ServerMessage {
    body(Body::GridChanged(GridChanged {
        map_id: map_id(map),
        grid: Some(grid),
        scene_id: None,
        grid_override: false,
    }))
}

fn snapshot(scenes: Vec<Scene>, current: u64) -> ServerMessage {
    let mut maps: Vec<MapAsset> = Vec::new();
    for scene in &scenes {
        let id = scene.map.as_ref().unwrap().id.clone();
        if !maps.iter().any(|m| m.id == id) {
            maps.push(MapAsset {
                id,
                name: String::new(),
                grid: scene.grid.clone(),
                collections: Vec::new(),
            });
        }
    }
    snapshot_with(scenes, current, maps)
}

fn snapshot_with(scenes: Vec<Scene>, current: u64, mut maps: Vec<MapAsset>) -> ServerMessage {
    maps.sort_by(|a, b| a.id.cmp(&b.id));
    body(Body::Snapshot(Snapshot {
        players: Vec::new(),
        scenes,
        current_scene: current,
        tokens: Vec::new(),
        maps,
    }))
}

fn map_asset(map: &[u8], name: &str, grid: Grid) -> MapAsset {
    MapAsset {
        id: map_id(map),
        name: name.to_owned(),
        grid: Some(grid),
        collections: Vec::new(),
    }
}

fn map_added(map: MapAsset) -> ServerMessage {
    body(Body::MapAdded(MapAdded { map: Some(map) }))
}

fn variant(id: u64, image: &[u8], transform: &[f64]) -> Variant {
    Variant {
        id,
        image_id: map_id(image),
        transform: transform.to_vec(),
    }
}

fn token(id: u64, image: &[u8], name: &str) -> Token {
    Token {
        id,
        name: name.to_owned(),
        width: 1.0,
        height: 1.0,
        variants: vec![variant(id, image, &SQUARES)],
        collections: Vec::new(),
    }
}

fn one_square() -> CreateToken {
    CreateToken {
        width: 1.0,
        height: 1.0,
        transform: SQUARES.to_vec(),
        ..CreateToken::default()
    }
}

fn token_added(token: Token) -> ServerMessage {
    body(Body::TokenAdded(TokenAdded { token: Some(token) }))
}

fn scene_added(scene: Scene) -> ServerMessage {
    body(Body::SceneAdded(SceneAdded { scene: Some(scene) }))
}

fn scene_changed(scene_id: u64) -> ServerMessage {
    body(Body::SceneChanged(SceneChanged { scene_id }))
}

#[test]
fn new_connection_gets_hello_then_an_empty_snapshot() {
    let server = Server::start();
    assert_eq!(server.connect().next(), snapshot(Vec::new(), 0));
}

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
fn new_tokens_are_added_for_everyone() {
    let server = Server::start();
    server.upload_token(PNG);
    let mut sender = server.connect();
    let mut observer = server.connect();
    sender.next();
    observer.next();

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
    let mut client = server.connect();
    client.next();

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
    let mut client = server.connect();
    client.next();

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
    let mut client = server.connect();
    client.next();

    client.create_token(JPEG, "Map");
    client.create_token(PNG, &"x".repeat(65));
    client.create_token(PNG, &"é".repeat(64));

    assert_eq!(client.next(), token_added(token(1, PNG, &"é".repeat(64))));
}

#[test]
fn tokens_keep_their_size_and_fit() {
    let server = Server::start();
    server.upload_token(PNG);
    let mut client = server.connect();
    client.next();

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
    let mut client = server.connect();
    client.next();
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

fn placed(id: u64, token_id: u64, x: f64, y: f64) -> PlacedToken {
    PlacedToken {
        id,
        token_id,
        x,
        y,
        variant_id: token_id,
        hidden: false,
    }
}

fn token_placed(scene_id: u64, placed: PlacedToken) -> ServerMessage {
    body(Body::TokenPlaced(TokenPlaced {
        scene_id,
        placed: Some(placed),
        request_id: 0,
    }))
}

fn room_with_a_token() -> Server {
    let server = Server::start();
    server.show(JPEG);
    server.show(PNG);
    server.upload_token(PNG);
    let mut client = server.connect();
    client.next();
    client.create_token(PNG, "Goblin");
    client.leave();
    server
}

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

fn token_moved(scene_id: u64, placed_id: u64, x: f64, y: f64) -> ServerMessage {
    tokens_moved(scene_id, vec![Move { placed_id, x, y }])
}

fn tokens_moved(scene_id: u64, moves: Vec<Move>) -> ServerMessage {
    body(Body::TokensMoved(TokensMoved { scene_id, moves }))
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

fn token_removed(scene_id: u64, placed_id: u64) -> ServerMessage {
    body(Body::TokenRemoved(TokenRemoved {
        scene_id,
        placed_id,
    }))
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

fn sized(token_id: u64, squares: f64) -> SizeToken {
    SizeToken {
        token_id,
        width: squares,
        height: squares,
        fits: vec![VariantFit {
            variant_id: 1,
            transform: IDENTITY.to_vec(),
        }],
    }
}

#[test]
fn resizing_a_token_tells_everyone_and_sticks() {
    let server = room_with_a_token();
    let mut sizer = server.connect();
    let mut observer = server.connect();
    sizer.next();
    observer.next();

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
    let Some(Body::Snapshot(snapshot)) = server.connect().next().body else {
        panic!("expected a snapshot");
    };
    assert_eq!(snapshot.tokens, [changed]);
}

#[test]
fn unusable_or_unchanged_sizes_and_unknown_tokens_are_ignored() {
    let server = room_with_a_token();
    let mut client = server.connect();
    client.next();

    client.size_token(sized(9, 2.0));
    client.size_token(sized(1, 0.0));
    client.size_token(sized(1, f64::NAN));
    client.size_token(SizeToken {
        fits: vec![VariantFit {
            variant_id: 1,
            transform: vec![0.0; 9],
        }],
        ..sized(1, 2.0)
    });
    client.size_token(SizeToken {
        fits: vec![VariantFit {
            variant_id: 1,
            transform: SQUARES.to_vec(),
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
    let mut renamer = server.connect();
    let mut observer = server.connect();
    renamer.next();
    observer.next();

    renamer.ask(client_message::Body::RenameToken(RenameToken {
        token_id: 1,
        name: "  Goblin Boss ".to_owned(),
    }));

    let changed = Token {
        variants: vec![variant(1, PNG, &SQUARES)],
        ..token(1, PNG, "Goblin Boss")
    };
    let message = body(Body::TokenChanged(TokenChanged {
        token: Some(changed.clone()),
    }));
    assert_eq!(renamer.next(), message);
    assert_eq!(observer.next(), message);
    let Some(Body::Snapshot(snapshot)) = server.connect().next().body else {
        panic!("expected a snapshot");
    };
    assert_eq!(snapshot.tokens, [changed]);
}

#[test]
fn deleting_a_token_removes_it_its_image_and_its_placements_everywhere() {
    let server = room_with_a_token();
    let mut client = server.connect();
    client.next();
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
    let Some(Body::Snapshot(snapshot)) = server.connect().next().body else {
        panic!("expected a snapshot");
    };
    assert_eq!(snapshot.tokens, []);
    assert!(snapshot.scenes.iter().all(|s| s.placed.is_empty()));
    assert_eq!(server.status_of(&token_path(PNG)), StatusCode::NOT_FOUND);
    assert!(!server.upload_token(PNG));
}

fn changed_variants(message: ServerMessage) -> Vec<Variant> {
    let Some(Body::TokenChanged(TokenChanged { token: Some(token) })) = message.body else {
        panic!("expected a changed token");
    };
    token.variants
}

#[test]
fn variants_added_to_a_token_tell_everyone_and_mark_their_images_as_used() {
    let server = room_with_a_token();
    server.upload_token(JPEG);
    server.upload_token(WEBP);
    let mut adder = server.connect();
    let mut observer = server.connect();
    adder.next();
    observer.next();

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
    let Some(Body::Snapshot(snapshot)) = server.connect().next().body else {
        panic!("expected a snapshot");
    };
    assert_eq!(snapshot.tokens[0].variants, expected);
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
fn removing_a_variant_drops_its_image_and_placements_but_never_the_last_one() {
    let server = room_with_a_token();
    server.upload_token(JPEG);
    let mut client = server.connect();
    client.next();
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
    let Some(Body::Snapshot(snapshot)) = server.connect().next().body else {
        panic!("expected a snapshot");
    };
    assert!(snapshot.scenes[1].placed.is_empty());
    assert_eq!(server.status_of(&token_path(PNG)), StatusCode::NOT_FOUND);
    assert_eq!(server.status_of(&token_path(JPEG)), StatusCode::OK);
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
                    map_asset(PNG, "Town", grid(IDENTITY, false)),
                    map_asset(JPEG, "", grid(IDENTITY, false)),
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

#[test]
fn setting_token_collections_normalizes_and_broadcasts_changed_tokens() {
    let server = room_with_a_token();
    server.upload_token(JPEG);
    let mut editor = server.connect();
    let mut observer = server.connect();
    editor.next();
    observer.next();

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

    editor.ask(client_message::Body::SetTokenCollections(
        SetTokenCollections {
            token_ids: vec![1, 2, 99],
            collections: vec!["  Beasts ".to_owned(), "Session 1".to_owned()],
        },
    ));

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

    let Some(Body::Snapshot(snapshot)) = server.connect().next().body else {
        panic!("expected a snapshot");
    };
    assert_eq!(snapshot.tokens, [expected_1, expected_2]);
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

    editor.ask(client_message::Body::SetSceneCollections(
        SetSceneCollections {
            scene_id: 1,
            collections: vec![
                "  Towns ".to_owned(),
                "towns".to_owned(),
                "Act 1".to_owned(),
            ],
        },
    ));
    let expected_scene = body(Body::SceneCollectionsChanged(SceneCollectionsChanged {
        scene_id: 1,
        collections: vec!["Act 1".to_owned(), "Towns".to_owned()],
    }));
    assert_eq!(editor.next(), expected_scene);
    assert_eq!(observer.next(), expected_scene);

    editor.ask(client_message::Body::SetMapCollections(SetMapCollections {
        map_id: map_id(PNG),
        collections: vec!["  Battlemaps ".to_owned(), "Forest".to_owned()],
    }));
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

    editor.ask(client_message::Body::SetTokensHidden(SetTokensHidden {
        scene_id: 2,
        placed_ids: vec![1],
        hidden: true,
    }));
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

    editor.ask(client_message::Body::SetTokensHidden(SetTokensHidden {
        scene_id: 2,
        placed_ids: vec![1],
        hidden: false,
    }));
    let expected_shown = body(Body::TokensHiddenChanged(TokensHiddenChanged {
        scene_id: 2,
        placed_ids: vec![1],
        hidden: false,
    }));
    assert_eq!(editor.next(), expected_shown);
    assert_eq!(observer.next(), expected_shown);
}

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

    editor.ask(client_message::Body::ResetFog(ResetFog {
        scene_id: 2,
        fog_filled: true,
        restore_strokes: Vec::new(),
    }));
    let expected_reset = body(Body::FogReset(FogReset {
        scene_id: 2,
        fog_filled: true,
        strokes: Vec::new(),
    }));
    assert_eq!(editor.next(), expected_reset);
    assert_eq!(observer.next(), expected_reset);
}
