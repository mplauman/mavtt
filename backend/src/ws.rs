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
    room::{NewToken, Room, message},
};

pub async fn upgrade(State(room): State<Arc<Room>>, upgrade: WebSocketUpgrade) -> Response {
    upgrade.on_upgrade(move |socket| serve(socket, room))
}

/// Schedules a player to leave after the grace period when their connection
/// ends, unless another connection with the same session replaces it first.
struct Connection {
    room: Arc<Room>,
    id: u64,
}

impl Drop for Connection {
    fn drop(&mut self) {
        if self.room.is_closed() || !self.room.disconnect(self.id) {
            return;
        }
        let room = self.room.clone();
        let id = self.id;
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(async move {
                tokio::select! {
                    () = tokio::time::sleep(room.leave_grace()) => room.expire_leave(id),
                    () = room.closed() => {}
                }
            });
        }
    }
}

/// Sends `Hello` and a snapshot, then every change, until the client goes
/// away or the room closes. Answers a `Join` with a fresh snapshot.
async fn serve(mut socket: WebSocket, room: Arc<Room>) {
    let connection = Connection {
        id: room.connection_id(),
        room,
    };
    let hello = message(Body::Hello(Hello {
        protocol_version: ProtocolVersion::Current as u32,
    }));
    let (snapshot, mut changes) = connection.room.subscribe();
    if send(&mut socket, &hello).await.is_err() || send(&mut socket, &snapshot).await.is_err() {
        return;
    }

    loop {
        tokio::select! {
            change = changes.recv() => {
                let message = match change {
                    Ok(change) if change.except == Some(connection.id) => continue,
                    Ok(change) => change.message,
                    // Too far behind to catch up change by change.
                    Err(RecvError::Lagged(_)) => {
                        let (snapshot, fresh) = connection.room.subscribe();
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
                            connection
                                .room
                                .join(connection.id, &join.name, &join.session_id)
                        }
                        Ok(Some(client_message::Body::Ripple(ripple))) => {
                            connection.room.ripple(connection.id, ripple.x, ripple.y);
                            None
                        }
                        Ok(Some(client_message::Body::SetGrid(set))) => {
                            connection
                                .room
                                .set_grid(&set.map_id, &set.grid.unwrap_or_default());
                            None
                        }
                        Ok(Some(client_message::Body::CreateScene(create))) => {
                            connection.room.create_scene(
                                &create.map_id,
                                create.grid.as_ref(),
                                create.current,
                                &create.name,
                            );
                            None
                        }
                        Ok(Some(client_message::Body::CreateToken(create))) => {
                            connection.room.create_token(&NewToken {
                                image_id: &create.image_id,
                                name: &create.name,
                                width: create.width,
                                height: create.height,
                                transform: &create.transform,
                            });
                            None
                        }
                        Ok(Some(client_message::Body::PlaceToken(place))) => {
                            connection.room.place_token(&place);
                            None
                        }
                        Ok(Some(client_message::Body::RemoveToken(remove))) => {
                            connection.room.remove_token(remove.scene_id, remove.placed_id);
                            None
                        }
                        Ok(Some(client_message::Body::MoveToken(request))) => {
                            connection.room.move_token(
                                request.scene_id,
                                request.placed_id,
                                request.x,
                                request.y,
                            );
                            None
                        }
                        Ok(Some(client_message::Body::SetCurrentScene(set))) => {
                            connection.room.set_current_scene(set.scene_id);
                            None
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
            () = connection.room.closed() => {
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
