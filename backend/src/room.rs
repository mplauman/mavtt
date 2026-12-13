//! The room's shared state, and the stream of changes to it.

use std::sync::{
    RwLock,
    atomic::{AtomicU64, Ordering},
};

use axum::body::Bytes;
use tokio::sync::{broadcast, watch};

use crate::proto::{
    MapRef, Player, Scene, SceneChanged, ServerMessage, Snapshot, server_message::Body,
};

/// How many changes a slow client may fall behind before it is sent a fresh
/// snapshot instead.
const CHANGE_BUFFER: usize = 64;

/// Longest accepted name, in characters, matching the frontend's prompt.
const MAX_NAME_CHARS: usize = 32;

/// A map image, named by the SHA-256 of its bytes.
#[derive(Clone)]
pub struct Map {
    pub id: [u8; 32],
    pub bytes: Bytes,
    pub content_type: &'static str,
}

/// What a snapshot shows, behind one lock so it is always consistent.
#[derive(Default)]
struct State {
    map: Option<Map>,
    /// Connections that have joined, in the order they joined.
    players: Vec<Player>,
}

pub struct Room {
    state: RwLock<State>,
    next_connection: AtomicU64,
    changes: broadcast::Sender<ServerMessage>,
    closing: watch::Sender<bool>,
}

impl Room {
    pub fn new() -> Self {
        Self {
            state: RwLock::default(),
            next_connection: AtomicU64::new(1),
            changes: broadcast::channel(CHANGE_BUFFER).0,
            closing: watch::channel(false).0,
        }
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
        let change = message(Body::SceneChanged(SceneChanged {
            scene: Some(scene(&map)),
        }));
        state.map = Some(map);
        // Sent under the lock, so it can't overtake a snapshot taken in
        // `subscribe`. An error only means nobody is listening.
        let _ = self.changes.send(change);
    }

    /// The current state, and every change after it.
    pub fn subscribe(&self) -> (ServerMessage, broadcast::Receiver<ServerMessage>) {
        let state = self.state.read().unwrap_or_else(|e| e.into_inner());
        (snapshot(&state), self.changes.subscribe())
    }

    /// A new id for a connection, never handed out before.
    pub fn connection_id(&self) -> u64 {
        self.next_connection.fetch_add(1, Ordering::Relaxed)
    }

    /// Lists connection `id` as `name`, or renames it if it already joined,
    /// and returns a snapshot that includes it. `None` if `name` isn't
    /// acceptable.
    pub fn join(&self, id: u64, name: &str) -> Option<ServerMessage> {
        let name = clean_name(name)?;
        let mut state = self.state.write().unwrap_or_else(|e| e.into_inner());
        match state.players.iter_mut().find(|p| p.id == id) {
            Some(player) => player.name = name,
            None => state.players.push(Player { id, name }),
        }
        Some(snapshot(&state))
    }

    /// Drops connection `id` from the players, if it joined.
    pub fn leave(&self, id: u64) {
        let mut state = self.state.write().unwrap_or_else(|e| e.into_inner());
        state.players.retain(|p| p.id != id);
    }

    /// Asks every connection to close, so the server can shut down.
    pub fn close(&self) {
        self.closing.send_replace(true);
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
        players: state.players.clone(),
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
