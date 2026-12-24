use std::collections::HashSet;

use crate::proto::{
    AddFogStroke, FogPoint, FogReset, FogStroke, FogStrokeAdded, FogStrokeRemoved, Move,
    PlaceToken, PlacedToken, ResetFog, TokenPlaced, TokenRemoved, TokensHiddenChanged, TokensMoved,
    server_message::Body,
};

use super::{Event, State, maps::positive};

fn valid_stroke_geom(radius: f64, points: &[FogPoint]) -> bool {
    positive(radius)
        && !points.is_empty()
        && points
            .iter()
            .all(|point| point.x.is_finite() && point.y.is_finite())
}

fn can_restore_id(restore_id: u64, next_id: u64, mut existing: impl Iterator<Item = u64>) -> bool {
    restore_id != 0 && restore_id < next_id && !existing.any(|id| id == restore_id)
}

impl State {
    pub(super) fn place_token(&mut self, place: &PlaceToken) -> Vec<Event> {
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
            && !can_restore_id(
                restore_id,
                self.next_placed,
                self.scenes
                    .iter()
                    .flat_map(|s| s.placed.iter().map(|p| p.id)),
            )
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

    pub(super) fn remove_token(&mut self, scene_id: u64, placed_id: u64) -> Vec<Event> {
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

    pub(super) fn move_tokens(&mut self, scene_id: u64, moves: &[Move]) -> Vec<Event> {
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

    pub(super) fn set_tokens_hidden(
        &mut self,
        scene_id: u64,
        placed_ids: &[u64],
        hidden: bool,
    ) -> Vec<Event> {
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

    pub(super) fn add_fog_stroke(&mut self, add: &AddFogStroke) -> Vec<Event> {
        if self.current != Some(add.scene_id) || !valid_stroke_geom(add.radius, &add.points) {
            return Vec::new();
        }
        let restoring = add.restore_id != 0;
        if restoring
            && !can_restore_id(
                add.restore_id,
                self.next_fog_stroke,
                self.scenes
                    .iter()
                    .flat_map(|s| s.fog_strokes.iter().map(|st| st.id)),
            )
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

    pub(super) fn remove_fog_stroke(&mut self, scene_id: u64, stroke_id: u64) -> Vec<Event> {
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

    pub(super) fn reset_fog(&mut self, reset: &ResetFog) -> Vec<Event> {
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
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        proto::StoredMap,
        room::test_support::{MAP, bodies, state_with_a_placed_token},
        store,
    };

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
