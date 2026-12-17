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
    self, GridChanged, MapRef, PlaceToken, PlacedToken, Player, PlayerJoined, PlayerLeft, Ripple,
    Scene, SceneAdded, SceneChanged, ServerMessage, Snapshot, Token, TokenAdded, TokenMoved,
    TokenPlaced, TokenRemoved, server_message::Body,
};

/// How many changes a slow client may fall behind before it is sent a fresh
/// snapshot instead.
const CHANGE_BUFFER: usize = 64;

/// Longest accepted name, in characters, matching the frontend's prompt.
const MAX_NAME_CHARS: usize = 32;

/// Longest accepted scene or token name, in characters, matching the frontend.
const MAX_ASSET_NAME_CHARS: usize = 64;

/// How long a disconnected player stays listed before leaving, so a quick
/// reconnect doesn't flicker the Party Pill.
pub const DEFAULT_LEAVE_GRACE: Duration = Duration::from_secs(1);

/// An uploaded image, named by the SHA-256 of its bytes.
#[derive(Clone)]
pub struct Image {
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

    /// `grid` from a client, unless its transform or scale isn't usable.
    fn from_proto(grid: &proto::Grid) -> Option<Self> {
        let transform = parse_transform(&grid.transform)?;
        let usable = positive(grid.distance) && grid.unit.chars().count() <= MAX_UNIT_CHARS;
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

/// A row-major 3×3 matrix from a client: empty means identity; anything other
/// than 9 finite numbers with a non-zero determinant isn't usable.
fn parse_transform(values: &[f64]) -> Option<[f64; 9]> {
    let transform: [f64; 9] = match values {
        [] => Grid::IDENTITY,
        _ => values.try_into().ok()?,
    };
    let [a, b, c, d, e, f, g, h, i] = transform;
    let determinant = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    let usable =
        transform.iter().all(|v| v.is_finite()) && determinant.is_finite() && determinant != 0.0;
    usable.then_some(transform)
}

/// Whether `value` is a finite number above 0.
fn positive(value: f64) -> bool {
    value.is_finite() && value > 0.0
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
    map: Image,
    grid: Grid,
}

/// A map with everything placed on it.
struct SceneEntry {
    id: u64,
    map_id: [u8; 32],
    name: String,
    /// Tokens placed on it, in the order they were placed.
    placed: Vec<PlacedToken>,
}

/// An image to place on scenes, covering `width` × `height` squares.
struct TokenEntry {
    id: u64,
    image_id: [u8; 32],
    name: String,
    width: f64,
    height: f64,
    /// Row-major 3×3 homogeneous matrix from footprint space to image pixels.
    transform: [f64; 9],
}

impl TokenEntry {
    fn to_proto(&self) -> Token {
        Token {
            id: self.id,
            image_id: self.image_id.to_vec(),
            name: self.name.clone(),
            width: self.width,
            height: self.height,
            transform: self.transform.to_vec(),
        }
    }
}

/// What a client asks a new token to be.
pub struct NewToken<'a> {
    pub image_id: &'a [u8],
    pub name: &'a str,
    pub width: f64,
    pub height: f64,
    pub transform: &'a [f64],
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
    /// Every token image the room holds, by id.
    token_images: HashMap<[u8; 32], Image>,
    /// Every token, in the order they were made.
    tokens: Vec<TokenEntry>,
    /// The id the next new token gets.
    next_token: u64,
    /// The id the next placed token gets.
    next_placed: u64,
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
            token_images: HashMap::new(),
            tokens: Vec::new(),
            next_token: 1,
            next_placed: 1,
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

    /// Scene `entry` as sent to clients, with its map's grid.
    fn scene(&self, entry: &SceneEntry) -> Option<Scene> {
        let stored = self.maps.get(&entry.map_id)?;
        Some(Scene {
            id: entry.id,
            map: Some(MapRef {
                id: entry.map_id.to_vec(),
            }),
            grid: Some(stored.grid.to_proto()),
            name: entry.name.clone(),
            placed: entry.placed.clone(),
        })
    }

    /// The id of the scene showing map `id`, and whether it was just made
    /// (named `name`) because there was none yet.
    fn scene_for(&mut self, id: [u8; 32], name: String) -> (u64, bool) {
        if let Some(scene) = self.scenes.iter().find(|s| s.map_id == id) {
            return (scene.id, false);
        }
        let scene = self.next_scene;
        self.next_scene += 1;
        self.scenes.push(SceneEntry {
            id: scene,
            map_id: id,
            name,
            placed: Vec::new(),
        });
        (scene, true)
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
    pub fn map(&self, id: &[u8; 32]) -> Option<Image> {
        let state = self.state.read().unwrap_or_else(|e| e.into_inner());
        state.maps.get(id).map(|stored| stored.map.clone())
    }

    /// Keeps `map` unless the room holds it already, and returns whether it
    /// has a scene. Nobody is told: a map is only shown once a scene for it is
    /// made with `create_scene`.
    pub fn add_map(&self, map: Image) -> bool {
        let mut state = self.state.write().unwrap_or_else(|e| e.into_inner());
        let id = map.id;
        state.maps.entry(id).or_insert_with(|| StoredMap {
            map,
            grid: Grid::default(),
        });
        state.scenes.iter().any(|s| s.map_id == id)
    }

    /// Gives map `map_id` a scene (its existing one, if any, or a new one
    /// named `name`) and `grid`, if set, and makes that scene current if
    /// `current`. Tells every subscriber about a new scene, a new grid on an
    /// existing one, and a newly current scene. Ignored unless the room holds
    /// the map, `grid`, if set, is usable, and `name` fits.
    pub fn create_scene(
        &self,
        map_id: &[u8],
        grid: Option<&proto::Grid>,
        current: bool,
        name: &str,
    ) {
        let grid = match grid.map(Grid::from_proto) {
            Some(None) => return,
            Some(Some(grid)) => Some(grid),
            None => None,
        };
        let Some(name) = clean_asset_name(name) else {
            return;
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
        let (scene_id, added) = state.scene_for(id, name);
        let mut bodies = Vec::new();
        if added {
            // A new scene arrives with its grid.
            let entry = state.scenes.last();
            if let Some(scene) = entry.and_then(|entry| state.scene(entry)) {
                bodies.push(Body::SceneAdded(SceneAdded { scene: Some(scene) }));
            }
        } else if grid_changed {
            bodies.push(Body::GridChanged(GridChanged {
                map_id: id.to_vec(),
                grid: Some(grid.to_proto()),
            }));
        }
        if current && state.current != Some(scene_id) {
            state.current = Some(scene_id);
            bodies.push(Body::SceneChanged(SceneChanged { scene_id }));
        }
        for body in bodies {
            self.broadcast(body);
        }
    }

    /// The token image whose id is `id`, if the room holds it.
    pub fn token_image(&self, id: &[u8; 32]) -> Option<Image> {
        let state = self.state.read().unwrap_or_else(|e| e.into_inner());
        state.token_images.get(id).cloned()
    }

    /// Keeps token image `image` unless the room holds it already, and
    /// returns whether it has a token. Nobody is told: it only shows once a
    /// token is made for it with `create_token`.
    pub fn add_token_image(&self, image: Image) -> bool {
        let mut state = self.state.write().unwrap_or_else(|e| e.into_inner());
        let id = image.id;
        state.token_images.entry(id).or_insert(image);
        state.tokens.iter().any(|t| t.image_id == id)
    }

    /// Makes token `new` and tells every subscriber. Ignored unless the room
    /// holds its image, the image has no token yet, and the name, size and
    /// transform are usable.
    pub fn create_token(&self, new: &NewToken) {
        let Some(name) = clean_asset_name(new.name) else {
            return;
        };
        let Some(transform) = parse_transform(new.transform) else {
            return;
        };
        if !positive(new.width) || !positive(new.height) {
            return;
        }
        let Ok(image_id) = <[u8; 32]>::try_from(new.image_id) else {
            return;
        };
        let mut state = self.state.write().unwrap_or_else(|e| e.into_inner());
        if !state.token_images.contains_key(&image_id)
            || state.tokens.iter().any(|t| t.image_id == image_id)
        {
            return;
        }
        let token = TokenEntry {
            id: state.next_token,
            image_id,
            name,
            width: new.width,
            height: new.height,
            transform,
        };
        state.next_token += 1;
        let added = token.to_proto();
        state.tokens.push(token);
        self.broadcast(Body::TokenAdded(TokenAdded { token: Some(added) }));
    }

    /// Places a token as `place` asks, with a new id or the removed one it
    /// restores, and tells every subscriber. Ignored unless its scene is
    /// current, the room holds the token, the coordinates are finite, and the
    /// id to restore, if any, was given out before and no scene uses it.
    pub fn place_token(&self, place: &PlaceToken) {
        let PlaceToken {
            scene_id,
            token_id,
            x,
            y,
            request_id,
            restore_id,
        } = *place;
        if !x.is_finite() || !y.is_finite() {
            return;
        }
        let mut state = self.state.write().unwrap_or_else(|e| e.into_inner());
        if state.current != Some(scene_id) || !state.tokens.iter().any(|t| t.id == token_id) {
            return;
        }
        let restoring = restore_id != 0;
        if restoring
            && (restore_id >= state.next_placed
                || state
                    .scenes
                    .iter()
                    .any(|s| s.placed.iter().any(|p| p.id == restore_id)))
        {
            return;
        }
        let placed = PlacedToken {
            id: if restoring {
                restore_id
            } else {
                state.next_placed
            },
            token_id,
            x,
            y,
        };
        let Some(scene) = state.scenes.iter_mut().find(|s| s.id == scene_id) else {
            return;
        };
        scene.placed.push(placed);
        if !restoring {
            state.next_placed += 1;
        }
        self.broadcast(Body::TokenPlaced(TokenPlaced {
            scene_id,
            placed: Some(placed),
            request_id,
        }));
    }

    /// Takes placed token `placed_id` off scene `scene_id`, and tells every
    /// subscriber. Ignored unless that is the current scene and it holds that
    /// placed token.
    pub fn remove_token(&self, scene_id: u64, placed_id: u64) {
        let mut state = self.state.write().unwrap_or_else(|e| e.into_inner());
        if state.current != Some(scene_id) {
            return;
        }
        let Some(scene) = state.scenes.iter_mut().find(|s| s.id == scene_id) else {
            return;
        };
        let count = scene.placed.len();
        scene.placed.retain(|p| p.id != placed_id);
        if scene.placed.len() == count {
            return;
        }
        self.broadcast(Body::TokenRemoved(TokenRemoved {
            scene_id,
            placed_id,
        }));
    }

    /// Moves placed token `placed_id` on scene `scene_id` so the middle of its
    /// footprint is at (`x`, `y`) in map pixels, and tells every subscriber.
    /// Ignored unless that is the current scene, it holds that placed token,
    /// and the coordinates are finite.
    pub fn move_token(&self, scene_id: u64, placed_id: u64, x: f64, y: f64) {
        if !x.is_finite() || !y.is_finite() {
            return;
        }
        let mut state = self.state.write().unwrap_or_else(|e| e.into_inner());
        if state.current != Some(scene_id) {
            return;
        }
        let Some(placed) = state
            .scenes
            .iter_mut()
            .find(|s| s.id == scene_id)
            .and_then(|s| s.placed.iter_mut().find(|p| p.id == placed_id))
        else {
            return;
        };
        placed.x = x;
        placed.y = y;
        self.broadcast(Body::TokenMoved(TokenMoved {
            scene_id,
            placed_id,
            x,
            y,
        }));
    }

    /// Makes scene `scene_id` current and tells every subscriber. Ignored
    /// unless the room holds it and it isn't current already.
    pub fn set_current_scene(&self, scene_id: u64) {
        let mut state = self.state.write().unwrap_or_else(|e| e.into_inner());
        if state.current == Some(scene_id) || !state.scenes.iter().any(|s| s.id == scene_id) {
            return;
        }
        state.current = Some(scene_id);
        self.broadcast(Body::SceneChanged(SceneChanged { scene_id }));
    }

    /// Tells every subscriber about a change. Call it under the state's write
    /// lock, so the change can't overtake a snapshot taken in `subscribe`.
    fn broadcast(&self, body: Body) {
        // An error only means nobody is listening.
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
        self.broadcast(Body::GridChanged(GridChanged {
            map_id: map_id.to_vec(),
            grid: Some(grid.to_proto()),
        }));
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

/// `raw` trimmed, unless that leaves it too long. Blank is allowed.
fn clean_asset_name(raw: &str) -> Option<String> {
    let name = raw.trim();
    (name.chars().count() <= MAX_ASSET_NAME_CHARS).then(|| name.to_owned())
}

fn snapshot(state: &State) -> ServerMessage {
    message(Body::Snapshot(Snapshot {
        players: state
            .players
            .iter()
            .map(|entry| entry.player.clone())
            .collect(),
        scenes: state
            .scenes
            .iter()
            .filter_map(|entry| state.scene(entry))
            .collect(),
        current_scene: state.current.unwrap_or(0),
        tokens: state.tokens.iter().map(TokenEntry::to_proto).collect(),
    }))
}

pub fn message(body: Body) -> ServerMessage {
    ServerMessage { body: Some(body) }
}
