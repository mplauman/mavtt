use std::{collections::HashMap, mem};

use crate::{
    proto::{StoredMap, StoredRoom, StoredScene},
    store::{self, Batch, Saved},
};

use super::{
    State,
    borders::BorderEntry,
    maps::{Grid, MapEntry, SceneEntry, normalize_collections, parse_transform},
    tokens::TokenEntry,
};

impl State {
    pub(super) fn restore(
        saved: Saved,
        map_files: Vec<[u8; 32]>,
        token_files: Vec<[u8; 32]>,
        border_files: Vec<[u8; 32]>,
    ) -> (Self, Vec<[u8; 32]>, Vec<[u8; 32]>) {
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
        state.borders = saved
            .borders
            .into_iter()
            .filter_map(|(id, border)| BorderEntry::from_stored(id, border))
            .collect();
        let mut unused_tokens = Vec::new();
        for id in token_files {
            if state.image_has_token(&id) {
                state.token_images.insert(id);
            } else {
                unused_tokens.push(id);
            }
        }
        let mut unused_borders = Vec::new();
        for id in border_files {
            if state.image_has_border(&id) {
                state.border_images.insert(id);
            } else {
                unused_borders.push(id);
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
        state.next_border = room
            .next_border
            .max(after(&mut state.borders.iter().map(|b| b.id)));
        state.current = Some(room.current_scene).filter(|&id| state.has_scene(id));
        (state, unused_tokens, unused_borders)
    }

    pub(super) fn take_batch(&mut self) -> Option<Batch> {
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
                next_border: self.next_border,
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
            borders: dirty
                .borders
                .into_iter()
                .map(|id| {
                    let border = self.borders.iter().find(|b| b.id == id);
                    (id, border.map(BorderEntry::to_stored))
                })
                .collect(),
        })
    }

    pub(super) fn mark_unsaved(&mut self, batch: &Batch) {
        self.dirty.room = true;
        self.dirty.maps.extend(batch.maps.iter().map(|(id, _)| *id));
        self.dirty
            .scenes
            .extend(batch.scenes.iter().map(|(id, _)| *id));
        self.dirty
            .tokens
            .extend(batch.tokens.iter().map(|(id, _)| *id));
        self.dirty
            .borders
            .extend(batch.borders.iter().map(|(id, _)| *id));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::room::test_support::{
        IMAGE, MAP, OTHER_IMAGE, round_trip, state_with_a_placed_token,
    };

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
        let (state, unused) = round_trip(&mut saved_state, vec![MAP], vec![IMAGE, OTHER_IMAGE]);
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
    fn restoring_keeps_maps_on_disk_and_drops_records_of_missing_ones() {
        let saved = Saved {
            maps: vec![([9; 32], StoredMap::default())],
            ..Saved::default()
        };
        let (mut state, _, _) = State::restore(saved, vec![MAP], Vec::new(), Vec::new());
        assert!(state.maps.contains_key(&MAP));
        assert!(!state.maps.contains_key(&[9; 32]));
        let mut maps = state.take_batch().unwrap().maps;
        maps.sort_by_key(|(id, _)| *id);
        assert_eq!(maps[0].0, MAP);
        assert!(maps[0].1.is_some());
        assert_eq!(maps[1], ([9; 32], None));
    }

    #[test]
    fn restoring_borders_keeps_referenced_images_and_returns_unused_ones() {
        use crate::proto::CreateBorder;
        use crate::room::test_support::saved_from_batch;

        const IMG: [u8; 32] = [10; 32];
        const MASK: [u8; 32] = [11; 32];
        const SRC: [u8; 32] = [12; 32];
        const UNUSED: [u8; 32] = [13; 32];

        let mut state = State::default();
        state.border_images.extend([IMG, MASK, SRC]);
        state.create_border(&CreateBorder {
            name: "Gold Ring".to_owned(),
            image_id: IMG.to_vec(),
            mask_image_id: MASK.to_vec(),
            transform: Vec::new(),
            source_image_id: SRC.to_vec(),
            source_transform: Vec::new(),
            mask_mode: "circle".to_owned(),
        });
        let batch = state.take_batch().unwrap();
        assert_eq!(batch.borders.len(), 1);
        assert_eq!(batch.room.next_border, 2);

        let (restored, unused_tokens, unused_borders) = State::restore(
            saved_from_batch(batch),
            Vec::new(),
            Vec::new(),
            vec![IMG, MASK, SRC, UNUSED],
        );
        assert!(unused_tokens.is_empty());
        assert_eq!(unused_borders, vec![UNUSED]);
        assert_eq!(restored.borders.len(), 1);
        assert_eq!(restored.borders[0].name, "Gold Ring");
        assert_eq!(restored.borders[0].mask_mode, "circle");
        assert_eq!(restored.next_border, 2);
        assert!(restored.border_images.contains(&IMG));
        assert!(restored.border_images.contains(&MASK));
        assert!(restored.border_images.contains(&SRC));
        assert!(!restored.border_images.contains(&UNUSED));
    }
}
