use std::sync::Arc;

use axum::{
    extract::{
        State,
        ws::{CloseFrame, Message, Utf8Bytes, WebSocket, WebSocketUpgrade},
    },
    response::Response,
};
use prost::Message as _;
use tokio::{sync::broadcast::error::RecvError, time::Instant};

use crate::{
    WsConfig,
    metrics::Metrics,
    proto::{
        ClientMessage, Hello, ProtocolVersion, ServerMessage, client_message, server_message::Body,
    },
    room::{NewToken, Room, message},
};

const WS_IDLE_CLOSE_CODE: u16 = 4000;

pub async fn upgrade(
    State(room): State<Arc<Room>>,
    State(metrics): State<Metrics>,
    State(ws): State<WsConfig>,
    upgrade: WebSocketUpgrade,
) -> Response {
    upgrade.on_upgrade(move |socket| serve(socket, room, metrics, ws))
}

struct Connection {
    room: Arc<Room>,
    metrics: Metrics,
    id: u64,
}

impl Drop for Connection {
    fn drop(&mut self) {
        self.metrics.ws_disconnected();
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

async fn serve(mut socket: WebSocket, room: Arc<Room>, metrics: Metrics, ws: WsConfig) {
    metrics.ws_connected();
    let connection = Connection {
        id: room.connection_id(),
        room,
        metrics,
    };
    let hello = message(Body::Hello(Hello {
        protocol_version: ProtocolVersion::Current as u32,
    }));
    let (snapshot, mut changes) = connection.room.subscribe();
    if send(&mut socket, &connection.metrics, &hello)
        .await
        .is_err()
        || send(&mut socket, &connection.metrics, &snapshot)
            .await
            .is_err()
    {
        return;
    }

    let idle_timer = tokio::time::sleep(ws.idle_timeout);
    tokio::pin!(idle_timer);
    let chaos_timer = tokio::time::sleep(ws.chaos_drop_interval);
    tokio::pin!(chaos_timer);

    loop {
        tokio::select! {
            change = changes.recv() => {
                let message = match change {
                    Ok(change) if !change.target.includes(connection.id) => continue,
                    Ok(change) => change.message,
                    Err(RecvError::Lagged(_)) => {
                        connection.metrics.record_ws_lagged();
                        let (snapshot, fresh) = connection.room.subscribe();
                        changes = fresh;
                        snapshot
                    }
                    Err(RecvError::Closed) => return,
                };
                if send(&mut socket, &connection.metrics, &message).await.is_err() {
                    return;
                }
            }
            incoming = socket.recv() => match incoming {
                Some(Ok(Message::Close(_)) | Err(_)) | None => return,
                Some(Ok(Message::Binary(bytes))) => {
                    let body = ClientMessage::decode(bytes).ok().and_then(|m| m.body);
                    connection.metrics.record_ws_in(client_message_type(body.as_ref()));
                    if body.is_some() {
                        idle_timer.as_mut().reset(Instant::now() + ws.idle_timeout);
                    }
                    let reply = match body {
                        Some(client_message::Body::Join(join)) => {
                            connection
                                .room
                                .join(connection.id, &join.name, &join.session_id)
                        }
                        Some(client_message::Body::Ripple(ripple)) => {
                            connection.room.ripple(connection.id, ripple.x, ripple.y);
                            None
                        }
                        Some(client_message::Body::Pull(pull)) => {
                            connection.room.pull(connection.id, &pull);
                            None
                        }
                        Some(client_message::Body::SetGrid(set)) => {
                            if let Some(scene_id) = set.scene_id {
                                connection
                                    .room
                                    .set_scene_grid(scene_id, set.grid.as_ref());
                            } else {
                                connection
                                    .room
                                    .set_grid(&set.map_id, &set.grid.unwrap_or_default());
                            }
                            None
                        }
                        Some(client_message::Body::CreateScene(create)) => {
                            connection.room.create_scene(
                                &create.map_id,
                                create.grid.as_ref(),
                                create.current,
                                &create.name,
                            );
                            None
                        }
                        Some(client_message::Body::CreateToken(create)) => {
                            connection.room.create_token(&NewToken {
                                image_id: &create.image_id,
                                name: &create.name,
                                estimated_name: &create.estimated_name,
                                width: create.width,
                                height: create.height,
                                transform: &create.transform,
                                collections: &create.collections,
                                source_image_id: &create.source_image_id,
                                source_transform: &create.source_transform,
                                border_id: create.border_id,
                                framing_edited: create.framing_edited,
                            });
                            None
                        }
                        Some(client_message::Body::PlaceToken(place)) => {
                            connection.room.place_token(&place);
                            None
                        }
                        Some(client_message::Body::RemoveToken(remove)) => {
                            connection.room.remove_token(remove.scene_id, remove.placed_id);
                            None
                        }
                        Some(client_message::Body::MoveTokens(request)) => {
                            connection.room.move_tokens(request.scene_id, &request.moves);
                            None
                        }
                        Some(client_message::Body::SetTokensHidden(set)) => {
                            connection.room.set_tokens_hidden(
                                set.scene_id,
                                &set.placed_ids,
                                set.hidden,
                            );
                            None
                        }
                        Some(client_message::Body::AddFogStroke(add)) => {
                            connection.room.add_fog_stroke(&add);
                            None
                        }
                        Some(client_message::Body::RemoveFogStroke(remove)) => {
                            connection
                                .room
                                .remove_fog_stroke(remove.scene_id, remove.stroke_id);
                            None
                        }
                        Some(client_message::Body::ResetFog(reset)) => {
                            connection.room.reset_fog(&reset);
                            None
                        }
                        Some(client_message::Body::SizeToken(size)) => {
                            connection.room.size_token(&size);
                            None
                        }
                        Some(client_message::Body::SetTokenCollections(set)) => {
                            connection
                                .room
                                .set_token_collections(&set.token_ids, &set.collections);
                            None
                        }
                        Some(client_message::Body::SetSceneCollections(set)) => {
                            connection
                                .room
                                .set_scene_collections(set.scene_id, &set.collections);
                            None
                        }
                        Some(client_message::Body::SetMapCollections(set)) => {
                            connection
                                .room
                                .set_map_collections(&set.map_id, &set.collections);
                            None
                        }
                        Some(client_message::Body::RenameToken(rename)) => {
                            connection.room.rename_token(rename.token_id, &rename.name);
                            None
                        }
                        Some(client_message::Body::AddVariants(add)) => {
                            connection.room.add_variants(add.token_id, &add.variants);
                            None
                        }
                        Some(client_message::Body::RemoveVariant(remove)) => {
                            connection
                                .room
                                .remove_variant(remove.token_id, remove.variant_id);
                            None
                        }
                        Some(client_message::Body::DeleteToken(delete)) => {
                            connection.room.delete_token(delete.token_id);
                            None
                        }
                        Some(client_message::Body::DeleteScene(delete)) => {
                            connection.room.delete_scene(delete.scene_id);
                            None
                        }
                        Some(client_message::Body::DeleteMap(delete)) => {
                            connection.room.delete_map(&delete.map_id);
                            None
                        }
                        Some(client_message::Body::SetCurrentScene(set)) => {
                            connection.room.set_current_scene(set.scene_id);
                            None
                        }
                        Some(client_message::Body::CreateBorder(create)) => {
                            connection.room.create_border(&create);
                            None
                        }
                        Some(client_message::Body::UpdateBorder(update)) => {
                            connection.room.update_border(&update);
                            None
                        }
                        Some(client_message::Body::DeleteBorder(delete)) => {
                            connection.room.delete_border(delete.border_id);
                            None
                        }
                        Some(client_message::Body::Keepalive(_)) | None => None,
                    };
                    if let Some(reply) = reply
                        && send(&mut socket, &connection.metrics, &reply).await.is_err()
                    {
                        return;
                    }
                }
                Some(Ok(_)) => {}
            },
            () = &mut idle_timer => {
                connection.metrics.record_ws_idle_close();
                let _ = socket
                    .send(Message::Close(Some(CloseFrame {
                        code: WS_IDLE_CLOSE_CODE,
                        reason: Utf8Bytes::from_static("idle"),
                    })))
                    .await;
                return;
            }
            () = &mut chaos_timer => {
                let _ = socket.send(Message::Close(None)).await;
                return;
            }
            () = connection.room.closed() => {
                let _ = socket.send(Message::Close(None)).await;
                return;
            }
        }
    }
}

async fn send(
    socket: &mut WebSocket,
    metrics: &Metrics,
    message: &ServerMessage,
) -> Result<(), axum::Error> {
    metrics.record_ws_out(server_message_type(message.body.as_ref()));
    socket
        .send(Message::Binary(message.encode_to_vec().into()))
        .await
}

fn client_message_type(body: Option<&client_message::Body>) -> &'static str {
    match body {
        Some(client_message::Body::Join(_)) => "join",
        Some(client_message::Body::Ripple(_)) => "ripple",
        Some(client_message::Body::Pull(_)) => "pull",
        Some(client_message::Body::SetGrid(_)) => "set_grid",
        Some(client_message::Body::CreateScene(_)) => "create_scene",
        Some(client_message::Body::CreateToken(_)) => "create_token",
        Some(client_message::Body::PlaceToken(_)) => "place_token",
        Some(client_message::Body::RemoveToken(_)) => "remove_token",
        Some(client_message::Body::MoveTokens(_)) => "move_tokens",
        Some(client_message::Body::SetTokensHidden(_)) => "set_tokens_hidden",
        Some(client_message::Body::AddFogStroke(_)) => "add_fog_stroke",
        Some(client_message::Body::RemoveFogStroke(_)) => "remove_fog_stroke",
        Some(client_message::Body::ResetFog(_)) => "reset_fog",
        Some(client_message::Body::SizeToken(_)) => "size_token",
        Some(client_message::Body::SetTokenCollections(_)) => "set_token_collections",
        Some(client_message::Body::SetSceneCollections(_)) => "set_scene_collections",
        Some(client_message::Body::SetMapCollections(_)) => "set_map_collections",
        Some(client_message::Body::RenameToken(_)) => "rename_token",
        Some(client_message::Body::AddVariants(_)) => "add_variants",
        Some(client_message::Body::RemoveVariant(_)) => "remove_variant",
        Some(client_message::Body::DeleteToken(_)) => "delete_token",
        Some(client_message::Body::DeleteScene(_)) => "delete_scene",
        Some(client_message::Body::DeleteMap(_)) => "delete_map",
        Some(client_message::Body::SetCurrentScene(_)) => "set_current_scene",
        Some(client_message::Body::CreateBorder(_)) => "create_border",
        Some(client_message::Body::UpdateBorder(_)) => "update_border",
        Some(client_message::Body::DeleteBorder(_)) => "delete_border",
        Some(client_message::Body::Keepalive(_)) => "keepalive",
        None => "invalid",
    }
}

fn server_message_type(body: Option<&Body>) -> &'static str {
    match body {
        Some(Body::Hello(_)) => "hello",
        Some(Body::Snapshot(_)) => "snapshot",
        Some(Body::PlayerJoined(_)) => "player_joined",
        Some(Body::PlayerLeft(_)) => "player_left",
        Some(Body::Ripple(_)) => "ripple",
        Some(Body::Pull(_)) => "pull",
        Some(Body::MapAdded(_)) => "map_added",
        Some(Body::GridChanged(_)) => "grid_changed",
        Some(Body::SceneAdded(_)) => "scene_added",
        Some(Body::SceneChanged(_)) => "scene_changed",
        Some(Body::TokenAdded(_)) => "token_added",
        Some(Body::TokenPlaced(_)) => "token_placed",
        Some(Body::TokenRemoved(_)) => "token_removed",
        Some(Body::TokensMoved(_)) => "tokens_moved",
        Some(Body::TokensHiddenChanged(_)) => "tokens_hidden_changed",
        Some(Body::FogStrokeAdded(_)) => "fog_stroke_added",
        Some(Body::FogStrokeRemoved(_)) => "fog_stroke_removed",
        Some(Body::FogReset(_)) => "fog_reset",
        Some(Body::TokenDeleted(_)) => "token_deleted",
        Some(Body::SceneDeleted(_)) => "scene_deleted",
        Some(Body::MapDeleted(_)) => "map_deleted",
        Some(Body::TokenChanged(_)) => "token_changed",
        Some(Body::SceneCollectionsChanged(_)) => "scene_collections_changed",
        Some(Body::MapCollectionsChanged(_)) => "map_collections_changed",
        Some(Body::BorderAdded(_)) => "border_added",
        Some(Body::BorderChanged(_)) => "border_changed",
        Some(Body::BorderDeleted(_)) => "border_deleted",
        None => "unknown",
    }
}
