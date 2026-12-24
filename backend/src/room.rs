use std::{
    collections::{BTreeMap, HashMap, HashSet, hash_map::Entry},
    fmt, io, mem,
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
        self, AddFogStroke, FogReset, FogStroke, FogStrokeAdded, FogStrokeRemoved, GridChanged,
        MapAdded, MapAsset, MapCollectionsChanged, MapDeleted, MapRef, Move, NewVariant,
        PlaceToken, PlacedToken, Player, PlayerJoined, PlayerLeft, Pull, ResetFog, Ripple, Scene,
        SceneAdded, SceneChanged, SceneCollectionsChanged, SceneDeleted, ServerMessage, SizeToken,
        Snapshot, StoredMap, StoredRoom, StoredScene, StoredToken, Token, TokenAdded, TokenChanged,
        TokenDeleted, TokenPlaced, TokenRemoved, TokensHiddenChanged, TokensMoved, Variant,
        server_message::Body,
    },
    store::{self, Batch, Saved, Store},
};

const CHANGE_BUFFER: usize = 64;

const MAX_NAME_CHARS: usize = 32;

const MAX_ASSET_NAME_CHARS: usize = 64;

pub const DEFAULT_LEAVE_GRACE: Duration = Duration::from_secs(1);

const SAVE_DELAY: Duration = Duration::from_secs(1);

const MAX_UNIT_CHARS: usize = 16;

#[derive(Clone, PartialEq)]
struct Grid {
    transform: [f64; 9],
    show: bool,
    distance: f64,
    unit: String,
}

impl Grid {
    const IDENTITY: [f64; 9] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];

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

fn positive(value: f64) -> bool {
    value.is_finite() && value > 0.0
}

fn valid_stroke_geom(radius: f64, points: &[crate::proto::FogPoint]) -> bool {
    positive(radius)
        && !points.is_empty()
        && points
            .iter()
            .all(|point| point.x.is_finite() && point.y.is_finite())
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

struct MapEntry {
    name: String,
    grid: Grid,
    estimated_transform: Option<[f64; 9]>,
    estimated_confidence: Option<f64>,
    grid_edited: bool,
    collections: Vec<String>,
}

impl MapEntry {
    fn apply_grid(&mut self, grid: Grid) -> bool {
        if self.grid == grid {
            return false;
        }
        if self.grid.transform != grid.transform {
            self.grid_edited = true;
        }
        self.grid = grid;
        true
    }

    fn to_proto(&self, id: &[u8; 32]) -> MapAsset {
        MapAsset {
            id: id.to_vec(),
            name: self.name.clone(),
            grid: Some(self.grid.to_proto()),
            collections: self.collections.clone(),
        }
    }
}

struct SceneEntry {
    id: u64,
    map_id: [u8; 32],
    name: String,
    placed: Vec<PlacedToken>,
    grid: Option<Grid>,
    collections: Vec<String>,
    fog_filled: bool,
    fog_strokes: Vec<FogStroke>,
}

struct VariantEntry {
    id: u64,
    image_id: [u8; 32],
    transform: [f64; 9],
}

struct TokenEntry {
    id: u64,
    name: String,
    estimated_name: Option<String>,
    name_edited: bool,
    width: f64,
    height: f64,
    variants: Vec<VariantEntry>,
    collections: Vec<String>,
}

impl TokenEntry {
    fn to_proto(&self) -> Token {
        Token {
            id: self.id,
            name: self.name.clone(),
            width: self.width,
            height: self.height,
            variants: self.variant_protos(),
            collections: self.collections.clone(),
        }
    }

    fn variant_protos(&self) -> Vec<Variant> {
        self.variants
            .iter()
            .map(|v| Variant {
                id: v.id,
                image_id: v.image_id.to_vec(),
                transform: v.transform.to_vec(),
            })
            .collect()
    }

    fn to_stored(&self) -> StoredToken {
        StoredToken {
            name: self.name.clone(),
            width: self.width,
            height: self.height,
            variants: self.variant_protos(),
            collections: self.collections.clone(),
            estimated_name: self.estimated_name.clone().unwrap_or_default(),
            name_edited: self.name_edited,
        }
    }

    fn from_stored(id: u64, stored: StoredToken) -> Option<Self> {
        let variants = stored
            .variants
            .into_iter()
            .filter_map(|v| {
                Some(VariantEntry {
                    id: v.id,
                    image_id: v.image_id.try_into().ok()?,
                    transform: parse_transform(&v.transform).unwrap_or(Grid::IDENTITY),
                })
            })
            .collect::<Vec<_>>();
        (!variants.is_empty()).then_some(Self {
            id,
            name: stored.name,
            estimated_name: (!stored.estimated_name.is_empty()).then_some(stored.estimated_name),
            name_edited: stored.name_edited,
            width: stored.width,
            height: stored.height,
            variants,
            collections: normalize_collections(&stored.collections),
        })
    }

    fn holds(&self, variant_id: u64) -> bool {
        self.variants.iter().any(|v| v.id == variant_id)
    }
}

pub struct NewToken<'a> {
    pub image_id: &'a [u8],
    pub name: &'a str,
    pub estimated_name: &'a str,
    pub width: f64,
    pub height: f64,
    pub transform: &'a [f64],
    pub collections: &'a [String],
}

struct PlayerEntry {
    player: Player,
    session_id: Vec<u8>,
    connection_id: u64,
    disconnected: bool,
}

#[derive(Default)]
struct Dirty {
    room: bool,
    maps: HashSet<[u8; 32]>,
    scenes: HashSet<u64>,
    tokens: HashSet<u64>,
}

impl Dirty {
    fn is_empty(&self) -> bool {
        !self.room && self.maps.is_empty() && self.scenes.is_empty() && self.tokens.is_empty()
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
    players: Vec<PlayerEntry>,
    seq: u64,
    dirty: Dirty,
}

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
            players: Vec::new(),
            seq: 0,
            dirty: Dirty::default(),
        }
    }
}

impl State {
    fn restore(
        saved: Saved,
        map_files: Vec<[u8; 32]>,
        token_files: Vec<[u8; 32]>,
    ) -> (Self, Vec<[u8; 32]>) {
        let mut state = Self::default();
        let mut stored: HashMap<[u8; 32], MapEntry> = saved
            .maps
            .into_iter()
            .map(|(id, map)| {
                let grid = map.grid.as_ref().and_then(Grid::from_proto);
                let estimated_transform = (!map.estimated_transform.is_empty())
                    .then(|| parse_transform(&map.estimated_transform))
                    .flatten();
                let estimated_confidence = estimated_transform.and(
                    map.estimated_confidence
                        .filter(|c| c.is_finite() && (0.0..=1.0).contains(c)),
                );
                let entry = MapEntry {
                    name: map.name,
                    grid: grid.unwrap_or_default(),
                    estimated_transform,
                    estimated_confidence,
                    grid_edited: map.grid_edited,
                    collections: normalize_collections(&map.collections),
                };
                (id, entry)
            })
            .collect();
        for id in map_files {
            let map = stored.remove(&id).unwrap_or_else(|| {
                state.dirty.maps.insert(id);
                MapEntry {
                    name: String::new(),
                    grid: Grid::default(),
                    estimated_transform: None,
                    estimated_confidence: None,
                    grid_edited: false,
                    collections: Vec::new(),
                }
            });
            state.maps.insert(id, map);
        }
        state.dirty.maps.extend(stored.into_keys());
        state.scenes = saved
            .scenes
            .into_iter()
            .filter_map(|(id, scene)| {
                Some(SceneEntry {
                    id,
                    map_id: scene.map_id.try_into().ok()?,
                    name: scene.name,
                    placed: scene.placed,
                    grid: scene.grid.as_ref().and_then(Grid::from_proto),
                    collections: normalize_collections(&scene.collections),
                    fog_filled: scene.fog_filled,
                    fog_strokes: scene.fog_strokes,
                })
            })
            .collect();
        state.tokens = saved
            .tokens
            .into_iter()
            .filter_map(|(id, token)| TokenEntry::from_stored(id, token))
            .collect();
        let mut unused = Vec::new();
        for id in token_files {
            if state.image_has_token(&id) {
                state.token_images.insert(id);
            } else {
                unused.push(id);
            }
        }
        let room = saved.room.unwrap_or_default();
        let after = |ids: &mut dyn Iterator<Item = u64>| ids.max().map_or(1, |id| id + 1);
        state.next_scene = room
            .next_scene
            .max(after(&mut state.scenes.iter().map(|s| s.id)));
        state.next_token = room
            .next_token
            .max(after(&mut state.tokens.iter().map(|t| t.id)));
        state.next_variant = room.next_variant.max(after(
            &mut state
                .tokens
                .iter()
                .flat_map(|t| t.variants.iter().map(|v| v.id)),
        ));
        state.next_placed = room.next_placed.max(after(
            &mut state
                .scenes
                .iter()
                .flat_map(|s| s.placed.iter().map(|p| p.id)),
        ));
        state.next_fog_stroke = room.next_fog_stroke.max(after(
            &mut state
                .scenes
                .iter()
                .flat_map(|s| s.fog_strokes.iter().map(|st| st.id)),
        ));
        state.current = Some(room.current_scene).filter(|&id| state.has_scene(id));
        (state, unused)
    }

    fn has_scene(&self, id: u64) -> bool {
        self.scenes.iter().any(|s| s.id == id)
    }

    fn take_batch(&mut self) -> Option<Batch> {
        let dirty = mem::take(&mut self.dirty);
        if dirty.is_empty() {
            return None;
        }
        Some(Batch {
            room: StoredRoom {
                version: store::VERSION,
                current_scene: self.current.unwrap_or(0),
                next_scene: self.next_scene,
                next_token: self.next_token,
                next_variant: self.next_variant,
                next_placed: self.next_placed,
                next_fog_stroke: self.next_fog_stroke,
            },
            maps: dirty
                .maps
                .into_iter()
                .map(|id| {
                    let map = self.maps.get(&id).map(|map| StoredMap {
                        grid: Some(map.grid.to_proto()),
                        name: map.name.clone(),
                        estimated_transform: map
                            .estimated_transform
                            .map(|t| t.to_vec())
                            .unwrap_or_default(),
                        estimated_confidence: map.estimated_confidence,
                        grid_edited: map.grid_edited,
                        collections: map.collections.clone(),
                    });
                    (id, map)
                })
                .collect(),
            scenes: dirty
                .scenes
                .into_iter()
                .map(|id| {
                    let scene = self
                        .scenes
                        .iter()
                        .find(|s| s.id == id)
                        .map(|s| StoredScene {
                            map_id: s.map_id.to_vec(),
                            name: s.name.clone(),
                            placed: s.placed.clone(),
                            grid: s.grid.as_ref().map(Grid::to_proto),
                            collections: s.collections.clone(),
                            fog_filled: s.fog_filled,
                            fog_strokes: s.fog_strokes.clone(),
                        });
                    (id, scene)
                })
                .collect(),
            tokens: dirty
                .tokens
                .into_iter()
                .map(|id| {
                    let token = self.tokens.iter().find(|t| t.id == id);
                    (id, token.map(TokenEntry::to_stored))
                })
                .collect(),
        })
    }

    fn mark_unsaved(&mut self, batch: &Batch) {
        self.dirty.room = true;
        self.dirty.maps.extend(batch.maps.iter().map(|(id, _)| *id));
        self.dirty
            .scenes
            .extend(batch.scenes.iter().map(|(id, _)| *id));
        self.dirty
            .tokens
            .extend(batch.tokens.iter().map(|(id, _)| *id));
    }

    fn drop_placements(&mut self, keep: impl Fn(&PlacedToken) -> bool) {
        for scene in &mut self.scenes {
            let count = scene.placed.len();
            scene.placed.retain(&keep);
            if scene.placed.len() != count {
                self.dirty.scenes.insert(scene.id);
            }
        }
    }
}

impl State {
    fn scene(&self, entry: &SceneEntry) -> Option<Scene> {
        let map_grid = &self.maps.get(&entry.map_id)?.grid;
        let grid = entry.grid.as_ref().unwrap_or(map_grid);
        Some(Scene {
            id: entry.id,
            map: Some(MapRef {
                id: entry.map_id.to_vec(),
            }),
            grid: Some(grid.to_proto()),
            grid_override: entry.grid.is_some(),
            name: entry.name.clone(),
            placed: entry.placed.clone(),
            collections: entry.collections.clone(),
            fog_filled: entry.fog_filled,
            fog_strokes: entry.fog_strokes.clone(),
        })
    }

    fn new_scene(&mut self, id: [u8; 32], name: String) -> u64 {
        let scene = self.next_scene;
        self.next_scene += 1;
        self.dirty.room = true;
        self.dirty.scenes.insert(scene);
        self.scenes.push(SceneEntry {
            id: scene,
            map_id: id,
            name,
            placed: Vec::new(),
            grid: None,
            collections: Vec::new(),
            fog_filled: false,
            fog_strokes: Vec::new(),
        });
        scene
    }

    fn image_has_token(&self, image_id: &[u8; 32]) -> bool {
        self.tokens
            .iter()
            .any(|t| t.variants.iter().any(|v| &v.image_id == image_id))
    }

    fn new_variant(&mut self, image_id: [u8; 32], transform: [f64; 9]) -> VariantEntry {
        let id = self.next_variant;
        self.next_variant += 1;
        self.dirty.room = true;
        VariantEntry {
            id,
            image_id,
            transform,
        }
    }

    fn usable_image(&self, image_id: &[u8]) -> Option<[u8; 32]> {
        let image_id = <[u8; 32]>::try_from(image_id).ok()?;
        let usable = self.token_images.contains(&image_id) && !self.image_has_token(&image_id);
        usable.then_some(image_id)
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

impl State {
    fn create_scene(
        &mut self,
        map_id: &[u8],
        grid: Option<&proto::Grid>,
        current: bool,
        name: &str,
    ) -> Vec<Event> {
        let grid = match grid.map(Grid::from_proto) {
            Some(None) => return Vec::new(),
            Some(Some(grid)) => Some(grid),
            None => None,
        };
        let Some(name) = clean_asset_name(name) else {
            return Vec::new();
        };
        let Ok(id) = <[u8; 32]>::try_from(map_id) else {
            return Vec::new();
        };
        let Some(stored) = self.maps.get_mut(&id) else {
            return Vec::new();
        };
        let mut events = Vec::new();
        if let Some(grid) = grid
            && stored.apply_grid(grid.clone())
        {
            self.dirty.maps.insert(id);
            events.push(Event::to_all(Body::GridChanged(GridChanged {
                map_id: id.to_vec(),
                grid: Some(grid.to_proto()),
                scene_id: None,
                grid_override: false,
            })));
        }
        let scene_id = self.new_scene(id, name);
        let entry = self.scenes.last();
        if let Some(scene) = entry.and_then(|entry| self.scene(entry)) {
            events.push(Event::to_all(Body::SceneAdded(SceneAdded {
                scene: Some(scene),
            })));
        }
        if current {
            self.current = Some(scene_id);
            self.dirty.room = true;
            events.push(Event::to_all(Body::SceneChanged(SceneChanged { scene_id })));
        }
        events
    }

    fn create_token(&mut self, new: &NewToken) -> Vec<Event> {
        let Some(name) = clean_asset_name(new.name) else {
            return Vec::new();
        };
        let Some(transform) = parse_transform(new.transform) else {
            return Vec::new();
        };
        if !positive(new.width) || !positive(new.height) {
            return Vec::new();
        }
        let Some(image_id) = self.usable_image(new.image_id) else {
            return Vec::new();
        };
        let estimated_name = clean_asset_name(new.estimated_name).filter(|s| !s.is_empty());
        let name_edited = estimated_name.as_ref().is_some_and(|est| est != &name);
        let variant = self.new_variant(image_id, transform);
        let token = TokenEntry {
            id: self.next_token,
            name,
            estimated_name,
            name_edited,
            width: new.width,
            height: new.height,
            variants: vec![variant],
            collections: normalize_collections(new.collections),
        };
        self.next_token += 1;
        self.dirty.room = true;
        self.dirty.tokens.insert(token.id);
        let added = token.to_proto();
        self.tokens.push(token);
        vec![Event::to_all(Body::TokenAdded(TokenAdded {
            token: Some(added),
        }))]
    }

    fn size_token(&mut self, size: &SizeToken) -> Vec<Event> {
        let Some(fits) = size
            .fits
            .iter()
            .map(|fit| Some((fit.variant_id, parse_transform(&fit.transform)?)))
            .collect::<Option<Vec<_>>>()
        else {
            return Vec::new();
        };
        if !positive(size.width) || !positive(size.height) {
            return Vec::new();
        }
        let Some(token) = self.tokens.iter_mut().find(|t| t.id == size.token_id) else {
            return Vec::new();
        };
        let mut changed = token.width != size.width || token.height != size.height;
        token.width = size.width;
        token.height = size.height;
        for (variant_id, transform) in fits {
            if let Some(variant) = token.variants.iter_mut().find(|v| v.id == variant_id)
                && variant.transform != transform
            {
                variant.transform = transform;
                changed = true;
            }
        }
        if !changed {
            return Vec::new();
        }
        self.dirty.tokens.insert(token.id);
        vec![Event::to_all(Body::TokenChanged(TokenChanged {
            token: Some(token.to_proto()),
        }))]
    }

    fn set_token_collections(&mut self, token_ids: &[u64], collections: &[String]) -> Vec<Event> {
        let normalized = normalize_collections(collections);
        let mut events = Vec::new();
        for token in &mut self.tokens {
            if token_ids.contains(&token.id) && token.collections != normalized {
                token.collections = normalized.clone();
                self.dirty.tokens.insert(token.id);
                events.push(Event::to_all(Body::TokenChanged(TokenChanged {
                    token: Some(token.to_proto()),
                })));
            }
        }
        events
    }

    fn set_scene_collections(&mut self, scene_id: u64, collections: &[String]) -> Vec<Event> {
        let normalized = normalize_collections(collections);
        let Some(scene) = self.scenes.iter_mut().find(|s| s.id == scene_id) else {
            return Vec::new();
        };
        if scene.collections == normalized {
            return Vec::new();
        }
        scene.collections = normalized.clone();
        self.dirty.scenes.insert(scene_id);
        vec![Event::to_all(Body::SceneCollectionsChanged(
            SceneCollectionsChanged {
                scene_id,
                collections: normalized,
            },
        ))]
    }

    fn set_map_collections(&mut self, map_id: &[u8], collections: &[String]) -> Vec<Event> {
        let Ok(id) = <[u8; 32]>::try_from(map_id) else {
            return Vec::new();
        };
        let normalized = normalize_collections(collections);
        let Some(map) = self.maps.get_mut(&id) else {
            return Vec::new();
        };
        if map.collections == normalized {
            return Vec::new();
        }
        map.collections = normalized.clone();
        self.dirty.maps.insert(id);
        vec![Event::to_all(Body::MapCollectionsChanged(
            MapCollectionsChanged {
                map_id: id.to_vec(),
                collections: normalized,
            },
        ))]
    }

    fn rename_token(&mut self, token_id: u64, raw_name: &str) -> Vec<Event> {
        let Some(name) = clean_asset_name(raw_name) else {
            return Vec::new();
        };
        let Some(token) = self.tokens.iter_mut().find(|t| t.id == token_id) else {
            return Vec::new();
        };
        if token.name == name {
            return Vec::new();
        }
        token.name = name;
        token.name_edited = true;
        self.dirty.tokens.insert(token.id);
        vec![Event::to_all(Body::TokenChanged(TokenChanged {
            token: Some(token.to_proto()),
        }))]
    }

    fn add_variants(&mut self, token_id: u64, new: &[NewVariant]) -> Vec<Event> {
        if !self.tokens.iter().any(|t| t.id == token_id) {
            return Vec::new();
        }
        let mut added: Vec<VariantEntry> = Vec::new();
        for variant in new {
            let Some(transform) = parse_transform(&variant.transform) else {
                continue;
            };
            let Some(image_id) = self.usable_image(&variant.image_id) else {
                continue;
            };
            if added.iter().any(|v| v.image_id == image_id) {
                continue;
            }
            added.push(self.new_variant(image_id, transform));
        }
        let Some(token) = self.tokens.iter_mut().find(|t| t.id == token_id) else {
            return Vec::new();
        };
        if added.is_empty() {
            return Vec::new();
        }
        token.variants.extend(added);
        self.dirty.tokens.insert(token_id);
        vec![Event::to_all(Body::TokenChanged(TokenChanged {
            token: Some(token.to_proto()),
        }))]
    }

    fn remove_variant(&mut self, token_id: u64, variant_id: u64) -> Vec<Event> {
        let Some(token) = self.tokens.iter_mut().find(|t| t.id == token_id) else {
            return Vec::new();
        };
        let Some(index) = token.variants.iter().position(|v| v.id == variant_id) else {
            return Vec::new();
        };
        if token.variants.len() == 1 {
            return Vec::new();
        }
        let variant = token.variants.remove(index);
        let changed = token.to_proto();
        self.token_images.remove(&variant.image_id);
        self.dirty.tokens.insert(token_id);
        self.drop_placements(|p| p.variant_id != variant_id);
        vec![Event::to_all(Body::TokenChanged(TokenChanged {
            token: Some(changed),
        }))]
    }

    fn delete_token(&mut self, token_id: u64) -> Vec<Event> {
        let Some(index) = self.tokens.iter().position(|t| t.id == token_id) else {
            return Vec::new();
        };
        let token = self.tokens.remove(index);
        for variant in &token.variants {
            self.token_images.remove(&variant.image_id);
        }
        self.dirty.tokens.insert(token_id);
        self.drop_placements(|p| p.token_id != token_id);
        vec![Event::to_all(Body::TokenDeleted(TokenDeleted { token_id }))]
    }

    fn delete_scene(&mut self, scene_id: u64) -> Vec<Event> {
        let Some(index) = self.scenes.iter().position(|s| s.id == scene_id) else {
            return Vec::new();
        };
        self.scenes.remove(index);
        self.dirty.scenes.insert(scene_id);
        if self.current == Some(scene_id) {
            self.current = None;
            self.dirty.room = true;
        }
        vec![Event::to_all(Body::SceneDeleted(SceneDeleted { scene_id }))]
    }

    #[cfg(test)]
    fn add_map(&mut self, id: [u8; 32], name: &str) -> Vec<Event> {
        self.add_map_with_transform(id, name, None)
    }

    fn add_map_with_transform(
        &mut self,
        id: [u8; 32],
        name: &str,
        estimate: Option<GridEstimate>,
    ) -> Vec<Event> {
        let Entry::Vacant(entry) = self.maps.entry(id) else {
            return Vec::new();
        };
        let (estimated_transform, estimated_confidence) = match estimate {
            Some(est) => match parse_transform(&est.transform) {
                Some(t) => (
                    Some(t),
                    est.confidence
                        .is_finite()
                        .then(|| est.confidence.clamp(0.0, 1.0)),
                ),
                None => (None, None),
            },
            None => (None, None),
        };
        let mut grid = Grid::default();
        if let Some(t) = estimated_transform {
            grid.transform = t;
        }
        let map = entry.insert(MapEntry {
            name: clean_asset_name(name).unwrap_or_default(),
            grid,
            estimated_transform,
            estimated_confidence,
            grid_edited: false,
            collections: Vec::new(),
        });
        let added = map.to_proto(&id);
        self.dirty.maps.insert(id);
        vec![Event::to_all(Body::MapAdded(MapAdded { map: Some(added) }))]
    }

    fn delete_map(&mut self, map_id: &[u8]) -> Vec<Event> {
        let Ok(id) = <[u8; 32]>::try_from(map_id) else {
            return Vec::new();
        };
        if self.maps.remove(&id).is_none() {
            return Vec::new();
        }
        self.dirty.maps.insert(id);
        let scenes: Vec<u64> = self
            .scenes
            .iter()
            .filter(|s| s.map_id == id)
            .map(|s| s.id)
            .collect();
        let mut events = Vec::new();
        for scene_id in scenes {
            events.extend(self.delete_scene(scene_id));
        }
        events.push(Event::to_all(Body::MapDeleted(MapDeleted {
            map_id: id.to_vec(),
        })));
        events
    }

    fn place_token(&mut self, place: &PlaceToken) -> Vec<Event> {
        let PlaceToken {
            scene_id,
            token_id,
            x,
            y,
            request_id,
            restore_id,
            variant_id,
            hidden,
        } = *place;
        if !x.is_finite() || !y.is_finite() {
            return Vec::new();
        }
        if self.current != Some(scene_id)
            || !self
                .tokens
                .iter()
                .any(|t| t.id == token_id && t.holds(variant_id))
        {
            return Vec::new();
        }
        let restoring = restore_id != 0;
        if restoring
            && (restore_id >= self.next_placed
                || self
                    .scenes
                    .iter()
                    .any(|s| s.placed.iter().any(|p| p.id == restore_id)))
        {
            return Vec::new();
        }
        let placed = PlacedToken {
            id: if restoring {
                restore_id
            } else {
                self.next_placed
            },
            token_id,
            x,
            y,
            variant_id,
            hidden: restoring && hidden,
        };
        let Some(scene) = self.scenes.iter_mut().find(|s| s.id == scene_id) else {
            return Vec::new();
        };
        scene.placed.push(placed);
        self.dirty.scenes.insert(scene_id);
        if !restoring {
            self.next_placed += 1;
            self.dirty.room = true;
        }
        vec![Event::to_all(Body::TokenPlaced(TokenPlaced {
            scene_id,
            placed: Some(placed),
            request_id,
        }))]
    }

    fn remove_token(&mut self, scene_id: u64, placed_id: u64) -> Vec<Event> {
        if self.current != Some(scene_id) {
            return Vec::new();
        }
        let Some(scene) = self.scenes.iter_mut().find(|s| s.id == scene_id) else {
            return Vec::new();
        };
        let count = scene.placed.len();
        scene.placed.retain(|p| p.id != placed_id);
        if scene.placed.len() == count {
            return Vec::new();
        }
        self.dirty.scenes.insert(scene_id);
        vec![Event::to_all(Body::TokenRemoved(TokenRemoved {
            scene_id,
            placed_id,
        }))]
    }

    fn move_tokens(&mut self, scene_id: u64, moves: &[Move]) -> Vec<Event> {
        if self.current != Some(scene_id) {
            return Vec::new();
        }
        let Some(scene) = self.scenes.iter_mut().find(|s| s.id == scene_id) else {
            return Vec::new();
        };
        let mut moved = Vec::new();
        for &mv in moves {
            if !mv.x.is_finite() || !mv.y.is_finite() {
                continue;
            }
            let Some(placed) = scene.placed.iter_mut().find(|p| p.id == mv.placed_id) else {
                continue;
            };
            placed.x = mv.x;
            placed.y = mv.y;
            moved.push(mv);
        }
        if moved.is_empty() {
            return Vec::new();
        }
        self.dirty.scenes.insert(scene_id);
        vec![Event::to_all(Body::TokensMoved(TokensMoved {
            scene_id,
            moves: moved,
        }))]
    }

    fn set_tokens_hidden(&mut self, scene_id: u64, placed_ids: &[u64], hidden: bool) -> Vec<Event> {
        if self.current != Some(scene_id) {
            return Vec::new();
        }
        let Some(scene) = self.scenes.iter_mut().find(|s| s.id == scene_id) else {
            return Vec::new();
        };
        let mut changed = Vec::new();
        let mut seen = HashSet::new();
        for &placed_id in placed_ids {
            if !seen.insert(placed_id) {
                continue;
            }
            let Some(placed) = scene.placed.iter_mut().find(|p| p.id == placed_id) else {
                continue;
            };
            if placed.hidden == hidden {
                continue;
            }
            placed.hidden = hidden;
            changed.push(placed_id);
        }
        if changed.is_empty() {
            return Vec::new();
        }
        self.dirty.scenes.insert(scene_id);
        vec![Event::to_all(Body::TokensHiddenChanged(
            TokensHiddenChanged {
                scene_id,
                placed_ids: changed,
                hidden,
            },
        ))]
    }

    fn add_fog_stroke(&mut self, add: &AddFogStroke) -> Vec<Event> {
        if self.current != Some(add.scene_id) || !valid_stroke_geom(add.radius, &add.points) {
            return Vec::new();
        }
        let restoring = add.restore_id != 0;
        if restoring
            && (add.restore_id >= self.next_fog_stroke
                || self
                    .scenes
                    .iter()
                    .any(|s| s.fog_strokes.iter().any(|st| st.id == add.restore_id)))
        {
            return Vec::new();
        }
        let stroke = FogStroke {
            id: if restoring {
                add.restore_id
            } else {
                self.next_fog_stroke
            },
            reveal: add.reveal,
            radius: add.radius,
            points: add.points.clone(),
        };
        let Some(scene) = self.scenes.iter_mut().find(|s| s.id == add.scene_id) else {
            return Vec::new();
        };
        scene.fog_strokes.push(stroke.clone());
        self.dirty.scenes.insert(add.scene_id);
        if !restoring {
            self.next_fog_stroke += 1;
            self.dirty.room = true;
        }
        vec![Event::to_all(Body::FogStrokeAdded(FogStrokeAdded {
            scene_id: add.scene_id,
            stroke: Some(stroke),
            request_id: add.request_id,
        }))]
    }

    fn remove_fog_stroke(&mut self, scene_id: u64, stroke_id: u64) -> Vec<Event> {
        if self.current != Some(scene_id) {
            return Vec::new();
        }
        let Some(scene) = self.scenes.iter_mut().find(|s| s.id == scene_id) else {
            return Vec::new();
        };
        let count = scene.fog_strokes.len();
        scene.fog_strokes.retain(|st| st.id != stroke_id);
        if scene.fog_strokes.len() == count {
            return Vec::new();
        }
        self.dirty.scenes.insert(scene_id);
        vec![Event::to_all(Body::FogStrokeRemoved(FogStrokeRemoved {
            scene_id,
            stroke_id,
        }))]
    }

    fn reset_fog(&mut self, reset: &ResetFog) -> Vec<Event> {
        if self.current != Some(reset.scene_id) {
            return Vec::new();
        }
        let mut seen = HashSet::new();
        for st in &reset.restore_strokes {
            if st.id == 0
                || st.id >= self.next_fog_stroke
                || !seen.insert(st.id)
                || !valid_stroke_geom(st.radius, &st.points)
            {
                return Vec::new();
            }
        }
        if !seen.is_empty()
            && self
                .scenes
                .iter()
                .filter(|s| s.id != reset.scene_id)
                .any(|s| s.fog_strokes.iter().any(|st| seen.contains(&st.id)))
        {
            return Vec::new();
        }
        let Some(scene) = self.scenes.iter_mut().find(|s| s.id == reset.scene_id) else {
            return Vec::new();
        };
        if scene.fog_filled == reset.fog_filled && scene.fog_strokes == reset.restore_strokes {
            return Vec::new();
        }
        scene.fog_filled = reset.fog_filled;
        scene.fog_strokes = reset.restore_strokes.clone();
        self.dirty.scenes.insert(reset.scene_id);
        vec![Event::to_all(Body::FogReset(FogReset {
            scene_id: reset.scene_id,
            fog_filled: scene.fog_filled,
            strokes: scene.fog_strokes.clone(),
        }))]
    }

    fn set_current_scene(&mut self, scene_id: u64) -> Vec<Event> {
        if self.current == Some(scene_id) || !self.has_scene(scene_id) {
            return Vec::new();
        }
        self.current = Some(scene_id);
        self.dirty.room = true;
        vec![Event::to_all(Body::SceneChanged(SceneChanged { scene_id }))]
    }

    fn join(&mut self, id: u64, name: &str, session_id: &[u8]) -> Option<Vec<Event>> {
        let name = clean_name(name)?;
        let existing = self.players.iter_mut().find(|entry| {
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
                self.players.push(PlayerEntry {
                    player: player.clone(),
                    session_id: session_id.to_vec(),
                    connection_id: id,
                    disconnected: false,
                });
                Some(player)
            }
        };
        Some(
            joined
                .map(|player| {
                    Event::to_others(
                        id,
                        Body::PlayerJoined(PlayerJoined {
                            player: Some(player),
                        }),
                    )
                })
                .into_iter()
                .collect(),
        )
    }

    fn set_grid(&mut self, map_id: &[u8], grid: &proto::Grid) -> Vec<Event> {
        let Some(grid) = Grid::from_proto(grid) else {
            return Vec::new();
        };
        let Ok(id) = <[u8; 32]>::try_from(map_id) else {
            return Vec::new();
        };
        let Some(stored) = self.maps.get_mut(&id) else {
            return Vec::new();
        };
        if !stored.apply_grid(grid.clone()) {
            return Vec::new();
        }
        self.dirty.maps.insert(id);
        vec![Event::to_all(Body::GridChanged(GridChanged {
            map_id: map_id.to_vec(),
            grid: Some(grid.to_proto()),
            scene_id: None,
            grid_override: false,
        }))]
    }

    fn set_scene_grid(&mut self, scene_id: u64, grid: Option<&proto::Grid>) -> Vec<Event> {
        match grid {
            Some(grid) => {
                let Some(grid) = Grid::from_proto(grid) else {
                    return Vec::new();
                };
                let Some(scene) = self.scenes.iter_mut().find(|s| s.id == scene_id) else {
                    return Vec::new();
                };
                if scene.grid.as_ref() == Some(&grid) {
                    return Vec::new();
                }
                let map_id = scene.map_id;
                scene.grid = Some(grid.clone());
                self.dirty.scenes.insert(scene_id);
                vec![Event::to_all(Body::GridChanged(GridChanged {
                    map_id: map_id.to_vec(),
                    grid: Some(grid.to_proto()),
                    scene_id: Some(scene_id),
                    grid_override: true,
                }))]
            }
            None => {
                let Some(scene) = self.scenes.iter().find(|s| s.id == scene_id) else {
                    return Vec::new();
                };
                if scene.grid.is_none() {
                    return Vec::new();
                }
                let map_id = scene.map_id;
                let Some(map_grid) = self.maps.get(&map_id).map(|m| m.grid.to_proto()) else {
                    return Vec::new();
                };
                if let Some(scene) = self.scenes.iter_mut().find(|s| s.id == scene_id) {
                    scene.grid = None;
                }
                self.dirty.scenes.insert(scene_id);
                vec![Event::to_all(Body::GridChanged(GridChanged {
                    map_id: map_id.to_vec(),
                    grid: Some(map_grid),
                    scene_id: Some(scene_id),
                    grid_override: false,
                }))]
            }
        }
    }

    fn disconnect(&mut self, id: u64) -> bool {
        let Some(entry) = self.players.iter_mut().find(|p| p.connection_id == id) else {
            return false;
        };
        entry.disconnected = true;
        true
    }

    fn expire_leave(&mut self, id: u64) -> Vec<Event> {
        let Some(index) = self
            .players
            .iter()
            .position(|p| p.connection_id == id && p.disconnected)
        else {
            return Vec::new();
        };
        let removed = self.players.remove(index);
        vec![Event::to_all(Body::PlayerLeft(PlayerLeft {
            id: removed.player.id,
        }))]
    }
    fn pull(&self, id: u64, pull: &Pull) -> Vec<Event> {
        if !pull.x.is_finite()
            || !pull.y.is_finite()
            || !pull.scale.is_finite()
            || pull.scale <= 0.0
        {
            return Vec::new();
        }
        let target = match pull.target_player_id {
            None => Target::Except(id),
            Some(player_id) => {
                let Some(player) = self
                    .players
                    .iter()
                    .find(|p| p.player.id == player_id && !p.disconnected)
                else {
                    return Vec::new();
                };
                if player.connection_id == id {
                    return Vec::new();
                }
                Target::Only(player.connection_id)
            }
        };
        vec![Event::fleeting(
            target,
            Body::Pull(Pull {
                x: pull.x,
                y: pull.y,
                scale: pull.scale,
                target_player_id: None,
            }),
        )]
    }
}

fn ripple(id: u64, x: f64, y: f64) -> Vec<Event> {
    if !x.is_finite() || !y.is_finite() {
        return Vec::new();
    }
    vec![Event::fleeting(
        Target::Except(id),
        Body::Ripple(Ripple { x, y }),
    )]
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
        let (state, unused) = State::restore(saved, map_files, token_files);
        for id in &unused {
            images.remove(Kind::Token, id).map_err(OpenError::Images)?;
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

fn clean_name(raw: &str) -> Option<String> {
    let name = raw.trim();
    let fits = !name.is_empty() && name.chars().count() <= MAX_NAME_CHARS;
    fits.then(|| name.to_owned())
}

fn clean_asset_name(raw: &str) -> Option<String> {
    let name = raw.trim();
    (name.chars().count() <= MAX_ASSET_NAME_CHARS).then(|| name.to_owned())
}

fn normalize_collections(raw: &[String]) -> Vec<String> {
    let mut tags = BTreeMap::new();
    for tag in raw {
        let trimmed = tag.trim();
        if trimmed.is_empty() || trimmed.chars().count() > MAX_ASSET_NAME_CHARS {
            continue;
        }
        tags.entry(trimmed.to_lowercase())
            .or_insert_with(|| trimmed.to_owned());
    }
    tags.into_values().collect()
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
mod tests {
    use super::*;

    const MAP: [u8; 32] = [1; 32];
    const IMAGE: [u8; 32] = [2; 32];

    fn state_with_a_placed_token() -> State {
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

    fn bodies(events: Vec<Event>) -> Vec<(Option<u64>, Body)> {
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

    fn targets(events: Vec<Event>) -> Vec<(Target, Body)> {
        events.into_iter().map(|e| (e.target, e.body)).collect()
    }

    #[test]
    fn a_new_current_scene_is_added_then_made_current() {
        let mut state = State::default();
        state.add_map(MAP, "Town map");
        let events = bodies(state.create_scene(&MAP, None, true, " Town "));
        let [
            (None, Body::SceneAdded(added)),
            (None, Body::SceneChanged(changed)),
        ] = &events[..]
        else {
            panic!("unexpected events");
        };
        assert_eq!(added.scene.as_ref().map(|s| s.name.as_str()), Some("Town"));
        assert_eq!(changed.scene_id, 1);
        assert_eq!(state.current, Some(1));
    }

    #[test]
    fn every_scene_made_from_a_map_is_a_new_one() {
        let mut state = State::default();
        state.add_map(MAP, "Squares");
        state.create_scene(&MAP, None, true, "First");
        let events = bodies(state.create_scene(&MAP, None, true, "Second"));
        let [
            (None, Body::SceneAdded(added)),
            (None, Body::SceneChanged(SceneChanged { scene_id: 2 })),
        ] = &events[..]
        else {
            panic!("unexpected events");
        };
        assert_eq!(
            added.scene.as_ref().map(|s| s.name.as_str()),
            Some("Second")
        );
        assert_eq!(state.scenes.len(), 2);
    }

    #[test]
    fn a_new_map_is_added_for_everyone_once() {
        let mut state = State::default();
        let events = bodies(state.add_map(MAP, " Squares "));
        let [(None, Body::MapAdded(added))] = &events[..] else {
            panic!("unexpected events");
        };
        let map = added.map.as_ref().unwrap();
        assert_eq!(
            (map.id.as_slice(), map.name.as_str()),
            (&MAP[..], "Squares")
        );
        assert!(state.add_map(MAP, "Other").is_empty());
        assert_eq!(state.maps[&MAP].name, "Squares");
        assert!(state.add_map([9; 32], &"x".repeat(65)).len() == 1);
        assert_eq!(state.maps[&[9; 32]].name, "");
    }

    #[test]
    fn deleting_a_map_deletes_every_scene_on_it() {
        let mut state = state_with_a_placed_token();
        state.add_map([9; 32], "");
        state.create_scene(&[9; 32], None, false, "Elsewhere");
        state.create_scene(&MAP, None, false, "Again");
        state.take_batch();
        let events = bodies(state.delete_map(&MAP));
        let [
            (None, Body::SceneDeleted(SceneDeleted { scene_id: 1 })),
            (None, Body::SceneDeleted(SceneDeleted { scene_id: 3 })),
            (None, Body::MapDeleted(deleted)),
        ] = &events[..]
        else {
            panic!("unexpected events");
        };
        assert_eq!(deleted.map_id, MAP);
        assert_eq!(state.current, None);
        assert_eq!(state.scenes.iter().map(|s| s.id).collect::<Vec<_>>(), [2]);
        assert!(!state.maps.contains_key(&MAP));
        let batch = state.take_batch().unwrap();
        assert_eq!(batch.maps, vec![(MAP, None)]);
        assert!(state.delete_map(&MAP).is_empty());
    }

    #[test]
    fn any_maps_grid_can_be_set() {
        let mut state = State::default();
        state.add_map(MAP, "");
        let squares = Grid {
            distance: 10.0,
            ..Grid::default()
        };
        assert_eq!(state.set_grid(&MAP, &squares.to_proto()).len(), 1);
    }

    #[test]
    fn scenes_for_maps_the_room_does_not_hold_change_nothing() {
        let mut state = State::default();
        assert!(state.create_scene(&MAP, None, true, "Town").is_empty());
        assert!(state.scenes.is_empty());
        assert_eq!(state.current, None);
    }

    #[test]
    fn a_group_move_keeps_only_its_usable_moves() {
        let mut state = state_with_a_placed_token();
        let moves = [
            Move {
                placed_id: 1,
                x: 30.0,
                y: 40.0,
            },
            Move {
                placed_id: 9,
                x: 0.0,
                y: 0.0,
            },
            Move {
                placed_id: 1,
                x: f64::NAN,
                y: 0.0,
            },
        ];
        let events = bodies(state.move_tokens(1, &moves));
        let [(None, Body::TokensMoved(moved))] = &events[..] else {
            panic!("unexpected events");
        };
        assert_eq!(moved.moves, moves[..1]);
        let placed = state.scenes[0].placed[0];
        assert_eq!((placed.x, placed.y), (30.0, 40.0));
    }

    #[test]
    fn moves_on_a_scene_that_is_not_current_change_nothing() {
        let mut state = state_with_a_placed_token();
        state.current = None;
        let moves = [Move {
            placed_id: 1,
            x: 30.0,
            y: 40.0,
        }];
        assert!(state.move_tokens(1, &moves).is_empty());
        assert_eq!(state.scenes[0].placed[0].x, 10.0);
    }

    #[test]
    fn only_removed_placement_ids_can_be_restored() {
        let mut state = state_with_a_placed_token();
        let restore = |restore_id| PlaceToken {
            scene_id: 1,
            token_id: 1,
            x: 0.0,
            y: 0.0,
            request_id: 0,
            restore_id,
            variant_id: 1,
            hidden: false,
        };
        assert!(state.place_token(&restore(1)).is_empty());
        assert!(state.place_token(&restore(2)).is_empty());
        state.remove_token(1, 1);
        assert_eq!(state.place_token(&restore(1)).len(), 1);
        assert_eq!(state.scenes[0].placed[0].id, 1);
        assert_eq!(state.next_placed, 2);
    }

    #[test]
    fn deleting_a_token_drops_its_image_and_placements() {
        let mut state = state_with_a_placed_token();
        let events = bodies(state.delete_token(1));
        assert!(matches!(
            &events[..],
            [(None, Body::TokenDeleted(TokenDeleted { token_id: 1 }))]
        ));
        assert!(state.tokens.is_empty());
        assert!(state.token_images.is_empty());
        assert!(state.scenes[0].placed.is_empty());
    }

    const OTHER_IMAGE: [u8; 32] = [3; 32];

    fn new_variant(image_id: [u8; 32]) -> NewVariant {
        NewVariant {
            image_id: image_id.to_vec(),
            transform: Vec::new(),
        }
    }

    #[test]
    fn variants_need_an_unused_image_the_room_holds() {
        let mut state = state_with_a_placed_token();
        state.token_images.insert(OTHER_IMAGE);
        let unknown = new_variant([9; 32]);
        let taken = new_variant(IMAGE);
        let fresh = new_variant(OTHER_IMAGE);
        let events = bodies(state.add_variants(1, &[unknown, taken, fresh.clone(), fresh]));
        let [(None, Body::TokenChanged(changed))] = &events[..] else {
            panic!("unexpected events");
        };
        let variants = &changed.token.as_ref().unwrap().variants;
        assert_eq!(variants.iter().map(|v| v.id).collect::<Vec<_>>(), [1, 2]);
        assert_eq!(variants[1].image_id, OTHER_IMAGE);
        assert!(
            state
                .add_variants(1, &[new_variant(OTHER_IMAGE)])
                .is_empty()
        );
        assert!(
            state
                .add_variants(9, &[new_variant(OTHER_IMAGE)])
                .is_empty()
        );
    }

    #[test]
    fn placements_name_a_variant_of_their_token() {
        let mut state = state_with_a_placed_token();
        let place = |variant_id| PlaceToken {
            scene_id: 1,
            token_id: 1,
            x: 0.0,
            y: 0.0,
            request_id: 0,
            restore_id: 0,
            variant_id,
            hidden: false,
        };
        assert!(state.place_token(&place(0)).is_empty());
        assert!(state.place_token(&place(2)).is_empty());
        assert_eq!(state.place_token(&place(1)).len(), 1);
    }

    #[test]
    fn removing_a_variant_drops_its_image_and_placements_but_never_the_last() {
        let mut state = state_with_a_placed_token();
        assert!(state.remove_variant(1, 1).is_empty());
        state.token_images.insert(OTHER_IMAGE);
        state.add_variants(1, &[new_variant(OTHER_IMAGE)]);
        let events = bodies(state.remove_variant(1, 1));
        let [(None, Body::TokenChanged(changed))] = &events[..] else {
            panic!("unexpected events");
        };
        let variants = &changed.token.as_ref().unwrap().variants;
        assert_eq!(variants.iter().map(|v| v.id).collect::<Vec<_>>(), [2]);
        assert!(!state.token_images.contains(&IMAGE));
        assert!(state.scenes[0].placed.is_empty());
    }

    #[test]
    fn sizing_a_token_refits_only_the_named_variants() {
        let mut state = state_with_a_placed_token();
        state.token_images.insert(OTHER_IMAGE);
        state.add_variants(1, &[new_variant(OTHER_IMAGE)]);
        let doubled = vec![2.0, 0.0, 0.0, 0.0, 2.0, 0.0, 0.0, 0.0, 1.0];
        let size = |width, fits: Vec<proto::VariantFit>| SizeToken {
            token_id: 1,
            width,
            height: width,
            fits,
        };
        let fit = |variant_id, transform: &Vec<f64>| proto::VariantFit {
            variant_id,
            transform: transform.clone(),
        };
        assert!(state.size_token(&size(1.0, vec![])).is_empty());
        assert!(
            state
                .size_token(&size(2.0, vec![fit(2, &vec![0.0; 9])]))
                .is_empty()
        );
        assert_eq!(
            state.size_token(&size(2.0, vec![fit(2, &doubled)])).len(),
            1
        );
        let token = &state.tokens[0];
        assert_eq!(token.width, 2.0);
        assert_eq!(token.variants[0].transform, Grid::IDENTITY);
        assert_eq!(token.variants[1].transform.to_vec(), doubled);
    }

    #[test]
    fn deleting_a_token_drops_every_variant_image() {
        let mut state = state_with_a_placed_token();
        state.token_images.insert(OTHER_IMAGE);
        state.add_variants(1, &[new_variant(OTHER_IMAGE)]);
        state.delete_token(1);
        assert!(state.token_images.is_empty());
    }

    #[test]
    fn joining_tells_only_the_others_and_renaming_to_the_same_name_tells_no_one() {
        let mut state = State::default();
        assert!(state.join(1, "  ", b"tab").is_none());
        let events = bodies(state.join(1, "Ann", b"tab").unwrap_or_default());
        assert!(matches!(&events[..], [(Some(1), Body::PlayerJoined(_))]));
        assert!(state.join(2, "Ann", b"tab").unwrap_or_default().is_empty());
        assert_eq!(state.players[0].connection_id, 2);
    }

    #[test]
    fn deleting_a_scene_keeps_its_map_and_grid() {
        let mut state = state_with_a_placed_token();
        let squares = Grid {
            distance: 10.0,
            ..Grid::default()
        };
        state.set_grid(&MAP, &squares.to_proto());
        state.take_batch();
        state.delete_scene(1);
        assert!(state.scenes.is_empty());
        assert_eq!(state.current, None);
        assert!(state.maps.get(&MAP).map(|m| &m.grid) == Some(&squares));
        let batch = state.take_batch().unwrap();
        assert_eq!(batch.scenes, vec![(1, None)]);
        assert!(batch.maps.is_empty());
        assert_eq!(batch.room.current_scene, 0);
    }

    #[test]
    fn a_batch_holds_what_changed_since_the_last_one() {
        let mut state = state_with_a_placed_token();
        let first = state.take_batch().unwrap();
        assert_eq!(first.maps.len(), 1);
        assert_eq!(first.scenes.len(), 1);
        assert_eq!(first.tokens.len(), 1);
        assert_eq!((first.room.current_scene, first.room.next_placed), (1, 2));
        assert!(state.take_batch().is_none());

        state.delete_token(1);
        let second = state.take_batch().unwrap();
        assert_eq!(second.tokens, vec![(1, None)]);
        let [(1, Some(scene))] = &second.scenes[..] else {
            panic!("unexpected scenes");
        };
        assert!(scene.placed.is_empty());
    }

    #[test]
    fn a_failed_batch_is_saved_again() {
        let mut state = state_with_a_placed_token();
        let batch = state.take_batch().unwrap();
        state.mark_unsaved(&batch);
        let again = state.take_batch().unwrap();
        assert_eq!(again.scenes.len(), batch.scenes.len());
        assert_eq!(again.tokens.len(), batch.tokens.len());
    }

    #[test]
    fn a_restored_room_carries_on_where_it_was_saved() {
        let mut saved_state = state_with_a_placed_token();
        let batch = saved_state.take_batch().unwrap();
        let saved = Saved {
            room: Some(batch.room),
            maps: vec![(
                MAP,
                StoredMap {
                    grid: Some(Grid::default().to_proto()),
                    name: "Town map".to_owned(),
                    ..StoredMap::default()
                },
            )],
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
        };
        let (state, unused) = State::restore(saved, vec![MAP], vec![IMAGE, OTHER_IMAGE]);
        assert_eq!(unused, vec![OTHER_IMAGE]);
        assert_eq!(state.current, Some(1));
        assert_eq!(state.scenes[0].placed, saved_state.scenes[0].placed);
        assert_eq!(state.tokens[0].to_proto(), saved_state.tokens[0].to_proto());
        assert!(state.token_images.contains(&IMAGE));
        assert_eq!(state.maps[&MAP].name, "Town map");
        assert_eq!(
            (
                state.next_scene,
                state.next_token,
                state.next_variant,
                state.next_placed
            ),
            (2, 2, 2, 2)
        );
        assert!(state.dirty.is_empty());
    }

    #[test]
    fn grid_edited_tracks_human_transform_changes() {
        let estimate = GridEstimate {
            transform: [48.0, 0.0, 4.0, 0.0, 48.0, 6.0, 0.0, 0.0, 1.0],
            confidence: 0.72,
        };
        let corrected = [50.0, 0.0, 2.0, 0.0, 50.0, 3.0, 0.0, 0.0, 1.0];
        let mut state = State::default();
        state.add_map_with_transform(MAP, "Crypt", Some(estimate));

        // Toggling visibility without changing transform does not mark edited.
        let mut toggled = state.maps.get(&MAP).unwrap().grid.clone();
        toggled.show = true;
        state.set_grid(&MAP, &toggled.to_proto());
        assert!(!state.maps.get(&MAP).unwrap().grid_edited);
        assert_eq!(
            state.maps.get(&MAP).unwrap().estimated_transform,
            Some(estimate.transform)
        );
        assert_eq!(
            state.maps.get(&MAP).unwrap().estimated_confidence,
            Some(estimate.confidence)
        );

        // Changing transform marks edited while keeping the original estimate and confidence.
        let mut updated = toggled;
        updated.transform = corrected;
        state.set_grid(&MAP, &updated.to_proto());
        let entry = state.maps.get(&MAP).unwrap();
        assert!(entry.grid_edited);
        assert_eq!(entry.estimated_transform, Some(estimate.transform));
        assert_eq!(entry.estimated_confidence, Some(estimate.confidence));
        assert_eq!(entry.grid.transform, corrected);

        // A manual map (no machine estimate) also tracks transform edits,
        // without setting estimated_transform or estimated_confidence, and ignores show-only changes.
        let manual_id = [8; 32];
        state.add_map(manual_id, "Manual");
        let mut manual_toggled = state.maps.get(&manual_id).unwrap().grid.clone();
        manual_toggled.show = true;
        state.set_grid(&manual_id, &manual_toggled.to_proto());
        assert!(!state.maps.get(&manual_id).unwrap().grid_edited);

        let mut manual_grid = manual_toggled;
        manual_grid.transform = corrected;
        state.set_grid(&manual_id, &manual_grid.to_proto());
        let manual_entry = state.maps.get(&manual_id).unwrap();
        assert!(manual_entry.grid_edited);
        assert_eq!(manual_entry.estimated_transform, None);
        assert_eq!(manual_entry.estimated_confidence, None);

        // Round-trip through StoredMap preserves transforms, confidence, and grid_edited.
        let batch = state.take_batch().unwrap();
        let stored: HashMap<[u8; 32], StoredMap> = batch
            .maps
            .into_iter()
            .filter_map(|(id, map)| map.map(|m| (id, m)))
            .collect();
        assert!(stored[&MAP].grid_edited);
        assert_eq!(
            stored[&MAP].estimated_transform,
            estimate.transform.to_vec()
        );
        assert_eq!(stored[&MAP].estimated_confidence, Some(estimate.confidence));
        assert!(stored[&manual_id].grid_edited);
        assert!(stored[&manual_id].estimated_transform.is_empty());
        assert_eq!(stored[&manual_id].estimated_confidence, None);

        let (restored, _) = State::restore(
            Saved {
                room: Some(batch.room),
                maps: vec![
                    (MAP, stored[&MAP].clone()),
                    (manual_id, stored[&manual_id].clone()),
                ],
                ..Saved::default()
            },
            vec![MAP, manual_id],
            Vec::new(),
        );
        let restored_entry = restored.maps.get(&MAP).unwrap();
        assert!(restored_entry.grid_edited);
        assert_eq!(restored_entry.estimated_transform, Some(estimate.transform));
        assert_eq!(
            restored_entry.estimated_confidence,
            Some(estimate.confidence)
        );
        assert_eq!(restored_entry.grid.transform, corrected);

        let restored_manual = restored.maps.get(&manual_id).unwrap();
        assert!(restored_manual.grid_edited);
        assert_eq!(restored_manual.estimated_transform, None);
        assert_eq!(restored_manual.estimated_confidence, None);
        assert_eq!(restored_manual.grid.transform, corrected);
    }

    #[test]
    fn restoring_keeps_maps_on_disk_and_drops_records_of_missing_ones() {
        let saved = Saved {
            maps: vec![([9; 32], StoredMap::default())],
            ..Saved::default()
        };
        let (mut state, _) = State::restore(saved, vec![MAP], Vec::new());
        assert!(state.maps.contains_key(&MAP));
        assert!(!state.maps.contains_key(&[9; 32]));
        let mut maps = state.take_batch().unwrap().maps;
        maps.sort_by_key(|(id, _)| *id);
        assert_eq!(maps[0].0, MAP);
        assert!(maps[0].1.is_some());
        assert_eq!(maps[1], ([9; 32], None));
    }

    #[test]
    fn ripples_go_to_the_others_unless_not_finite() {
        assert!(matches!(
            &bodies(ripple(3, 1.0, 2.0))[..],
            [(Some(3), Body::Ripple(_))]
        ));
        assert!(ripple(3, f64::INFINITY, 2.0).is_empty());
    }

    #[test]
    fn pulls_route_to_others_or_a_specific_player_and_validate_numbers() {
        let mut state = State::default();
        state.join(10, "Alice", &[1; 16]);
        state.join(20, "Bob", &[2; 16]);
        let alice_id = state.players[0].player.id;
        let bob_id = state.players[1].player.id;

        assert!(matches!(
            &targets(state.pull(
                10,
                &Pull {
                    x: 100.0,
                    y: -50.0,
                    scale: 1.5,
                    target_player_id: None,
                },
            ))[..],
            [(Target::Except(10), Body::Pull(Pull { x, y, scale, target_player_id: None }))]
                if *x == 100.0 && *y == -50.0 && *scale == 1.5
        ));

        assert!(matches!(
            &targets(state.pull(
                10,
                &Pull {
                    x: 10.0,
                    y: 20.0,
                    scale: 2.0,
                    target_player_id: Some(bob_id),
                },
            ))[..],
            [(Target::Only(20), Body::Pull(Pull { x, y, scale, target_player_id: None }))]
                if *x == 10.0 && *y == 20.0 && *scale == 2.0
        ));

        // Self-pull, unknown player, disconnected player, and invalid numbers are ignored.
        assert!(
            state
                .pull(
                    10,
                    &Pull {
                        x: 0.0,
                        y: 0.0,
                        scale: 1.0,
                        target_player_id: Some(alice_id),
                    },
                )
                .is_empty()
        );
        assert!(
            state
                .pull(
                    10,
                    &Pull {
                        x: 0.0,
                        y: 0.0,
                        scale: 1.0,
                        target_player_id: Some(999),
                    },
                )
                .is_empty()
        );
        state.disconnect(20);
        assert!(
            state
                .pull(
                    10,
                    &Pull {
                        x: 0.0,
                        y: 0.0,
                        scale: 1.0,
                        target_player_id: Some(bob_id),
                    },
                )
                .is_empty()
        );
        assert!(
            state
                .pull(
                    10,
                    &Pull {
                        x: f64::NAN,
                        y: 0.0,
                        scale: 1.0,
                        target_player_id: None,
                    },
                )
                .is_empty()
        );
        assert!(
            state
                .pull(
                    10,
                    &Pull {
                        x: 0.0,
                        y: 0.0,
                        scale: 0.0,
                        target_player_id: None,
                    },
                )
                .is_empty()
        );
    }

    #[test]
    fn token_collections_are_normalized_on_create_and_batch_update() {
        let mut state = state_with_a_placed_token();
        state.token_images.insert(OTHER_IMAGE);
        let too_long = "a".repeat(MAX_ASSET_NAME_CHARS + 1);
        state.create_token(&NewToken {
            image_id: &OTHER_IMAGE,
            name: "Goblin",
            estimated_name: "",
            width: 1.0,
            height: 1.0,
            transform: &[],
            collections: &[
                "  Undead ".to_owned(),
                "".to_owned(),
                "   ".to_owned(),
                "undead".to_owned(),
                "Beasts".to_owned(),
                too_long,
            ],
        });
        assert_eq!(state.tokens[1].collections, vec!["Beasts", "Undead"]);

        state.take_batch();
        let events = bodies(state.set_token_collections(
            &[1, 2, 99],
            &[
                "  Beasts ".to_owned(),
                "Undead".to_owned(),
                "beasts".to_owned(),
            ],
        ));
        assert_eq!(events.len(), 1);
        let [(None, Body::TokenChanged(changed))] = &events[..] else {
            panic!("unexpected events: {events:?}");
        };
        let changed = changed.token.as_ref().unwrap();
        assert_eq!(changed.id, 1);
        assert_eq!(changed.collections, vec!["Beasts", "Undead"]);

        let batch = state.take_batch().unwrap();
        assert_eq!(batch.tokens.len(), 1);
        assert_eq!(batch.tokens[0].0, 1);
        assert_eq!(
            batch.tokens[0].1.as_ref().unwrap().collections,
            vec!["Beasts", "Undead"]
        );

        let restored = TokenEntry::from_stored(1, batch.tokens[0].1.clone().unwrap()).unwrap();
        assert_eq!(restored.collections, vec!["Beasts", "Undead"]);
    }

    #[test]
    fn token_name_editing_tracks_original_and_relabelled_names() {
        let mut state = State::default();
        state.token_images.insert(IMAGE);
        state.token_images.insert(OTHER_IMAGE);

        // Creating with an unchanged guessed name leaves name_edited false.
        state.create_token(&NewToken {
            image_id: &IMAGE,
            name: "Goblin Archer",
            estimated_name: "Goblin Archer",
            width: 1.0,
            height: 1.0,
            transform: &[],
            collections: &[],
        });
        assert!(!state.tokens[0].name_edited);
        assert_eq!(
            state.tokens[0].estimated_name.as_deref(),
            Some("Goblin Archer")
        );

        // Creating with a name edited during import marks name_edited while keeping estimated_name.
        state.create_token(&NewToken {
            image_id: &OTHER_IMAGE,
            name: "Sneaky Goblin",
            estimated_name: "Goblin Rogue",
            width: 1.0,
            height: 1.0,
            transform: &[],
            collections: &[],
        });
        assert!(state.tokens[1].name_edited);
        assert_eq!(
            state.tokens[1].estimated_name.as_deref(),
            Some("Goblin Rogue")
        );
        assert_eq!(state.tokens[1].name, "Sneaky Goblin");

        // Renaming to the same name is a no-op.
        state.take_batch();
        assert!(state.rename_token(1, "  Goblin Archer ").is_empty());
        assert!(!state.tokens[0].name_edited);

        // Renaming after import marks name_edited and preserves estimated_name.
        let events = bodies(state.rename_token(1, "  Hobgoblin Captain "));
        assert_eq!(events.len(), 1);
        let [(None, Body::TokenChanged(changed))] = &events[..] else {
            panic!("unexpected events: {events:?}");
        };
        assert_eq!(changed.token.as_ref().unwrap().name, "Hobgoblin Captain");
        assert!(state.tokens[0].name_edited);
        assert_eq!(
            state.tokens[0].estimated_name.as_deref(),
            Some("Goblin Archer")
        );

        // Round-trip through StoredToken preserves estimated_name, name, and name_edited.
        let batch = state.take_batch().unwrap();
        let stored_1 = batch
            .tokens
            .iter()
            .find(|(id, _)| *id == 1)
            .unwrap()
            .1
            .clone()
            .unwrap();
        assert_eq!(stored_1.name, "Hobgoblin Captain");
        assert_eq!(stored_1.estimated_name, "Goblin Archer");
        assert!(stored_1.name_edited);

        let restored = TokenEntry::from_stored(1, stored_1).unwrap();
        assert_eq!(restored.name, "Hobgoblin Captain");
        assert_eq!(restored.estimated_name.as_deref(), Some("Goblin Archer"));
        assert!(restored.name_edited);
    }

    #[test]
    fn scene_grid_override_is_stored_resolved_and_cleared() {
        let mut state = State::default();
        state.add_map(MAP, "Town");
        state.create_scene(&MAP, None, true, "Day");
        state.create_scene(&MAP, None, false, "Night");
        state.take_batch();

        let override_grid = proto::Grid {
            transform: [2.0, 0.0, 0.0, 0.0, 2.0, 0.0, 0.0, 0.0, 1.0].to_vec(),
            show: true,
            distance: 10.0,
            unit: "'".to_owned(),
        };

        // Setting an override on scene 2 only affects scene 2.
        let events = bodies(state.set_scene_grid(2, Some(&override_grid)));
        assert_eq!(events.len(), 1);
        assert_eq!(
            events[0].1,
            Body::GridChanged(GridChanged {
                map_id: MAP.to_vec(),
                grid: Some(override_grid.clone()),
                scene_id: Some(2),
                grid_override: true,
            })
        );
        // Setting the same override again is a no-op.
        assert!(state.set_scene_grid(2, Some(&override_grid)).is_empty());

        let snap = snapshot(&state);
        let Body::Snapshot(snap) = snap.body.unwrap() else {
            panic!("expected snapshot");
        };
        assert!(!snap.scenes[0].grid_override);
        assert_eq!(snap.scenes[0].grid, Some(Grid::default().to_proto()));
        assert!(snap.scenes[1].grid_override);
        assert_eq!(snap.scenes[1].grid, Some(override_grid.clone()));

        // Persistence round-trip preserves the scene override.
        let batch = state.take_batch().unwrap();
        assert_eq!(batch.scenes.len(), 1);
        assert_eq!(batch.scenes[0].0, 2);
        let stored_scene = batch.scenes[0].1.clone().unwrap();
        assert_eq!(stored_scene.grid, Some(override_grid));

        let (reloaded, _) = State::restore(
            store::Saved {
                maps: vec![(MAP, StoredMap::default())],
                scenes: vec![
                    (
                        1,
                        StoredScene {
                            map_id: MAP.to_vec(),
                            name: "Day".to_owned(),
                            placed: Vec::new(),
                            grid: None,
                            collections: Vec::new(),
                            ..Default::default()
                        },
                    ),
                    (2, stored_scene),
                ],
                ..Default::default()
            },
            vec![MAP],
            vec![],
        );
        assert_eq!(
            reloaded.scenes[1].grid.as_ref().map(Grid::to_proto),
            Some(proto::Grid {
                transform: [2.0, 0.0, 0.0, 0.0, 2.0, 0.0, 0.0, 0.0, 1.0].to_vec(),
                show: true,
                distance: 10.0,
                unit: "'".to_owned(),
            })
        );

        // Clearing the override reverts to the map's current grid.
        let map_grid = proto::Grid {
            transform: [3.0, 0.0, 0.0, 0.0, 3.0, 0.0, 0.0, 0.0, 1.0].to_vec(),
            show: false,
            distance: 1.0,
            unit: "m".to_owned(),
        };
        state.set_grid(&MAP, &map_grid);
        let cleared = bodies(state.set_scene_grid(2, None));
        assert_eq!(cleared.len(), 1);
        assert_eq!(
            cleared[0].1,
            Body::GridChanged(GridChanged {
                map_id: MAP.to_vec(),
                grid: Some(map_grid.clone()),
                scene_id: Some(2),
                grid_override: false,
            })
        );
        // Clearing again is a no-op.
        assert!(state.set_scene_grid(2, None).is_empty());
        assert_eq!(state.scene(&state.scenes[1]).unwrap().grid, Some(map_grid));
        assert!(!state.scene(&state.scenes[1]).unwrap().grid_override);
    }

    #[test]
    fn scene_and_map_collections_normalize_broadcast_and_persist() {
        const MAP: [u8; 32] = [8; 32];
        let (mut state, _) = State::restore(
            store::Saved {
                maps: vec![(MAP, StoredMap::default())],
                ..Default::default()
            },
            vec![MAP],
            vec![],
        );
        let scene_id = state.new_scene(MAP, "Town".to_owned());
        state.take_batch();

        let scene_events = bodies(state.set_scene_collections(
            scene_id,
            &[
                "  Towns ".to_owned(),
                "towns".to_owned(),
                "".to_owned(),
                "x".repeat(65),
                "Session 1".to_owned(),
            ],
        ));
        assert_eq!(
            scene_events,
            vec![(
                None,
                Body::SceneCollectionsChanged(SceneCollectionsChanged {
                    scene_id,
                    collections: vec!["Session 1".to_owned(), "Towns".to_owned()],
                })
            )]
        );
        // No-op when normalized tags are unchanged, or when scene is missing.
        assert!(
            state
                .set_scene_collections(scene_id, &["Session 1".to_owned(), "Towns".to_owned()])
                .is_empty()
        );
        assert!(
            state
                .set_scene_collections(999, &["Other".to_owned()])
                .is_empty()
        );

        let map_events = bodies(state.set_map_collections(
            &MAP,
            &[
                "  Dungeons ".to_owned(),
                "dungeons".to_owned(),
                "Act 1".to_owned(),
            ],
        ));
        assert_eq!(
            map_events,
            vec![(
                None,
                Body::MapCollectionsChanged(MapCollectionsChanged {
                    map_id: MAP.to_vec(),
                    collections: vec!["Act 1".to_owned(), "Dungeons".to_owned()],
                })
            )]
        );
        assert!(
            state
                .set_map_collections(&MAP, &["Act 1".to_owned(), "Dungeons".to_owned()])
                .is_empty()
        );
        assert!(
            state
                .set_map_collections(&[0; 3], &["Other".to_owned()])
                .is_empty()
        );

        let batch = state.take_batch().unwrap();
        let stored_map = batch.maps[0].1.clone().unwrap();
        let stored_scene = batch.scenes[0].1.clone().unwrap();
        assert_eq!(stored_map.collections, vec!["Act 1", "Dungeons"]);
        assert_eq!(stored_scene.collections, vec!["Session 1", "Towns"]);

        let (reloaded, _) = State::restore(
            store::Saved {
                maps: vec![(MAP, stored_map)],
                scenes: vec![(scene_id, stored_scene)],
                ..Default::default()
            },
            vec![MAP],
            vec![],
        );
        assert_eq!(
            reloaded.scene(&reloaded.scenes[0]).unwrap().collections,
            vec!["Session 1", "Towns"]
        );
        assert_eq!(
            reloaded.maps[&MAP].to_proto(&MAP).collections,
            vec!["Act 1", "Dungeons"]
        );
    }

    #[test]
    fn tokens_hidden_toggles_persist_and_ignore_non_current_or_unchanged() {
        let mut state = state_with_a_placed_token();
        state.place_token(&PlaceToken {
            scene_id: 1,
            token_id: 1,
            x: 30.0,
            y: 40.0,
            request_id: 0,
            restore_id: 0,
            variant_id: 1,
            hidden: true,
        });
        // Normal placement drops visible by default even if hidden=true on PlaceToken.
        assert!(!state.scenes[0].placed[1].hidden);

        let events = bodies(state.set_tokens_hidden(1, &[1, 99, 1], true));
        assert!(matches!(
            &events[..],
            [(
                None,
                Body::TokensHiddenChanged(TokensHiddenChanged {
                    scene_id: 1,
                    placed_ids,
                    hidden: true,
                })
            )] if placed_ids == &[1]
        ));
        assert!(state.scenes[0].placed[0].hidden);
        assert!(state.set_tokens_hidden(1, &[1], true).is_empty());

        let scene_id = state.create_scene(&MAP, None, true, "Second")[0]
            .body
            .clone();
        let _ = scene_id;
        assert!(state.set_tokens_hidden(1, &[1], false).is_empty());

        state.set_current_scene(1);
        let batch = state.take_batch().unwrap();
        let stored_scene = batch
            .scenes
            .iter()
            .find(|(id, _)| *id == 1)
            .unwrap()
            .1
            .clone()
            .unwrap();
        assert!(stored_scene.placed[0].hidden);
        assert!(!stored_scene.placed[1].hidden);

        state.remove_token(1, 1);
        let restored = bodies(state.place_token(&PlaceToken {
            scene_id: 1,
            token_id: 1,
            x: 10.0,
            y: 20.0,
            request_id: 0,
            restore_id: 1,
            variant_id: 1,
            hidden: true,
        }));
        assert!(matches!(
            &restored[..],
            [(None, Body::TokenPlaced(TokenPlaced { placed: Some(p), .. }))] if p.hidden
        ));
    }

    #[test]
    fn fog_strokes_and_reset_validate_persist_and_restore() {
        use crate::proto::FogPoint;

        let mut state = state_with_a_placed_token();
        assert!(!state.scenes[0].fog_filled);
        assert!(state.scenes[0].fog_strokes.is_empty());

        // Invalid strokes (non-current scene, non-positive radius, empty or non-finite points).
        assert!(
            state
                .add_fog_stroke(&AddFogStroke {
                    scene_id: 99,
                    reveal: false,
                    radius: 20.0,
                    points: vec![FogPoint { x: 1.0, y: 2.0 }],
                    request_id: 1,
                    restore_id: 0,
                })
                .is_empty()
        );
        assert!(
            state
                .add_fog_stroke(&AddFogStroke {
                    scene_id: 1,
                    reveal: false,
                    radius: 0.0,
                    points: vec![FogPoint { x: 1.0, y: 2.0 }],
                    request_id: 1,
                    restore_id: 0,
                })
                .is_empty()
        );
        assert!(
            state
                .add_fog_stroke(&AddFogStroke {
                    scene_id: 1,
                    reveal: false,
                    radius: 20.0,
                    points: vec![],
                    request_id: 1,
                    restore_id: 0,
                })
                .is_empty()
        );
        assert!(
            state
                .add_fog_stroke(&AddFogStroke {
                    scene_id: 1,
                    reveal: false,
                    radius: 20.0,
                    points: vec![FogPoint {
                        x: f64::NAN,
                        y: 2.0
                    }],
                    request_id: 1,
                    restore_id: 0,
                })
                .is_empty()
        );

        let added = bodies(state.add_fog_stroke(&AddFogStroke {
            scene_id: 1,
            reveal: false,
            radius: 32.0,
            points: vec![FogPoint { x: 10.0, y: 20.0 }, FogPoint { x: 30.0, y: 40.0 }],
            request_id: 7,
            restore_id: 0,
        }));
        assert!(matches!(
            &added[..],
            [(
                None,
                Body::FogStrokeAdded(FogStrokeAdded {
                    scene_id: 1,
                    stroke: Some(s),
                    request_id: 7,
                })
            )] if s.id == 1 && !s.reveal && s.radius == 32.0 && s.points.len() == 2
        ));

        // Remove and restore with restore_id.
        let removed = bodies(state.remove_fog_stroke(1, 1));
        assert!(matches!(
            &removed[..],
            [(
                None,
                Body::FogStrokeRemoved(FogStrokeRemoved {
                    scene_id: 1,
                    stroke_id: 1,
                })
            )]
        ));
        assert!(state.remove_fog_stroke(1, 1).is_empty());

        let restored = bodies(state.add_fog_stroke(&AddFogStroke {
            scene_id: 1,
            reveal: false,
            radius: 32.0,
            points: vec![FogPoint { x: 10.0, y: 20.0 }, FogPoint { x: 30.0, y: 40.0 }],
            request_id: 8,
            restore_id: 1,
        }));
        assert!(matches!(
            &restored[..],
            [(
                None,
                Body::FogStrokeAdded(FogStrokeAdded {
                    stroke: Some(s),
                    ..
                })
            )] if s.id == 1
        ));

        // Reset fog (Cover all) clears strokes and sets fog_filled.
        let saved_strokes = state.scenes[0].fog_strokes.clone();
        let reset = bodies(state.reset_fog(&ResetFog {
            scene_id: 1,
            fog_filled: true,
            restore_strokes: vec![],
        }));
        assert!(matches!(
            &reset[..],
            [(
                None,
                Body::FogReset(FogReset {
                    scene_id: 1,
                    fog_filled: true,
                    strokes,
                })
            )] if strokes.is_empty()
        ));

        // Undo reset via restore_strokes.
        let undone = bodies(state.reset_fog(&ResetFog {
            scene_id: 1,
            fog_filled: false,
            restore_strokes: saved_strokes.clone(),
        }));
        assert!(matches!(
            &undone[..],
            [(
                None,
                Body::FogReset(FogReset {
                    scene_id: 1,
                    fog_filled: false,
                    strokes,
                })
            )] if strokes == &saved_strokes
        ));

        // Persist and reload.
        let batch = state.take_batch().unwrap();
        let stored_scene = batch.scenes[0].1.clone().unwrap();
        let (reloaded, _) = State::restore(
            store::Saved {
                room: Some(batch.room),
                maps: vec![(MAP, StoredMap::default())],
                scenes: vec![(1, stored_scene)],
                ..Default::default()
            },
            vec![MAP],
            vec![],
        );
        assert_eq!(reloaded.scenes[0].fog_strokes, saved_strokes);
        assert_eq!(reloaded.next_fog_stroke, 2);
    }
}
