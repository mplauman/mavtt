//! The room's shared state, and the stream of changes to it.

use std::{
    collections::HashMap,
    sync::{
        RwLock,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};

use axum::body::Bytes;
use tokio::sync::{broadcast, watch};

use crate::proto::{
    self, GridChanged, MapRef, Player, PlayerJoined, PlayerLeft, Ripple, Scene, SceneChanged,
    ServerMessage, Snapshot, server_message::Body,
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

/// Longest accepted grid unit, in characters.
const MAX_UNIT_CHARS: usize = 16;

/// How a map's grid lies over its image; see `Grid` in `room.proto`.
#[derive(Clone, PartialEq)]
struct Grid {
    /// Row-major 3×3 homogeneous matrix from grid space to map pixels.
    transform: [f64; 9],
    show: bool,
    /// What one square measures: `distance` in `unit`.
    distance: f64,
    unit: String,
}

impl Grid {
    const IDENTITY: [f64; 9] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];

    /// `grid` from a client, unless its transform isn't usable.
    fn from_proto(grid: &proto::Grid) -> Option<Self> {
        let transform = match grid.transform[..] {
            [] => Self::IDENTITY,
            _ => grid.transform[..].try_into().ok()?,
        };
        let [a, b, c, d, e, f, g, h, i] = transform;
        let determinant = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
        let usable = transform.iter().all(|v| v.is_finite())
            && determinant.is_finite()
            && determinant != 0.0
            && grid.distance.is_finite()
            && grid.distance > 0.0
            && grid.unit.chars().count() <= MAX_UNIT_CHARS;
        usable.then(|| Self {
            transform,
            show: grid.show,
            distance: grid.distance,
            unit: grid.unit.clone(),
        })
    }

    fn to_proto(&self) -> proto::Grid {
        proto::Grid {
            transform: self.transform.to_vec(),
            show: self.show,
            distance: self.distance,
            unit: self.unit.clone(),
        }
    }
}

impl Default for Grid {
    fn default() -> Self {
        Self {
            transform: Self::IDENTITY,
            show: false,
            distance: 5.0,
            unit: "ft".to_owned(),
        }
    }
}

/// A map the room holds, with what belongs to it.
struct StoredMap {
    map: Map,
    grid: Grid,
}

/// A map with everything placed on it.
struct SceneEntry {
    id: u64,
    map_id: [u8; 32],
}

struct PlayerEntry {
    player: Player,
    session_id: Vec<u8>,
    connection_id: u64,
    disconnected: bool,
}

/// What a snapshot shows, behind one lock so it is always consistent.
struct State {
    /// Every map the room holds, by id.
    maps: HashMap<[u8; 32], StoredMap>,
    /// Every scene, in the order they were made.
    scenes: Vec<SceneEntry>,
    /// The id of the scene everyone sees.
    current: Option<u64>,
    /// The id the next new scene gets.
    next_scene: u64,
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

impl Default for State {
    fn default() -> Self {
        Self {
            maps: HashMap::new(),
            scenes: Vec::new(),
            current: None,
            next_scene: 1,
            players: Vec::new(),
        }
    }
}

impl State {
    /// The current scene and its map.
    fn current_scene(&self) -> Option<(&SceneEntry, &StoredMap)> {
        let scene = self.scenes.iter().find(|s| Some(s.id) == self.current)?;
        Some((scene, self.maps.get(&scene.map_id)?))
    }

    /// The id of the scene showing map `id`, made if there is none yet.
    fn scene_for(&mut self, id: [u8; 32]) -> u64 {
        if let Some(scene) = self.scenes.iter().find(|s| s.map_id == id) {
            return scene.id;
        }
        let scene = self.next_scene;
        self.next_scene += 1;
        self.scenes.push(SceneEntry {
            id: scene,
            map_id: id,
        });
        scene
    }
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

    /// The map whose id is `id`, if the room holds it.
    pub fn map(&self, id: &[u8; 32]) -> Option<Map> {
        let state = self.state.read().unwrap_or_else(|e| e.into_inner());
        state.maps.get(id).map(|stored| stored.map.clone())
    }

    /// Keeps `map` unless the room holds it already, and returns whether it
    /// has a scene. Nobody is told: a map is only shown once a scene for it is
    /// made with `create_scene`.
    pub fn add_map(&self, map: Map) -> bool {
        let mut state = self.state.write().unwrap_or_else(|e| e.into_inner());
        let id = map.id;
        state.maps.entry(id).or_insert_with(|| StoredMap {
            map,
            grid: Grid::default(),
        });
        state.scenes.iter().any(|s| s.map_id == id)
    }

    /// Gives map `map_id` a scene (its existing one, if any) and `grid`, if
    /// set, and makes that scene current if `current`. Tells every subscriber
    /// about a newly current scene, or about a new grid on the current one.
    /// Ignored unless the room holds the map and `grid`, if set, is usable.
    pub fn create_scene(&self, map_id: &[u8], grid: Option<&proto::Grid>, current: bool) {
        let grid = match grid.map(Grid::from_proto) {
            Some(None) => return,
            Some(Some(grid)) => Some(grid),
            None => None,
        };
        let Ok(id) = <[u8; 32]>::try_from(map_id) else {
            return;
        };
        let mut state = self.state.write().unwrap_or_else(|e| e.into_inner());
        let Some(stored) = state.maps.get_mut(&id) else {
            return;
        };
        let grid = grid.unwrap_or_else(|| stored.grid.clone());
        let grid_changed = stored.grid != grid;
        stored.grid = grid.clone();
        let scene_id = state.scene_for(id);
        let was_current = state.current == Some(scene_id);
        let body = if current && !was_current {
            state.current = Some(scene_id);
            let Some((scene_entry, stored)) = state.current_scene() else {
                return;
            };
            Body::SceneChanged(SceneChanged {
                scene: Some(scene(scene_entry, stored)),
            })
        } else if was_current && grid_changed {
            Body::GridChanged(GridChanged {
                map_id: id.to_vec(),
                grid: Some(grid.to_proto()),
            })
        } else {
            return;
        };
        // Sent under the lock, so it can't overtake a snapshot taken in
        // `subscribe`. An error only means nobody is listening.
        let _ = self.changes.send(Change {
            except: None,
            message: message(body),
        });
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

    /// Replaces the grid of the map `map_id` and tells every subscriber.
    /// Ignored unless `map_id` is the current map and `grid` is usable.
    pub fn set_grid(&self, map_id: &[u8], grid: &proto::Grid) {
        let Some(grid) = Grid::from_proto(grid) else {
            return;
        };
        let mut state = self.state.write().unwrap_or_else(|e| e.into_inner());
        let Some((_, current)) = state.current_scene().filter(|(_, m)| m.map.id == map_id) else {
            return;
        };
        if current.grid == grid {
            return;
        }
        let id = current.map.id;
        if let Some(stored) = state.maps.get_mut(&id) {
            stored.grid = grid.clone();
        }
        let _ = self.changes.send(Change {
            except: None,
            message: message(Body::GridChanged(GridChanged {
                map_id: map_id.to_vec(),
                grid: Some(grid.to_proto()),
            })),
        });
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
        scene: state
            .current_scene()
            .map(|(current, stored)| scene(current, stored)),
        players: state
            .players
            .iter()
            .map(|entry| entry.player.clone())
            .collect(),
    }))
}

fn scene(scene: &SceneEntry, map: &StoredMap) -> Scene {
    Scene {
        id: scene.id,
        map: Some(MapRef {
            id: map.map.id.to_vec(),
        }),
        grid: Some(map.grid.to_proto()),
    }
}

pub fn message(body: Body) -> ServerMessage {
    ServerMessage { body: Some(body) }
}
