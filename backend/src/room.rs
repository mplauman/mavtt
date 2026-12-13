//! The room's shared state, and the stream of changes to it.

use std::{
    sync::{
        RwLock,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};

use axum::body::Bytes;
use tokio::sync::{broadcast, watch};

use crate::proto::{
    MapRef, Player, PlayerJoined, PlayerLeft, Ripple, Scene, SceneChanged, ServerMessage, Snapshot,
    server_message::Body,
};

/// How many changes a slow client may fall behind before it is sent a fresh
/// snapshot instead.
const CHANGE_BUFFER: usize = 64;

/// Longest accepted name, in characters, matching the frontend's prompt.
const MAX_NAME_CHARS: usize = 32;

/// How long a disconnected player stays listed before leaving, so a quick
/// reconnect doesn't flicker the Party Pill.
pub const DEFAULT_LEAVE_GRACE: Duration = Duration::from_secs(1);

/// A map image, named by the SHA-256 of its bytes.
#[derive(Clone)]
pub struct Map {
    pub id: [u8; 32],
    pub bytes: Bytes,
    pub content_type: &'static str,
}

struct PlayerEntry {
    player: Player,
    session_id: Vec<u8>,
    connection_id: u64,
    disconnected: bool,
}

/// What a snapshot shows, behind one lock so it is always consistent.
#[derive(Default)]
struct State {
    map: Option<Map>,
    /// Connections that have joined, in the order they joined.
    players: Vec<PlayerEntry>,
}

#[derive(Clone)]
pub struct Change {
    pub except: Option<u64>,
    pub message: ServerMessage,
}

pub struct Room {
    state: RwLock<State>,
    next_connection: AtomicU64,
    changes: broadcast::Sender<Change>,
    closing: watch::Sender<bool>,
    leave_grace: Duration,
}

impl Room {
    pub fn with_leave_grace(leave_grace: Duration) -> Self {
        Self {
            state: RwLock::default(),
            next_connection: AtomicU64::new(1),
            changes: broadcast::channel(CHANGE_BUFFER).0,
            closing: watch::channel(false).0,
            leave_grace,
        }
    }

    pub fn leave_grace(&self) -> Duration {
        self.leave_grace
    }

    /// The current map, if its id is `id`.
    pub fn map(&self, id: &[u8; 32]) -> Option<Map> {
        let state = self.state.read().unwrap_or_else(|e| e.into_inner());
        state.map.as_ref().filter(|map| &map.id == id).cloned()
    }

    /// Starts a new scene on `map` and tells every subscriber, unless `map`
    /// is already the current map.
    pub fn set_map(&self, map: Map) {
        let mut state = self.state.write().unwrap_or_else(|e| e.into_inner());
        if state.map.as_ref().is_some_and(|c| c.id == map.id) {
            return;
        }
        let change = Change {
            except: None,
            message: message(Body::SceneChanged(SceneChanged {
                scene: Some(scene(&map)),
            })),
        };
        state.map = Some(map);
        // Sent under the lock, so it can't overtake a snapshot taken in
        // `subscribe`. An error only means nobody is listening.
        let _ = self.changes.send(change);
    }

    /// The current state, and every change after it.
    pub fn subscribe(&self) -> (ServerMessage, broadcast::Receiver<Change>) {
        let state = self.state.read().unwrap_or_else(|e| e.into_inner());
        (snapshot(&state), self.changes.subscribe())
    }

    /// A new id for a connection, never handed out before.
    pub fn connection_id(&self) -> u64 {
        self.next_connection.fetch_add(1, Ordering::Relaxed)
    }

    /// Lists connection `id` as `name` (or rebinds/renames an existing player
    /// matching `session_id` or `id`), tells every subscriber about new or
    /// renamed players, and returns a snapshot that includes it. `None` if
    /// `name` isn't acceptable.
    pub fn join(&self, id: u64, name: &str, session_id: &[u8]) -> Option<ServerMessage> {
        let name = clean_name(name)?;
        let mut state = self.state.write().unwrap_or_else(|e| e.into_inner());
        let existing = state.players.iter_mut().find(|entry| {
            entry.connection_id == id || (!session_id.is_empty() && entry.session_id == session_id)
        });
        let joined = match existing {
            Some(entry) => {
                entry.connection_id = id;
                entry.disconnected = false;
                if !session_id.is_empty() {
                    entry.session_id = session_id.to_vec();
                }
                (entry.player.name != name).then(|| {
                    entry.player.name = name;
                    entry.player.clone()
                })
            }
            None => {
                let player = Player { id, name };
                state.players.push(PlayerEntry {
                    player: player.clone(),
                    session_id: session_id.to_vec(),
                    connection_id: id,
                    disconnected: false,
                });
                Some(player)
            }
        };
        if let Some(player) = joined {
            let _ = self.changes.send(Change {
                except: Some(id),
                message: message(Body::PlayerJoined(PlayerJoined {
                    player: Some(player),
                })),
            });
        }
        Some(snapshot(&state))
    }

    /// Broadcasts a transient "look here" ripple at `(x, y)` to every other
    /// connection. Ignores non-finite coordinates.
    pub fn ripple(&self, id: u64, x: f64, y: f64) {
        if !x.is_finite() || !y.is_finite() {
            return;
        }
        let _ = self.changes.send(Change {
            except: Some(id),
            message: message(Body::Ripple(Ripple { x, y })),
        });
    }

    /// Marks connection `id`'s player as disconnected, if `id` is still its
    /// active connection. Returns whether a leave timer should run.
    pub fn disconnect(&self, id: u64) -> bool {
        let mut state = self.state.write().unwrap_or_else(|e| e.into_inner());
        let Some(entry) = state.players.iter_mut().find(|p| p.connection_id == id) else {
            return false;
        };
        entry.disconnected = true;
        true
    }

    /// Drops a disconnected player if connection `id` was not replaced during
    /// the grace period, and tells every subscriber.
    pub fn expire_leave(&self, id: u64) {
        let mut state = self.state.write().unwrap_or_else(|e| e.into_inner());
        let Some(index) = state
            .players
            .iter()
            .position(|p| p.connection_id == id && p.disconnected)
        else {
            return;
        };
        let removed = state.players.remove(index);
        let change = Change {
            except: None,
            message: message(Body::PlayerLeft(PlayerLeft {
                id: removed.player.id,
            })),
        };
        let _ = self.changes.send(change);
    }

    /// Asks every connection to close, so the server can shut down.
    pub fn close(&self) {
        self.closing.send_replace(true);
    }

    pub fn is_closed(&self) -> bool {
        *self.closing.borrow()
    }

    /// Resolves once `close` has been called.
    pub async fn closed(&self) {
        let mut closing = self.closing.subscribe();
        // The sender lives as long as the room, so this can't fail.
        let _ = closing.wait_for(|closing| *closing).await;
    }
}

/// `raw` trimmed, unless that leaves it blank or too long.
fn clean_name(raw: &str) -> Option<String> {
    let name = raw.trim();
    let fits = !name.is_empty() && name.chars().count() <= MAX_NAME_CHARS;
    fits.then(|| name.to_owned())
}

fn snapshot(state: &State) -> ServerMessage {
    message(Body::Snapshot(Snapshot {
        scene: state.map.as_ref().map(scene),
        players: state
            .players
            .iter()
            .map(|entry| entry.player.clone())
            .collect(),
    }))
}

fn scene(map: &Map) -> Scene {
    Scene {
        map: Some(MapRef {
            id: map.id.to_vec(),
        }),
    }
}

pub fn message(body: Body) -> ServerMessage {
    ServerMessage { body: Some(body) }
}
