//! The room WebSocket: protobuf `ServerMessage`s out and `ClientMessage`s
//! in, one per binary frame.
//! See docs/decisions/2026-12-12-websocket-protocol.md.

use std::sync::Arc;

use axum::{
    extract::{
        State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    response::Response,
};
use prost::Message as _;
use tokio::sync::broadcast::error::RecvError;

use crate::{
    proto::{
        ClientMessage, Hello, ProtocolVersion, ServerMessage, client_message, server_message::Body,
    },
    room::{Room, message},
};

pub async fn upgrade(State(room): State<Arc<Room>>, upgrade: WebSocketUpgrade) -> Response {
    upgrade.on_upgrade(move |socket| serve(socket, room))
}

/// Takes a connection off the room's player list when it ends, however it
/// ends.
struct Connection<'a> {
    room: &'a Room,
    id: u64,
}

impl Drop for Connection<'_> {
    fn drop(&mut self) {
        self.room.leave(self.id);
    }
}

/// Sends `Hello` and a snapshot, then every change, until the client goes
/// away or the room closes. Answers a `Join` with a fresh snapshot.
async fn serve(mut socket: WebSocket, room: Arc<Room>) {
    let connection = Connection {
        room: &room,
        id: room.connection_id(),
    };
    let hello = message(Body::Hello(Hello {
        protocol_version: ProtocolVersion::Current as u32,
    }));
    let (snapshot, mut changes) = room.subscribe();
    if send(&mut socket, &hello).await.is_err() || send(&mut socket, &snapshot).await.is_err() {
        return;
    }

    loop {
        tokio::select! {
            change = changes.recv() => {
                let message = match change {
                    Ok(change) => change,
                    // Too far behind to catch up change by change.
                    Err(RecvError::Lagged(_)) => {
                        let (snapshot, fresh) = room.subscribe();
                        changes = fresh;
                        snapshot
                    }
                    Err(RecvError::Closed) => return,
                };
                if send(&mut socket, &message).await.is_err() {
                    return;
                }
            }
            incoming = socket.recv() => match incoming {
                Some(Ok(Message::Close(_)) | Err(_)) | None => return,
                Some(Ok(Message::Binary(bytes))) => {
                    let reply = match ClientMessage::decode(bytes).map(|m| m.body) {
                        Ok(Some(client_message::Body::Join(join))) => {
                            connection.room.join(connection.id, &join.name)
                        }
                        // Garbage, or a message from a newer client: ignore it.
                        Ok(None) | Err(_) => None,
                    };
                    if let Some(reply) = reply
                        && send(&mut socket, &reply).await.is_err()
                    {
                        return;
                    }
                }
                Some(Ok(_)) => {}
            },
            () = room.closed() => {
                let _ = socket.send(Message::Close(None)).await;
                return;
            }
        }
    }
}

async fn send(socket: &mut WebSocket, message: &ServerMessage) -> Result<(), axum::Error> {
    socket
        .send(Message::Binary(message.encode_to_vec().into()))
        .await
}
