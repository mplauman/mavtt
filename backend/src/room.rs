//! The room's shared state, and the stream of changes to it.

use std::sync::RwLock;

use axum::body::Bytes;
use tokio::sync::{broadcast, watch};

use crate::proto::{MapChanged, MapRef, ServerMessage, Snapshot, server_message::Body};

/// How many changes a slow client may fall behind before it is sent a fresh
/// snapshot instead.
const CHANGE_BUFFER: usize = 64;

/// A map image, named by the SHA-256 of its bytes.
#[derive(Clone)]
pub struct Map {
    pub id: [u8; 32],
    pub bytes: Bytes,
    pub content_type: &'static str,
}

pub struct Room {
    map: RwLock<Option<Map>>,
    changes: broadcast::Sender<ServerMessage>,
    closing: watch::Sender<bool>,
}

impl Room {
    pub fn new() -> Self {
        Self {
            map: RwLock::new(None),
            changes: broadcast::channel(CHANGE_BUFFER).0,
            closing: watch::channel(false).0,
        }
    }

    /// The current map, if its id is `id`.
    pub fn map(&self, id: &[u8; 32]) -> Option<Map> {
        let map = self.map.read().unwrap_or_else(|e| e.into_inner());
        map.as_ref().filter(|map| &map.id == id).cloned()
    }

    /// Makes `map` the current map and tells every subscriber, unless it
    /// already is.
    pub fn set_map(&self, map: Map) {
        let mut current = self.map.write().unwrap_or_else(|e| e.into_inner());
        if current.as_ref().is_some_and(|c| c.id == map.id) {
            return;
        }
        let change = message(Body::MapChanged(MapChanged {
            map: Some(map_ref(&map)),
        }));
        *current = Some(map);
        // Sent under the lock, so it can't overtake a snapshot taken in
        // `subscribe`. An error only means nobody is listening.
        let _ = self.changes.send(change);
    }

    /// The current state, and every change after it.
    pub fn subscribe(&self) -> (ServerMessage, broadcast::Receiver<ServerMessage>) {
        let map = self.map.read().unwrap_or_else(|e| e.into_inner());
        let snapshot = message(Body::Snapshot(Snapshot {
            map: map.as_ref().map(map_ref),
        }));
        (snapshot, self.changes.subscribe())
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

fn map_ref(map: &Map) -> MapRef {
    MapRef {
        id: map.id.to_vec(),
    }
}

pub fn message(body: Body) -> ServerMessage {
    ServerMessage { body: Some(body) }
}
