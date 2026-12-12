//! The room WebSocket, tested over a real socket with a blocking client.

use std::{net::TcpStream, time::Duration};

use axum::{Router, http::StatusCode};
use mavtt::proto::{
    Hello, MapRef, ProtocolVersion, Scene, SceneChanged, ServerMessage, Snapshot,
    server_message::Body,
};
use prost::Message as _;
use tokio::{net::TcpListener, runtime::Runtime};
use tokio_tungstenite::tungstenite::{self, Message, WebSocket, stream::MaybeTlsStream};

use crate::common::{JPEG, PNG, app, map_id, put_map, send};

struct Server {
    runtime: Runtime,
    router: Router,
    shutdown: mavtt::Shutdown,
    url: String,
}

impl Server {
    fn start() -> Self {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .unwrap();
        let (router, shutdown) = app();
        let listener = runtime.block_on(TcpListener::bind("127.0.0.1:0")).unwrap();
        let url = format!("ws://{}/api/ws", listener.local_addr().unwrap());
        let served = router.clone();
        runtime.spawn(async move { axum::serve(listener, served).await });
        Self {
            runtime,
            router,
            shutdown,
            url,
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

    fn upload(&self, bytes: &[u8]) {
        let reply = self
            .runtime
            .block_on(send(&self.router, put_map(bytes.to_vec())));
        assert_eq!(reply.status, StatusCode::NO_CONTENT);
    }
}

struct Client(WebSocket<MaybeTlsStream<TcpStream>>);

impl Client {
    fn next(&mut self) -> ServerMessage {
        match self.0.read().unwrap() {
            Message::Binary(bytes) => ServerMessage::decode(bytes).unwrap(),
            other => panic!("expected a binary frame, got {other:?}"),
        }
    }
}

fn body(body: Body) -> ServerMessage {
    ServerMessage { body: Some(body) }
}

fn scene(map: &[u8]) -> Scene {
    Scene {
        map: Some(MapRef { id: map_id(map) }),
    }
}

fn snapshot(map: Option<&[u8]>) -> ServerMessage {
    body(Body::Snapshot(Snapshot {
        scene: map.map(scene),
    }))
}

fn scene_changed(map: &[u8]) -> ServerMessage {
    body(Body::SceneChanged(SceneChanged {
        scene: Some(scene(map)),
    }))
}

#[test]
fn new_connection_gets_hello_then_an_empty_snapshot() {
    let server = Server::start();
    // `connect` checks the hello.
    assert_eq!(server.connect().next(), snapshot(None));
}

#[test]
fn snapshot_includes_the_current_map() {
    let server = Server::start();
    server.upload(PNG);
    assert_eq!(server.connect().next(), snapshot(Some(PNG)));
}

#[test]
fn new_map_starts_a_scene_for_every_connection() {
    let server = Server::start();
    let mut first = server.connect();
    let mut second = server.connect();
    first.next();
    second.next();

    server.upload(PNG);

    assert_eq!(first.next(), scene_changed(PNG));
    assert_eq!(second.next(), scene_changed(PNG));
}

#[test]
fn uploading_the_current_map_again_starts_no_new_scene() {
    let server = Server::start();
    let mut client = server.connect();
    client.next();

    server.upload(PNG);
    server.upload(PNG);
    server.upload(JPEG);

    assert_eq!(client.next(), scene_changed(PNG));
    assert_eq!(client.next(), scene_changed(JPEG));
}

#[test]
fn shutdown_closes_connections() {
    let server = Server::start();
    let mut client = server.connect();
    client.next();

    server.shutdown.close_connections();

    assert!(matches!(client.0.read(), Ok(Message::Close(_))));
}
