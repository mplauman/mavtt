use std::{net::TcpStream, time::Duration};

use axum::{Router, http::StatusCode};
use mavtt::proto::{
    AddFogStroke, AddVariants, BorderAsset, BorderUploaded, ClientMessage, CreateBorder,
    CreateScene, CreateToken, DeleteBorder, DeleteMap, DeleteScene, DeleteToken, Grid, GridChanged,
    Hello, Join, Keepalive, MapAdded, MapAsset, MapRef, MapUploaded, Move, MoveTokens, NewVariant,
    PlaceToken, PlacedToken, Player, PlayerJoined, PlayerLeft, ProtocolVersion, Pull, RemoveToken,
    RemoveVariant, RenameToken, ResetFog, Ripple, Scene, SceneAdded, SceneChanged, ServerMessage,
    SetCurrentScene, SetGrid, SetMapCollections, SetSceneCollections, SetTokenCollections,
    SetTokensHidden, SizeToken, Snapshot, Token, TokenAdded, TokenChanged, TokenPlaced,
    TokenRemoved, TokenUploaded, TokensMoved, UpdateBorder, Variant, VariantFit, client_message,
    server_message::Body,
};
use prost::Message as _;
use tokio::{net::TcpListener, runtime::Runtime};
use tokio_tungstenite::tungstenite::{self, Message, WebSocket, stream::MaybeTlsStream};

use crate::common::{STATIC_DIR, TempDir, get, map_id, put_border, put_named_map, put_token, send};

pub(super) struct Server {
    runtime: Runtime,
    router: Router,
    pub(super) shutdown: mavtt::Shutdown,
    url: String,
    data: TempDir,
}

impl Server {
    pub(super) fn start() -> Self {
        Self::start_in(TempDir::new(), None, None)
    }

    pub(super) fn with_leave_grace(grace: Duration) -> Self {
        Self::start_in(TempDir::new(), Some(grace), None)
    }

    pub(super) fn with_ws_config(leave_grace: Duration, ws: mavtt::WsConfig) -> Self {
        Self::start_in(TempDir::new(), Some(leave_grace), Some(ws))
    }

    pub(super) fn restart(self) -> Self {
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
        Self::start_in(data, None, None)
    }

    fn start_in(data: TempDir, leave_grace: Option<Duration>, ws: Option<mavtt::WsConfig>) -> Self {
        let (router, shutdown) = mavtt::app_with_config(
            STATIC_DIR,
            data.path(),
            leave_grace.unwrap_or(mavtt::DEFAULT_LEAVE_GRACE),
            ws.unwrap_or_default(),
        )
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

    pub(super) fn connect(&self) -> Client {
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

    pub(super) fn connect_ready(&self) -> Client {
        let mut client = self.connect();
        client.next();
        client
    }

    pub(super) fn connect_pair(&self) -> (Client, Client) {
        (self.connect_ready(), self.connect_ready())
    }

    pub(super) fn snapshot(&self) -> Snapshot {
        self.connect().next_snapshot()
    }

    pub(super) fn upload(&self, bytes: &[u8]) -> bool {
        self.upload_named(bytes, "")
    }

    pub(super) fn upload_named(&self, bytes: &[u8], name: &str) -> bool {
        let reply = self
            .runtime
            .block_on(send(&self.router, put_named_map(bytes.to_vec(), name)));
        assert_eq!(reply.status, StatusCode::OK);
        MapUploaded::decode(&reply.body[..]).unwrap().has_scene
    }

    pub(super) fn upload_token(&self, bytes: &[u8]) -> bool {
        let reply = self
            .runtime
            .block_on(send(&self.router, put_token(bytes.to_vec())));
        assert_eq!(reply.status, StatusCode::OK);
        TokenUploaded::decode(&reply.body[..]).unwrap().has_token
    }

    pub(super) fn upload_border(&self, bytes: &[u8]) -> bool {
        let reply = self
            .runtime
            .block_on(send(&self.router, put_border(bytes.to_vec())));
        assert_eq!(reply.status, StatusCode::OK);
        BorderUploaded::decode(&reply.body[..]).unwrap().has_border
    }

    pub(super) fn drop_map(&self, bytes: &[u8], transform: &[f64], show: bool, current: bool) {
        self.upload(bytes);
        let mut client = self.connect_ready();
        client.create_scene(bytes, Some(grid_of(transform, show)), current, "");
        client.leave();
    }

    pub(super) fn status_of(&self, path: &str) -> StatusCode {
        self.runtime.block_on(send(&self.router, get(path))).status
    }

    pub(super) fn metrics(&self) -> String {
        let reply = self.runtime.block_on(send(&self.router, get("/metrics")));
        assert_eq!(reply.status, StatusCode::OK);
        String::from_utf8(reply.body).unwrap()
    }

    pub(super) fn show(&self, bytes: &[u8]) {
        self.drop_map(bytes, &IDENTITY, false, true);
    }
}

pub(super) struct Client(pub(super) WebSocket<MaybeTlsStream<TcpStream>>);

impl Client {
    pub(super) fn next(&mut self) -> ServerMessage {
        ServerMessage {
            seq: 0,
            ..self.next_sequenced()
        }
    }

    pub(super) fn next_sequenced(&mut self) -> ServerMessage {
        match self.0.read().unwrap() {
            Message::Binary(bytes) => ServerMessage::decode(bytes).unwrap(),
            other => panic!("expected a binary frame, got {other:?}"),
        }
    }

    pub(super) fn join(&mut self, name: &str) {
        self.join_session(name, &[]);
    }

    pub(super) fn keepalive(&mut self) {
        self.ask(client_message::Body::Keepalive(Keepalive {}));
    }

    pub(super) fn join_session(&mut self, name: &str, session_id: &[u8]) {
        self.ask(client_message::Body::Join(Join {
            name: name.to_owned(),
            session_id: session_id.to_vec(),
        }));
    }

    pub(super) fn ripple(&mut self, x: f64, y: f64) {
        self.ask(client_message::Body::Ripple(Ripple { x, y }));
    }

    pub(super) fn pull(&mut self, x: f64, y: f64, scale: f64, target_player_id: Option<u64>) {
        self.ask(client_message::Body::Pull(Pull {
            x,
            y,
            scale,
            target_player_id,
        }));
    }

    pub(super) fn set_grid(&mut self, map: &[u8], transform: &[f64], show: bool) {
        self.set_whole_grid(map, grid_of(transform, show));
    }

    pub(super) fn set_whole_grid(&mut self, map: &[u8], grid: Grid) {
        self.ask(client_message::Body::SetGrid(SetGrid {
            map_id: map_id(map),
            grid: Some(grid),
            scene_id: None,
        }));
    }

    pub(super) fn set_scene_grid(&mut self, scene_id: u64, grid: Option<Grid>) {
        self.ask(client_message::Body::SetGrid(SetGrid {
            map_id: Vec::new(),
            grid,
            scene_id: Some(scene_id),
        }));
    }

    pub(super) fn create_scene(
        &mut self,
        map: &[u8],
        grid: Option<Grid>,
        current: bool,
        name: &str,
    ) {
        self.ask(client_message::Body::CreateScene(CreateScene {
            map_id: map_id(map),
            grid,
            current,
            name: name.to_owned(),
        }));
    }

    pub(super) fn create_token(&mut self, image: &[u8], name: &str) {
        self.create_sized_token(CreateToken {
            image_id: map_id(image),
            name: name.to_owned(),
            ..one_square()
        });
    }

    pub(super) fn create_sized_token(&mut self, token: CreateToken) {
        self.ask(client_message::Body::CreateToken(token));
    }

    pub(super) fn place_token(&mut self, scene_id: u64, token_id: u64, x: f64, y: f64) {
        self.place(PlaceToken {
            scene_id,
            token_id,
            x,
            y,
            variant_id: token_id,
            ..PlaceToken::default()
        });
    }

    pub(super) fn place(&mut self, place: PlaceToken) {
        self.ask(client_message::Body::PlaceToken(place));
    }

    pub(super) fn remove_token(&mut self, scene_id: u64, placed_id: u64) {
        self.ask(client_message::Body::RemoveToken(RemoveToken {
            scene_id,
            placed_id,
        }));
    }

    pub(super) fn move_token(&mut self, scene_id: u64, placed_id: u64, x: f64, y: f64) {
        self.move_tokens(scene_id, vec![Move { placed_id, x, y }]);
    }

    pub(super) fn move_tokens(&mut self, scene_id: u64, moves: Vec<Move>) {
        self.ask(client_message::Body::MoveTokens(MoveTokens {
            scene_id,
            moves,
        }));
    }

    pub(super) fn ask(&mut self, body: client_message::Body) {
        let request = ClientMessage { body: Some(body) };
        self.0
            .send(Message::Binary(request.encode_to_vec().into()))
            .unwrap();
    }

    pub(super) fn size_token(&mut self, size: SizeToken) {
        self.ask(client_message::Body::SizeToken(size));
    }

    pub(super) fn add_variants(&mut self, token_id: u64, images: &[&[u8]]) {
        self.ask(client_message::Body::AddVariants(AddVariants {
            token_id,
            variants: images
                .iter()
                .map(|image| NewVariant {
                    image_id: map_id(image),
                    transform: SQUARES.to_vec(),
                    ..NewVariant::default()
                })
                .collect(),
        }));
    }

    pub(super) fn remove_variant(&mut self, token_id: u64, variant_id: u64) {
        self.ask(client_message::Body::RemoveVariant(RemoveVariant {
            token_id,
            variant_id,
        }));
    }

    pub(super) fn delete_token(&mut self, token_id: u64) {
        self.ask(client_message::Body::DeleteToken(DeleteToken { token_id }));
    }

    pub(super) fn delete_scene(&mut self, scene_id: u64) {
        self.ask(client_message::Body::DeleteScene(DeleteScene { scene_id }));
    }

    pub(super) fn delete_map(&mut self, map: &[u8]) {
        self.ask(client_message::Body::DeleteMap(DeleteMap {
            map_id: map_id(map),
        }));
    }

    pub(super) fn set_current_scene(&mut self, scene_id: u64) {
        self.ask(client_message::Body::SetCurrentScene(SetCurrentScene {
            scene_id,
        }));
    }

    pub(super) fn set_token_collections(&mut self, token_ids: Vec<u64>, collections: Vec<String>) {
        self.ask(client_message::Body::SetTokenCollections(
            SetTokenCollections {
                token_ids,
                collections,
            },
        ));
    }

    pub(super) fn set_scene_collections(&mut self, scene_id: u64, collections: Vec<String>) {
        self.ask(client_message::Body::SetSceneCollections(
            SetSceneCollections {
                scene_id,
                collections,
            },
        ));
    }

    pub(super) fn set_map_collections(&mut self, map: &[u8], collections: Vec<String>) {
        self.ask(client_message::Body::SetMapCollections(SetMapCollections {
            map_id: map_id(map),
            collections,
        }));
    }

    pub(super) fn rename_token(&mut self, token_id: u64, name: &str) {
        self.ask(client_message::Body::RenameToken(RenameToken {
            token_id,
            name: name.to_owned(),
        }));
    }

    pub(super) fn set_tokens_hidden(&mut self, scene_id: u64, placed_ids: Vec<u64>, hidden: bool) {
        self.ask(client_message::Body::SetTokensHidden(SetTokensHidden {
            scene_id,
            placed_ids,
            hidden,
        }));
    }

    pub(super) fn add_fog_stroke(&mut self, stroke: AddFogStroke) {
        self.ask(client_message::Body::AddFogStroke(stroke));
    }

    pub(super) fn reset_fog(&mut self, scene_id: u64, fog_filled: bool) {
        self.ask(client_message::Body::ResetFog(ResetFog {
            scene_id,
            fog_filled,
            restore_strokes: Vec::new(),
        }));
    }

    pub(super) fn create_border(&mut self, create: CreateBorder) {
        self.ask(client_message::Body::CreateBorder(create));
    }

    pub(super) fn update_border(&mut self, update: UpdateBorder) {
        self.ask(client_message::Body::UpdateBorder(update));
    }

    pub(super) fn delete_border(&mut self, border_id: u64) {
        self.ask(client_message::Body::DeleteBorder(DeleteBorder {
            border_id,
        }));
    }

    pub(super) fn expect_new_map(&mut self, map: &[u8]) {
        assert_eq!(
            self.next(),
            map_added(map_asset(map, "", grid(IDENTITY, false)))
        );
    }

    pub(super) fn expect_new_current(&mut self, scene: Scene) {
        let id = scene.id;
        assert_eq!(self.next(), scene_added(scene));
        assert_eq!(self.next(), scene_changed(id));
    }

    pub(super) fn next_snapshot(&mut self) -> Snapshot {
        match self.next().body {
            Some(Body::Snapshot(snapshot)) => snapshot,
            other => panic!("expected a snapshot, got {other:?}"),
        }
    }

    pub(super) fn next_players(&mut self) -> Vec<String> {
        self.next_snapshot()
            .players
            .into_iter()
            .map(|p| p.name)
            .collect()
    }

    pub(super) fn next_joined(&mut self) -> Player {
        match self.next().body {
            Some(Body::PlayerJoined(PlayerJoined {
                player: Some(player),
            })) => player,
            other => panic!("expected player_joined, got {other:?}"),
        }
    }

    pub(super) fn next_left(&mut self) -> u64 {
        match self.next().body {
            Some(Body::PlayerLeft(PlayerLeft { id })) => id,
            other => panic!("expected player_left, got {other:?}"),
        }
    }

    pub(super) fn leave(mut self) {
        self.0.close(None).unwrap();
        while self.0.read().is_ok() {}
    }
}

pub(super) fn body(body: Body) -> ServerMessage {
    ServerMessage {
        seq: 0,
        body: Some(body),
    }
}

pub(super) const IDENTITY: [f64; 9] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];

pub(super) const SQUARES: [f64; 9] = [50.0, 0.0, 10.0, 0.0, 50.0, 20.0, 0.0, 0.0, 1.0];

pub(super) fn grid_of(transform: &[f64], show: bool) -> Grid {
    Grid {
        transform: transform.to_vec(),
        show,
        distance: 5.0,
        unit: "ft".to_owned(),
    }
}

pub(super) fn grid(transform: [f64; 9], show: bool) -> Grid {
    grid_of(&transform, show)
}

pub(super) fn scene(id: u64, map: &[u8]) -> Scene {
    scene_with(id, map, grid(IDENTITY, false))
}

pub(super) fn scene_with(id: u64, map: &[u8], grid: Grid) -> Scene {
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

pub(super) fn grid_changed(map: &[u8], grid: Grid) -> ServerMessage {
    body(Body::GridChanged(GridChanged {
        map_id: map_id(map),
        grid: Some(grid),
        scene_id: None,
        grid_override: false,
    }))
}

pub(super) fn snapshot(scenes: Vec<Scene>, current: u64) -> ServerMessage {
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

pub(super) fn snapshot_with(
    scenes: Vec<Scene>,
    current: u64,
    mut maps: Vec<MapAsset>,
) -> ServerMessage {
    maps.sort_by(|a, b| a.id.cmp(&b.id));
    body(Body::Snapshot(Snapshot {
        players: Vec::new(),
        scenes,
        current_scene: current,
        tokens: Vec::new(),
        maps,
        borders: Vec::new(),
    }))
}

pub(super) fn map_asset(map: &[u8], name: &str, grid: Grid) -> MapAsset {
    MapAsset {
        id: map_id(map),
        name: name.to_owned(),
        grid: Some(grid),
        collections: Vec::new(),
    }
}

pub(super) fn map_added(map: MapAsset) -> ServerMessage {
    body(Body::MapAdded(MapAdded { map: Some(map) }))
}

pub(super) fn variant(id: u64, image: &[u8], transform: &[f64]) -> Variant {
    Variant {
        id,
        image_id: map_id(image),
        transform: transform.to_vec(),
        ..Variant::default()
    }
}

pub(super) fn token(id: u64, image: &[u8], name: &str) -> Token {
    Token {
        id,
        name: name.to_owned(),
        width: 1.0,
        height: 1.0,
        variants: vec![variant(id, image, &SQUARES)],
        collections: Vec::new(),
    }
}

pub(super) fn one_square() -> CreateToken {
    CreateToken {
        width: 1.0,
        height: 1.0,
        transform: SQUARES.to_vec(),
        ..CreateToken::default()
    }
}

pub(super) fn token_added(token: Token) -> ServerMessage {
    body(Body::TokenAdded(TokenAdded { token: Some(token) }))
}

pub(super) fn scene_added(scene: Scene) -> ServerMessage {
    body(Body::SceneAdded(SceneAdded { scene: Some(scene) }))
}

pub(super) fn scene_changed(scene_id: u64) -> ServerMessage {
    body(Body::SceneChanged(SceneChanged { scene_id }))
}

pub(super) fn placed(id: u64, token_id: u64, x: f64, y: f64) -> PlacedToken {
    PlacedToken {
        id,
        token_id,
        x,
        y,
        variant_id: token_id,
        hidden: false,
    }
}

pub(super) fn token_placed(scene_id: u64, placed: PlacedToken) -> ServerMessage {
    body(Body::TokenPlaced(TokenPlaced {
        scene_id,
        placed: Some(placed),
        request_id: 0,
    }))
}

pub(super) fn room_with_a_token() -> Server {
    let server = Server::start();
    server.show(crate::common::JPEG);
    server.show(crate::common::PNG);
    server.upload_token(crate::common::PNG);
    let mut client = server.connect_ready();
    client.create_token(crate::common::PNG, "Goblin");
    client.leave();
    server
}

pub(super) fn token_moved(scene_id: u64, placed_id: u64, x: f64, y: f64) -> ServerMessage {
    tokens_moved(scene_id, vec![Move { placed_id, x, y }])
}

pub(super) fn tokens_moved(scene_id: u64, moves: Vec<Move>) -> ServerMessage {
    body(Body::TokensMoved(TokensMoved { scene_id, moves }))
}

pub(super) fn token_removed(scene_id: u64, placed_id: u64) -> ServerMessage {
    body(Body::TokenRemoved(TokenRemoved {
        scene_id,
        placed_id,
    }))
}

pub(super) fn sized(token_id: u64, squares: f64) -> SizeToken {
    SizeToken {
        token_id,
        width: squares,
        height: squares,
        fits: vec![VariantFit {
            variant_id: 1,
            transform: IDENTITY.to_vec(),
            ..VariantFit::default()
        }],
    }
}

pub(super) fn changed_variants(message: ServerMessage) -> Vec<Variant> {
    let Some(Body::TokenChanged(TokenChanged { token: Some(token) })) = message.body else {
        panic!("expected a changed token");
    };
    token.variants
}

pub(super) fn border_asset(
    id: u64,
    name: &str,
    image: &[u8],
    mask: &[u8],
    source: &[u8],
    mask_mode: &str,
) -> BorderAsset {
    BorderAsset {
        id,
        name: name.to_owned(),
        image_id: map_id(image),
        mask_image_id: map_id(mask),
        transform: IDENTITY.to_vec(),
        source_image_id: map_id(source),
        source_transform: IDENTITY.to_vec(),
        mask_mode: mask_mode.to_owned(),
    }
}
