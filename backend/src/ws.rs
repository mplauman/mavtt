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
                                collections: &create.collections,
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
                        Ok(Some(client_message::Body::MoveTokens(request))) => {
                            connection.room.move_tokens(request.scene_id, &request.moves);
                            None
                        }
                        Ok(Some(client_message::Body::SizeToken(size))) => {
                            connection.room.size_token(&size);
                            None
                        }
                        Ok(Some(client_message::Body::SetTokenCollections(set))) => {
                            connection
                                .room
                                .set_token_collections(&set.token_ids, &set.collections);
                            None
                        }
                        Ok(Some(client_message::Body::AddVariants(add))) => {
                            connection.room.add_variants(add.token_id, &add.variants);
                            None
                        }
                        Ok(Some(client_message::Body::RemoveVariant(remove))) => {
                            connection
                                .room
                                .remove_variant(remove.token_id, remove.variant_id);
                            None
                        }
                        Ok(Some(client_message::Body::DeleteToken(delete))) => {
                            connection.room.delete_token(delete.token_id);
                            None
                        }
                        Ok(Some(client_message::Body::DeleteScene(delete))) => {
                            connection.room.delete_scene(delete.scene_id);
                            None
                        }
                        Ok(Some(client_message::Body::DeleteMap(delete))) => {
                            connection.room.delete_map(&delete.map_id);
                            None
                        }
                        Ok(Some(client_message::Body::SetCurrentScene(set))) => {
                            connection.room.set_current_scene(set.scene_id);
                            None
                        }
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
