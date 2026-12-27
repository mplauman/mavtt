use crate::proto::{
    BorderAdded, BorderAsset, BorderChanged, BorderDeleted, CreateBorder, StoredBorder,
    UpdateBorder, server_message::Body,
};

use super::{
    Event, State,
    maps::{Grid, clean_asset_name, parse_transform},
};

pub(super) struct BorderEntry {
    pub(super) id: u64,
    pub(super) name: String,
    pub(super) image_id: [u8; 32],
    pub(super) mask_image_id: [u8; 32],
    pub(super) transform: [f64; 9],
    pub(super) source_image_id: [u8; 32],
    pub(super) source_transform: [f64; 9],
    pub(super) mask_mode: String,
}

impl BorderEntry {
    pub(super) fn to_proto(&self) -> BorderAsset {
        BorderAsset {
            id: self.id,
            name: self.name.clone(),
            image_id: self.image_id.to_vec(),
            mask_image_id: self.mask_image_id.to_vec(),
            transform: self.transform.to_vec(),
            source_image_id: self.source_image_id.to_vec(),
            source_transform: self.source_transform.to_vec(),
            mask_mode: self.mask_mode.clone(),
        }
    }

    pub(super) fn to_stored(&self) -> StoredBorder {
        StoredBorder {
            name: self.name.clone(),
            image_id: self.image_id.to_vec(),
            mask_image_id: self.mask_image_id.to_vec(),
            transform: self.transform.to_vec(),
            source_image_id: self.source_image_id.to_vec(),
            source_transform: self.source_transform.to_vec(),
            mask_mode: self.mask_mode.clone(),
        }
    }

    pub(super) fn from_stored(id: u64, stored: StoredBorder) -> Option<Self> {
        let image_id = stored.image_id.try_into().ok()?;
        let mask_image_id = stored.mask_image_id.try_into().ok()?;
        let source_image_id = stored.source_image_id.try_into().ok()?;
        let transform = parse_transform(&stored.transform).unwrap_or(Grid::IDENTITY);
        let source_transform = parse_transform(&stored.source_transform).unwrap_or(transform);
        let mask_mode = parse_mask_mode(&stored.mask_mode).unwrap_or_else(|| "flood".to_owned());
        Some(Self {
            id,
            name: stored.name,
            image_id,
            mask_image_id,
            transform,
            source_image_id,
            source_transform,
            mask_mode,
        })
    }
}

fn parse_mask_mode(raw: &str) -> Option<String> {
    match raw.trim() {
        "" | "flood" => Some("flood".to_owned()),
        "circle" => Some("circle".to_owned()),
        _ => None,
    }
}

impl State {
    pub(super) fn image_has_border(&self, image_id: &[u8; 32]) -> bool {
        self.borders.iter().any(|b| {
            &b.image_id == image_id
                || &b.mask_image_id == image_id
                || &b.source_image_id == image_id
        })
    }

    fn usable_border_image(&self, image_id: &[u8]) -> Option<[u8; 32]> {
        let id = <[u8; 32]>::try_from(image_id).ok()?;
        self.border_images.contains(&id).then_some(id)
    }

    pub(super) fn create_border(&mut self, create: &CreateBorder) -> Vec<Event> {
        let Some(name) = clean_asset_name(&create.name) else {
            return Vec::new();
        };
        let Some(transform) = parse_transform(&create.transform) else {
            return Vec::new();
        };
        let Some(source_transform) = parse_transform(&create.source_transform) else {
            return Vec::new();
        };
        let Some(mask_mode) = parse_mask_mode(&create.mask_mode) else {
            return Vec::new();
        };
        let Some(image_id) = self.usable_border_image(&create.image_id) else {
            return Vec::new();
        };
        let Some(mask_image_id) = self.usable_border_image(&create.mask_image_id) else {
            return Vec::new();
        };
        let Some(source_image_id) = self.usable_border_image(&create.source_image_id) else {
            return Vec::new();
        };
        let border = BorderEntry {
            id: self.next_border,
            name,
            image_id,
            mask_image_id,
            transform,
            source_image_id,
            source_transform,
            mask_mode,
        };
        self.next_border += 1;
        self.dirty.room = true;
        self.dirty.borders.insert(border.id);
        let added = border.to_proto();
        self.borders.push(border);
        vec![Event::to_all(Body::BorderAdded(BorderAdded {
            border: Some(added),
        }))]
    }

    pub(super) fn update_border(&mut self, update: &UpdateBorder) -> Vec<Event> {
        let Some(name) = clean_asset_name(&update.name) else {
            return Vec::new();
        };
        let Some(transform) = parse_transform(&update.transform) else {
            return Vec::new();
        };
        let Some(source_transform) = parse_transform(&update.source_transform) else {
            return Vec::new();
        };
        let Some(mask_mode) = parse_mask_mode(&update.mask_mode) else {
            return Vec::new();
        };
        let Some(image_id) = self.usable_border_image(&update.image_id) else {
            return Vec::new();
        };
        let Some(mask_image_id) = self.usable_border_image(&update.mask_image_id) else {
            return Vec::new();
        };
        let Some(border) = self.borders.iter_mut().find(|b| b.id == update.border_id) else {
            return Vec::new();
        };
        if border.name == name
            && border.image_id == image_id
            && border.mask_image_id == mask_image_id
            && border.transform == transform
            && border.source_transform == source_transform
            && border.mask_mode == mask_mode
        {
            return Vec::new();
        }
        let old_image_id = border.image_id;
        let old_mask_image_id = border.mask_image_id;
        border.name = name;
        border.image_id = image_id;
        border.mask_image_id = mask_image_id;
        border.transform = transform;
        border.source_transform = source_transform;
        border.mask_mode = mask_mode;
        let changed = border.to_proto();
        for old_id in [old_image_id, old_mask_image_id] {
            if !self.image_has_border(&old_id) {
                self.border_images.remove(&old_id);
            }
        }
        self.dirty.borders.insert(update.border_id);
        vec![Event::to_all(Body::BorderChanged(BorderChanged {
            border: Some(changed),
        }))]
    }

    pub(super) fn delete_border(&mut self, border_id: u64) -> Vec<Event> {
        let Some(index) = self.borders.iter().position(|b| b.id == border_id) else {
            return Vec::new();
        };
        let border = self.borders.remove(index);
        for id in [
            border.image_id,
            border.mask_image_id,
            border.source_image_id,
        ] {
            if !self.image_has_border(&id) {
                self.border_images.remove(&id);
            }
        }
        self.dirty.borders.insert(border_id);
        vec![Event::to_all(Body::BorderDeleted(BorderDeleted {
            border_id,
        }))]
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::room::test_support::bodies;

    const IMG: [u8; 32] = [10; 32];
    const MASK: [u8; 32] = [11; 32];
    const SRC: [u8; 32] = [12; 32];
    const NEW_IMG: [u8; 32] = [13; 32];
    const NEW_MASK: [u8; 32] = [14; 32];

    fn seed_border_images(state: &mut State) {
        state.border_images.extend([IMG, MASK, SRC]);
    }

    fn create_req(name: &str) -> CreateBorder {
        CreateBorder {
            name: name.to_owned(),
            image_id: IMG.to_vec(),
            mask_image_id: MASK.to_vec(),
            transform: Vec::new(),
            source_image_id: SRC.to_vec(),
            source_transform: Vec::new(),
            mask_mode: String::new(),
        }
    }

    #[test]
    fn creating_a_border_validates_inputs_and_defaults_mask_mode() {
        let mut state = State::default();
        assert!(state.create_border(&create_req("Gold")).is_empty());

        seed_border_images(&mut state);
        assert!(state.create_border(&create_req(&"x".repeat(65))).is_empty());
        assert!(
            state
                .create_border(&CreateBorder {
                    mask_mode: "square".to_owned(),
                    ..create_req("Gold")
                })
                .is_empty()
        );
        assert!(
            state
                .create_border(&CreateBorder {
                    transform: vec![0.0; 9],
                    ..create_req("Gold")
                })
                .is_empty()
        );

        let events = bodies(state.create_border(&create_req("  Gold Ring  ")));
        let [(None, Body::BorderAdded(added))] = &events[..] else {
            panic!("unexpected events: {events:?}");
        };
        let border = added.border.as_ref().unwrap();
        assert_eq!(border.id, 1);
        assert_eq!(border.name, "Gold Ring");
        assert_eq!(border.mask_mode, "flood");
        assert_eq!(border.transform, Grid::IDENTITY);
        assert_eq!(border.source_transform, Grid::IDENTITY);
    }

    #[test]
    fn updating_a_border_drops_unused_old_images_and_ignores_noops() {
        let mut state = State::default();
        seed_border_images(&mut state);
        state.create_border(&create_req("Gold Ring"));
        state.take_batch();

        // No-op update emits nothing and does not dirty.
        assert!(
            state
                .update_border(&UpdateBorder {
                    border_id: 1,
                    name: "Gold Ring".to_owned(),
                    image_id: IMG.to_vec(),
                    mask_image_id: MASK.to_vec(),
                    transform: Vec::new(),
                    source_transform: Vec::new(),
                    mask_mode: "flood".to_owned(),
                })
                .is_empty()
        );
        assert!(state.take_batch().is_none());

        state.border_images.extend([NEW_IMG, NEW_MASK]);
        let scaled = vec![2.0, 0.0, 0.0, 0.0, 2.0, 0.0, 0.0, 0.0, 1.0];
        let events = bodies(state.update_border(&UpdateBorder {
            border_id: 1,
            name: "Silver Ring".to_owned(),
            image_id: NEW_IMG.to_vec(),
            mask_image_id: NEW_MASK.to_vec(),
            transform: scaled.clone(),
            source_transform: scaled.clone(),
            mask_mode: "circle".to_owned(),
        }));
        let [(None, Body::BorderChanged(changed))] = &events[..] else {
            panic!("unexpected events: {events:?}");
        };
        let border = changed.border.as_ref().unwrap();
        assert_eq!(border.name, "Silver Ring");
        assert_eq!(border.mask_mode, "circle");
        assert_eq!(border.transform, scaled);
        assert!(!state.border_images.contains(&IMG));
        assert!(!state.border_images.contains(&MASK));
        assert!(state.border_images.contains(&SRC));
        assert!(state.border_images.contains(&NEW_IMG));
        assert!(state.border_images.contains(&NEW_MASK));
    }

    #[test]
    fn deleting_a_border_drops_only_unreferenced_images() {
        let mut state = State::default();
        seed_border_images(&mut state);
        state.border_images.extend([NEW_IMG, NEW_MASK]);

        state.create_border(&create_req("First"));
        // Second border shares SRC, uses NEW_IMG and NEW_MASK.
        state.create_border(&CreateBorder {
            image_id: NEW_IMG.to_vec(),
            mask_image_id: NEW_MASK.to_vec(),
            ..create_req("Second")
        });

        let events = bodies(state.delete_border(1));
        assert!(matches!(
            &events[..],
            [(None, Body::BorderDeleted(BorderDeleted { border_id: 1 }))]
        ));
        assert!(!state.border_images.contains(&IMG));
        assert!(!state.border_images.contains(&MASK));
        assert!(state.border_images.contains(&SRC));

        state.delete_border(2);
        assert!(state.borders.is_empty());
        assert!(state.border_images.is_empty());
    }
}
