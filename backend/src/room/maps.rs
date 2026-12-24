use std::collections::{BTreeMap, hash_map::Entry};

use crate::{
    grid_estimator::GridEstimate,
    proto::{
        self, FogStroke, GridChanged, MapAdded, MapAsset, MapCollectionsChanged, MapDeleted,
        MapRef, PlacedToken, Scene, SceneAdded, SceneChanged, SceneCollectionsChanged,
        SceneDeleted, server_message::Body,
    },
};

use super::{Event, State};

const MAX_ASSET_NAME_CHARS: usize = 64;

const MAX_UNIT_CHARS: usize = 16;

#[derive(Clone, PartialEq)]
pub(super) struct Grid {
    pub(super) transform: [f64; 9],
    pub(super) show: bool,
    pub(super) distance: f64,
    pub(super) unit: String,
}

impl Grid {
    pub(super) const IDENTITY: [f64; 9] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];

    pub(super) fn from_proto(grid: &proto::Grid) -> Option<Self> {
        let transform = parse_transform(&grid.transform)?;
        let usable = positive(grid.distance) && grid.unit.chars().count() <= MAX_UNIT_CHARS;
        usable.then(|| Self {
            transform,
            show: grid.show,
            distance: grid.distance,
            unit: grid.unit.clone(),
        })
    }

    pub(super) fn to_proto(&self) -> proto::Grid {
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

pub(super) fn parse_transform(values: &[f64]) -> Option<[f64; 9]> {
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

pub(super) fn positive(value: f64) -> bool {
    value.is_finite() && value > 0.0
}

pub(super) fn clean_asset_name(raw: &str) -> Option<String> {
    let name = raw.trim();
    (name.chars().count() <= MAX_ASSET_NAME_CHARS).then(|| name.to_owned())
}

pub(super) fn normalize_collections(raw: &[String]) -> Vec<String> {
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

pub(super) struct MapEntry {
    pub(super) name: String,
    pub(super) grid: Grid,
    pub(super) estimated_transform: Option<[f64; 9]>,
    pub(super) estimated_confidence: Option<f64>,
    pub(super) grid_edited: bool,
    pub(super) collections: Vec<String>,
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

    pub(super) fn to_proto(&self, id: &[u8; 32]) -> MapAsset {
        MapAsset {
            id: id.to_vec(),
            name: self.name.clone(),
            grid: Some(self.grid.to_proto()),
            collections: self.collections.clone(),
        }
    }
}

pub(super) struct SceneEntry {
    pub(super) id: u64,
    pub(super) map_id: [u8; 32],
    pub(super) name: String,
    pub(super) placed: Vec<PlacedToken>,
    pub(super) grid: Option<Grid>,
    pub(super) collections: Vec<String>,
    pub(super) fog_filled: bool,
    pub(super) fog_strokes: Vec<FogStroke>,
}

impl State {
    pub(super) fn has_scene(&self, id: u64) -> bool {
        self.scenes.iter().any(|s| s.id == id)
    }

    pub(super) fn scene(&self, entry: &SceneEntry) -> Option<Scene> {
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

    pub(super) fn create_scene(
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

    pub(super) fn set_scene_collections(
        &mut self,
        scene_id: u64,
        collections: &[String],
    ) -> Vec<Event> {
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

    pub(super) fn set_map_collections(
        &mut self,
        map_id: &[u8],
        collections: &[String],
    ) -> Vec<Event> {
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

    pub(super) fn delete_scene(&mut self, scene_id: u64) -> Vec<Event> {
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
    pub(super) fn add_map(&mut self, id: [u8; 32], name: &str) -> Vec<Event> {
        self.add_map_with_transform(id, name, None)
    }

    pub(super) fn add_map_with_transform(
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

    pub(super) fn delete_map(&mut self, map_id: &[u8]) -> Vec<Event> {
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

    pub(super) fn set_current_scene(&mut self, scene_id: u64) -> Vec<Event> {
        if self.current == Some(scene_id) || !self.has_scene(scene_id) {
            return Vec::new();
        }
        self.current = Some(scene_id);
        self.dirty.room = true;
        vec![Event::to_all(Body::SceneChanged(SceneChanged { scene_id }))]
    }

    pub(super) fn set_grid(&mut self, map_id: &[u8], grid: &proto::Grid) -> Vec<Event> {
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

    pub(super) fn set_scene_grid(
        &mut self,
        scene_id: u64,
        grid: Option<&proto::Grid>,
    ) -> Vec<Event> {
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
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;
    use crate::{
        proto::{StoredMap, StoredScene},
        room::{
            snapshot,
            test_support::{MAP, bodies, state_with_a_placed_token},
        },
        store::{self, Saved},
    };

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
}
