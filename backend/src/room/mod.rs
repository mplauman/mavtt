use std::{
    collections::{HashMap, HashSet},
    fmt, io,
    path::{Path, PathBuf},
    sync::{
        Mutex, RwLock, RwLockReadGuard, RwLockWriteGuard, Weak,
        atomic::{AtomicU64, Ordering},
        mpsc::{self, Receiver, SyncSender},
    },
    thread,
    time::{Duration, Instant},
};

use tokio::sync::{broadcast, watch};

use crate::{
    grid_estimator::GridEstimate,
    images::{Images, Kind, ThumbRead},
    metrics::Metrics,
    proto::{
        self, AddFogStroke, CreateBorder, Move, NewVariant, PlaceToken, Pull, ResetFog,
        ServerMessage, SizeToken, Snapshot, UpdateBorder, server_message::Body,
    },
    store::{self, Store},
};

mod borders;
mod maps;
mod persistence;
mod players;
mod scene_ops;
mod tokens;

use borders::BorderEntry;

use maps::{MapEntry, SceneEntry};
use players::{PlayerEntry, ripple};
pub use tokens::NewToken;
use tokens::TokenEntry;

const CHANGE_BUFFER: usize = 64;

pub const DEFAULT_LEAVE_GRACE: Duration = Duration::from_secs(1);

const SAVE_DELAY: Duration = Duration::from_secs(1);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Target {
    All,
    Except(u64),
    Only(u64),
}

impl Target {
    pub fn includes(self, connection_id: u64) -> bool {
        match self {
            Self::All => true,
            Self::Except(id) => connection_id != id,
            Self::Only(id) => connection_id == id,
        }
    }
}

#[derive(Clone)]
pub struct Change {
    pub target: Target,
    pub message: ServerMessage,
}

pub struct RoomStats {
    pub scenes: u64,
    pub maps: u64,
    pub tokens: u64,
    pub players: u64,
}

#[derive(Default)]
struct Dirty {
    room: bool,
    maps: HashSet<[u8; 32]>,
    scenes: HashSet<u64>,
    tokens: HashSet<u64>,
    borders: HashSet<u64>,
}

impl Dirty {
    fn is_empty(&self) -> bool {
        !self.room
            && self.maps.is_empty()
            && self.scenes.is_empty()
            && self.tokens.is_empty()
            && self.borders.is_empty()
    }
}

struct State {
    maps: HashMap<[u8; 32], MapEntry>,
    scenes: Vec<SceneEntry>,
    current: Option<u64>,
    next_scene: u64,
    token_images: HashSet<[u8; 32]>,
    tokens: Vec<TokenEntry>,
    next_token: u64,
    next_variant: u64,
    next_placed: u64,
    next_fog_stroke: u64,
    border_images: HashSet<[u8; 32]>,
    borders: Vec<BorderEntry>,
    next_border: u64,
    players: Vec<PlayerEntry>,
    seq: u64,
    dirty: Dirty,
}

impl Default for State {
    fn default() -> Self {
        Self {
            maps: HashMap::new(),
            scenes: Vec::new(),
            current: None,
            next_scene: 1,
            token_images: HashSet::new(),
            tokens: Vec::new(),
            next_token: 1,
            next_variant: 1,
            next_placed: 1,
            next_fog_stroke: 1,
            border_images: HashSet::new(),
            borders: Vec::new(),
            next_border: 1,
            players: Vec::new(),
            seq: 0,
            dirty: Dirty::default(),
        }
    }
}

struct Event {
    target: Target,
    body: Body,
    lasting: bool,
}

impl Event {
    fn to_all(body: Body) -> Self {
        Self {
            target: Target::All,
            body,
            lasting: true,
        }
    }

    fn to_others(id: u64, body: Body) -> Self {
        Self {
            target: Target::Except(id),
            body,
            lasting: true,
        }
    }

    fn fleeting(target: Target, body: Body) -> Self {
        Self {
            target,
            body,
            lasting: false,
        }
    }
}

pub struct Room {
    state: RwLock<State>,
    store: Store,
    images: Images,
    metrics: Metrics,
    saving: Mutex<()>,
    save_soon: SyncSender<()>,
    next_connection: AtomicU64,
    changes: broadcast::Sender<Change>,
    closing: watch::Sender<bool>,
    leave_grace: Duration,
}

#[derive(Debug)]
pub enum OpenError {
    Store(store::Error),
    Images(io::Error),
    Metrics(opentelemetry_sdk::error::OTelSdkError),
}

impl fmt::Display for OpenError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Store(e) => write!(f, "{e}"),
            Self::Images(e) => write!(f, "images: {e}"),
            Self::Metrics(e) => write!(f, "metrics: {e}"),
        }
    }
}

impl std::error::Error for OpenError {}

pub struct Saver(Receiver<()>);

impl Saver {
    pub fn run(self, room: Weak<Room>) {
        thread::spawn(move || {
            while self.0.recv().is_ok() {
                thread::sleep(SAVE_DELAY);
                let Some(room) = room.upgrade() else {
                    break;
                };
                room.save();
            }
        });
    }
}

impl Room {
    pub fn open(
        data_dir: &Path,
        leave_grace: Duration,
        metrics: Metrics,
    ) -> Result<(Self, Saver), OpenError> {
        let images = Images::open(data_dir).map_err(OpenError::Images)?;
        let (store, saved) = Store::open(&data_dir.join("room.redb")).map_err(OpenError::Store)?;
        let map_files = images.list(Kind::Map).map_err(OpenError::Images)?;
        let token_files = images.list(Kind::Token).map_err(OpenError::Images)?;
        let border_files = images.list(Kind::Border).map_err(OpenError::Images)?;
        let (state, unused_tokens, unused_borders) =
            State::restore(saved, map_files, token_files, border_files);
        for id in &unused_tokens {
            images.remove(Kind::Token, id).map_err(OpenError::Images)?;
        }
        for id in &unused_borders {
            images.remove(Kind::Border, id).map_err(OpenError::Images)?;
        }
        let (save_soon, wake) = mpsc::sync_channel(1);
        let room = Self {
            state: RwLock::new(state),
            store,
            images,
            metrics,
            saving: Mutex::new(()),
            save_soon,
            next_connection: AtomicU64::new(1),
            changes: broadcast::channel(CHANGE_BUFFER).0,
            closing: watch::channel(false).0,
            leave_grace,
        };
        room.save();
        Ok((room, Saver(wake)))
    }

    pub fn stats(&self) -> RoomStats {
        let state = self.read();
        RoomStats {
            scenes: state.scenes.len() as u64,
            maps: state.maps.len() as u64,
            tokens: state.tokens.len() as u64,
            players: state.players.len() as u64,
        }
    }

    pub fn save(&self) {
        let _saving = self.saving.lock().unwrap_or_else(|e| e.into_inner());
        let Some(batch) = self.write().take_batch() else {
            return;
        };
        for (id, _) in batch.maps.iter().filter(|(_, map)| map.is_none()) {
            if let Err(e) = self.images.remove(Kind::Map, id)
                && e.kind() != io::ErrorKind::NotFound
            {
                eprintln!("deleting a map image failed: {e}");
            }
        }
        let started = Instant::now();
        let result = self.store.commit(&batch);
        self.metrics
            .record_room_save(started.elapsed(), result.is_ok());
        if let Err(e) = result {
            eprintln!("saving the room failed: {e}");
            self.write().mark_unsaved(&batch);
            let _ = self.save_soon.try_send(());
        }
    }

    fn save_soon(&self, state: &State) {
        if !state.dirty.is_empty() {
            let _ = self.save_soon.try_send(());
        }
    }

    pub fn leave_grace(&self) -> Duration {
        self.leave_grace
    }

    fn read(&self) -> RwLockReadGuard<'_, State> {
        self.state.read().unwrap_or_else(|e| e.into_inner())
    }

    fn write(&self) -> RwLockWriteGuard<'_, State> {
        self.state.write().unwrap_or_else(|e| e.into_inner())
    }

    fn apply(&self, step: impl FnOnce(&mut State) -> Vec<Event>) {
        let mut state = self.write();
        let events = step(&mut state);
        self.publish(&mut state, events);
        self.save_soon(&state);
    }

    fn publish(&self, state: &mut State, events: Vec<Event>) {
        for event in events {
            let seq = if event.lasting {
                state.seq += 1;
                state.seq
            } else {
                0
            };
            let _ = self.changes.send(Change {
                target: event.target,
                message: ServerMessage {
                    seq,
                    body: Some(event.body),
                },
            });
        }
    }

    pub fn holds_image(&self, kind: Kind, id: &[u8; 32]) -> bool {
        let state = self.read();
        match kind {
            Kind::Map => state.maps.contains_key(id),
            Kind::Token => state.token_images.contains(id),
            Kind::Border => state.border_images.contains(id),
        }
    }

    pub fn image_path(&self, kind: Kind, id: &[u8; 32]) -> PathBuf {
        self.images.path(kind, id)
    }

    pub fn read_or_create_thumb(&self, kind: Kind, id: &[u8; 32]) -> io::Result<Vec<u8>> {
        let label = kind.label();
        match self.images.read_or_create_thumb(kind, id)? {
            ThumbRead::Hit(bytes) => {
                self.metrics.record_thumb_request(label, "hit");
                Ok(bytes)
            }
            ThumbRead::Generated(bytes, elapsed) => {
                self.metrics.record_thumb_request(label, "miss");
                self.metrics.record_thumb_generate(label, elapsed);
                Ok(bytes)
            }
            ThumbRead::Fallback(bytes) => {
                self.metrics.record_thumb_request(label, "fallback");
                Ok(bytes)
            }
        }
    }

    pub fn store_image(&self, kind: Kind, id: &[u8; 32], bytes: &[u8]) -> io::Result<()> {
        if let Some(elapsed) = self.images.put(kind, id, bytes)? {
            self.metrics.record_thumb_generate(kind.label(), elapsed);
        }
        Ok(())
    }

    pub fn add_map(&self, id: [u8; 32], name: &str) -> bool {
        self.add_map_with_transform(id, name, None)
    }

    pub fn add_map_with_transform(
        &self,
        id: [u8; 32],
        name: &str,
        estimate: Option<GridEstimate>,
    ) -> bool {
        let mut state = self.write();
        let events = state.add_map_with_transform(id, name, estimate);
        self.publish(&mut state, events);
        self.save_soon(&state);
        state.scenes.iter().any(|s| s.map_id == id)
    }

    pub fn delete_map(&self, map_id: &[u8]) {
        self.apply(|state| state.delete_map(map_id));
    }

    pub fn create_scene(
        &self,
        map_id: &[u8],
        grid: Option<&proto::Grid>,
        current: bool,
        name: &str,
    ) {
        self.apply(|state| state.create_scene(map_id, grid, current, name));
    }

    pub fn add_token_image(&self, id: [u8; 32]) -> bool {
        let mut state = self.write();
        state.token_images.insert(id);
        state.image_has_token(&id)
    }

    pub fn add_border_image(&self, id: [u8; 32]) -> bool {
        let mut state = self.write();
        state.border_images.insert(id);
        state.image_has_border(&id)
    }

    pub fn create_border(&self, create: &CreateBorder) {
        self.apply(|state| state.create_border(create));
    }

    pub fn update_border(&self, update: &UpdateBorder) {
        self.apply(|state| state.update_border(update));
    }

    pub fn delete_border(&self, border_id: u64) {
        self.apply(|state| state.delete_border(border_id));
    }

    pub fn create_token(&self, new: &NewToken) {
        self.apply(|state| state.create_token(new));
    }

    pub fn size_token(&self, size: &SizeToken) {
        self.apply(|state| state.size_token(size));
    }

    pub fn set_token_collections(&self, token_ids: &[u64], collections: &[String]) {
        self.apply(|state| state.set_token_collections(token_ids, collections));
    }

    pub fn set_scene_collections(&self, scene_id: u64, collections: &[String]) {
        self.apply(|state| state.set_scene_collections(scene_id, collections));
    }

    pub fn set_map_collections(&self, map_id: &[u8], collections: &[String]) {
        self.apply(|state| state.set_map_collections(map_id, collections));
    }

    pub fn rename_token(&self, token_id: u64, name: &str) {
        self.apply(|state| state.rename_token(token_id, name));
    }

    pub fn add_variants(&self, token_id: u64, new: &[NewVariant]) {
        self.apply(|state| state.add_variants(token_id, new));
    }

    pub fn remove_variant(&self, token_id: u64, variant_id: u64) {
        self.apply(|state| state.remove_variant(token_id, variant_id));
    }

    pub fn delete_token(&self, token_id: u64) {
        self.apply(|state| state.delete_token(token_id));
    }

    pub fn delete_scene(&self, scene_id: u64) {
        self.apply(|state| state.delete_scene(scene_id));
    }

    pub fn place_token(&self, place: &PlaceToken) {
        self.apply(|state| state.place_token(place));
    }

    pub fn remove_token(&self, scene_id: u64, placed_id: u64) {
        self.apply(|state| state.remove_token(scene_id, placed_id));
    }

    pub fn move_tokens(&self, scene_id: u64, moves: &[Move]) {
        self.apply(|state| state.move_tokens(scene_id, moves));
    }

    pub fn set_tokens_hidden(&self, scene_id: u64, placed_ids: &[u64], hidden: bool) {
        self.apply(|state| state.set_tokens_hidden(scene_id, placed_ids, hidden));
    }

    pub fn add_fog_stroke(&self, add: &AddFogStroke) {
        self.apply(|state| state.add_fog_stroke(add));
    }

    pub fn remove_fog_stroke(&self, scene_id: u64, stroke_id: u64) {
        self.apply(|state| state.remove_fog_stroke(scene_id, stroke_id));
    }

    pub fn reset_fog(&self, reset: &ResetFog) {
        self.apply(|state| state.reset_fog(reset));
    }

    pub fn set_current_scene(&self, scene_id: u64) {
        self.apply(|state| state.set_current_scene(scene_id));
    }

    pub fn subscribe(&self) -> (ServerMessage, broadcast::Receiver<Change>) {
        let state = self.read();
        (snapshot(&state), self.changes.subscribe())
    }

    pub fn connection_id(&self) -> u64 {
        self.next_connection.fetch_add(1, Ordering::Relaxed)
    }

    pub fn join(&self, id: u64, name: &str, session_id: &[u8]) -> Option<ServerMessage> {
        let mut state = self.write();
        let events = state.join(id, name, session_id)?;
        self.publish(&mut state, events);
        Some(snapshot(&state))
    }

    pub fn set_grid(&self, map_id: &[u8], grid: &proto::Grid) {
        self.apply(|state| state.set_grid(map_id, grid));
    }

    pub fn set_scene_grid(&self, scene_id: u64, grid: Option<&proto::Grid>) {
        self.apply(|state| state.set_scene_grid(scene_id, grid));
    }

    pub fn ripple(&self, id: u64, x: f64, y: f64) {
        self.apply(|_| ripple(id, x, y));
    }

    pub fn pull(&self, id: u64, pull: &Pull) {
        self.apply(|state| state.pull(id, pull));
    }

    pub fn disconnect(&self, id: u64) -> bool {
        self.write().disconnect(id)
    }

    pub fn expire_leave(&self, id: u64) {
        self.apply(|state| state.expire_leave(id));
    }

    pub fn close(&self) {
        self.closing.send_replace(true);
    }

    pub fn is_closed(&self) -> bool {
        *self.closing.borrow()
    }

    pub async fn closed(&self) {
        let mut closing = self.closing.subscribe();
        let _ = closing.wait_for(|closing| *closing).await;
    }
}

fn snapshot(state: &State) -> ServerMessage {
    let mut snapshot = message(Body::Snapshot(Snapshot {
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
        maps: {
            let mut maps: Vec<_> = state.maps.iter().map(|(id, m)| m.to_proto(id)).collect();
            maps.sort_by(|a, b| a.id.cmp(&b.id));
            maps
        },
        borders: state.borders.iter().map(BorderEntry::to_proto).collect(),
    }));
    snapshot.seq = state.seq;
    snapshot
}

pub fn message(body: Body) -> ServerMessage {
    ServerMessage {
        seq: 0,
        body: Some(body),
    }
}

#[cfg(test)]
mod test_support {
    use super::*;
    use crate::store::{Batch, Saved};

    pub(super) const MAP: [u8; 32] = [1; 32];
    pub(super) const IMAGE: [u8; 32] = [2; 32];
    pub(super) const OTHER_IMAGE: [u8; 32] = [3; 32];

    pub(super) fn state_with_a_placed_token() -> State {
        let mut state = State::default();
        state.add_map(MAP, "Town map");
        state.token_images.insert(IMAGE);
        state.create_scene(&MAP, None, true, "Town");
        state.create_token(&NewToken {
            image_id: &IMAGE,
            name: "Hero",
            estimated_name: "",
            width: 1.0,
            height: 1.0,
            transform: &[],
            collections: &[],
            source_image_id: &[],
            source_transform: &[],
            border_id: 0,
            framing_edited: false,
        });
        state.place_token(&PlaceToken {
            scene_id: 1,
            token_id: 1,
            x: 10.0,
            y: 20.0,
            request_id: 0,
            restore_id: 0,
            variant_id: 1,
            hidden: false,
        });
        state
    }

    pub(super) fn bodies(events: Vec<Event>) -> Vec<(Option<u64>, Body)> {
        events
            .into_iter()
            .map(|e| {
                let except = match e.target {
                    Target::All => None,
                    Target::Except(id) => Some(id),
                    Target::Only(_) => None,
                };
                (except, e.body)
            })
            .collect()
    }

    pub(super) fn targets(events: Vec<Event>) -> Vec<(Target, Body)> {
        events.into_iter().map(|e| (e.target, e.body)).collect()
    }

    pub(super) fn saved_from_batch(batch: Batch) -> Saved {
        Saved {
            room: Some(batch.room),
            maps: batch
                .maps
                .into_iter()
                .filter_map(|(id, m)| Some((id, m?)))
                .collect(),
            scenes: batch
                .scenes
                .into_iter()
                .filter_map(|(id, s)| Some((id, s?)))
                .collect(),
            tokens: batch
                .tokens
                .into_iter()
                .filter_map(|(id, t)| Some((id, t?)))
                .collect(),
            borders: batch
                .borders
                .into_iter()
                .filter_map(|(id, b)| Some((id, b?)))
                .collect(),
        }
    }

    pub(super) fn round_trip(
        state: &mut State,
        map_files: Vec<[u8; 32]>,
        token_files: Vec<[u8; 32]>,
    ) -> (State, Vec<[u8; 32]>) {
        let batch = state.take_batch().expect("expected dirty state batch");
        let (restored, unused_tokens, _) =
            State::restore(saved_from_batch(batch), map_files, token_files, Vec::new());
        (restored, unused_tokens)
    }
}
