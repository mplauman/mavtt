use crate::proto::{
    NewVariant, PlacedToken, SizeToken, StoredToken, Token, TokenAdded, TokenChanged, TokenDeleted,
    Variant, server_message::Body,
};

use super::{
    Event, State,
    maps::{Grid, clean_asset_name, normalize_collections, parse_transform, positive},
};

pub(super) struct VariantEntry {
    pub(super) id: u64,
    pub(super) image_id: [u8; 32],
    pub(super) transform: [f64; 9],
}

pub(super) struct TokenEntry {
    pub(super) id: u64,
    name: String,
    estimated_name: Option<String>,
    name_edited: bool,
    width: f64,
    height: f64,
    pub(super) variants: Vec<VariantEntry>,
    collections: Vec<String>,
}

impl TokenEntry {
    pub(super) fn to_proto(&self) -> Token {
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

    pub(super) fn to_stored(&self) -> StoredToken {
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

    pub(super) fn from_stored(id: u64, stored: StoredToken) -> Option<Self> {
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

    pub(super) fn holds(&self, variant_id: u64) -> bool {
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

impl State {
    pub(super) fn drop_placements(&mut self, keep: impl Fn(&PlacedToken) -> bool) {
        for scene in &mut self.scenes {
            let count = scene.placed.len();
            scene.placed.retain(&keep);
            if scene.placed.len() != count {
                self.dirty.scenes.insert(scene.id);
            }
        }
    }

    pub(super) fn image_has_token(&self, image_id: &[u8; 32]) -> bool {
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

    pub(super) fn create_token(&mut self, new: &NewToken) -> Vec<Event> {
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

    pub(super) fn size_token(&mut self, size: &SizeToken) -> Vec<Event> {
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

    pub(super) fn set_token_collections(
        &mut self,
        token_ids: &[u64],
        collections: &[String],
    ) -> Vec<Event> {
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

    pub(super) fn rename_token(&mut self, token_id: u64, raw_name: &str) -> Vec<Event> {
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

    pub(super) fn add_variants(&mut self, token_id: u64, new: &[NewVariant]) -> Vec<Event> {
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

    pub(super) fn remove_variant(&mut self, token_id: u64, variant_id: u64) -> Vec<Event> {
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

    pub(super) fn delete_token(&mut self, token_id: u64) -> Vec<Event> {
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
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        proto,
        room::test_support::{IMAGE, OTHER_IMAGE, bodies, state_with_a_placed_token},
    };

    const MAX_ASSET_NAME_CHARS: usize = 64;

    fn new_variant(image_id: [u8; 32]) -> NewVariant {
        NewVariant {
            image_id: image_id.to_vec(),
            transform: Vec::new(),
        }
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
}
