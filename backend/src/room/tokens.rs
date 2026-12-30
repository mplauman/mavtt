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
    pub(super) source_image_id: Option<[u8; 32]>,
    pub(super) source_transform: Option<[f64; 9]>,
    pub(super) border_id: u64,
    pub(super) estimated_transform: Option<[f64; 9]>,
    pub(super) framing_edited: bool,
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
                source_image_id: v.source_image_id.map_or_else(Vec::new, |id| id.to_vec()),
                source_transform: v.source_transform.map_or_else(Vec::new, |t| t.to_vec()),
                border_id: v.border_id,
                estimated_transform: v.estimated_transform.map_or_else(Vec::new, |t| t.to_vec()),
                framing_edited: v.framing_edited,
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
                let source_image_id = if v.source_image_id.is_empty() {
                    None
                } else {
                    Some(v.source_image_id.try_into().ok()?)
                };
                let source_transform = if v.source_transform.is_empty() {
                    None
                } else {
                    parse_transform(&v.source_transform)
                };
                let estimated_transform = if v.estimated_transform.is_empty() {
                    None
                } else {
                    parse_transform(&v.estimated_transform)
                };
                Some(VariantEntry {
                    id: v.id,
                    image_id: v.image_id.try_into().ok()?,
                    transform: parse_transform(&v.transform).unwrap_or(Grid::IDENTITY),
                    source_image_id,
                    source_transform,
                    border_id: v.border_id,
                    estimated_transform,
                    framing_edited: v.framing_edited,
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
    pub source_image_id: &'a [u8],
    pub source_transform: &'a [f64],
    pub border_id: u64,
    pub framing_edited: bool,
}

struct ResolvedVariantImages {
    image_id: [u8; 32],
    source_image_id: Option<[u8; 32]>,
    source_transform: Option<[f64; 9]>,
}

struct ParsedFit {
    variant_id: u64,
    transform: [f64; 9],
    image_id: Option<[u8; 32]>,
    source_transform: Option<[f64; 9]>,
    border_id: Option<u64>,
    framing_edited: Option<bool>,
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
        self.tokens.iter().any(|t| {
            t.variants
                .iter()
                .any(|v| &v.image_id == image_id || v.source_image_id.as_ref() == Some(image_id))
        })
    }

    fn image_used_as_baked(&self, image_id: &[u8; 32]) -> bool {
        self.tokens
            .iter()
            .any(|t| t.variants.iter().any(|v| &v.image_id == image_id))
    }

    fn new_variant(
        &mut self,
        images: ResolvedVariantImages,
        transform: [f64; 9],
        border_id: u64,
        framing_edited: bool,
    ) -> VariantEntry {
        let id = self.next_variant;
        self.next_variant += 1;
        self.dirty.room = true;
        VariantEntry {
            id,
            image_id: images.image_id,
            transform,
            source_image_id: images.source_image_id,
            source_transform: images.source_transform,
            border_id,
            estimated_transform: None,
            framing_edited,
        }
    }

    fn usable_image(&self, image_id: &[u8]) -> Option<[u8; 32]> {
        let image_id = <[u8; 32]>::try_from(image_id).ok()?;
        let usable = self.token_images.contains(&image_id) && !self.image_has_token(&image_id);
        usable.then_some(image_id)
    }

    fn resolve_variant_images(
        &self,
        raw_image_id: &[u8],
        raw_source_image_id: &[u8],
        raw_source_transform: &[f64],
        transform: [f64; 9],
    ) -> Option<ResolvedVariantImages> {
        if raw_source_image_id.is_empty() {
            let image_id = self.usable_image(raw_image_id)?;
            return Some(ResolvedVariantImages {
                image_id,
                source_image_id: None,
                source_transform: None,
            });
        }
        let source_id = <[u8; 32]>::try_from(raw_source_image_id).ok()?;
        if !self.token_images.contains(&source_id) {
            return None;
        }
        let source_transform = if raw_source_transform.is_empty() {
            transform
        } else {
            parse_transform(raw_source_transform)?
        };
        let image_id = <[u8; 32]>::try_from(raw_image_id).ok()?;
        if !self.token_images.contains(&image_id) || self.image_used_as_baked(&image_id) {
            return None;
        }
        Some(ResolvedVariantImages {
            image_id,
            source_image_id: Some(source_id),
            source_transform: Some(source_transform),
        })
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
        let Some(images) = self.resolve_variant_images(
            new.image_id,
            new.source_image_id,
            new.source_transform,
            transform,
        ) else {
            return Vec::new();
        };
        let estimated_name = clean_asset_name(new.estimated_name).filter(|s| !s.is_empty());
        let name_edited = estimated_name.as_ref().is_some_and(|est| est != &name);
        let variant = self.new_variant(images, transform, new.border_id, new.framing_edited);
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
        if !positive(size.width) || !positive(size.height) {
            return Vec::new();
        }
        let Some(token_index) = self.tokens.iter().position(|t| t.id == size.token_id) else {
            return Vec::new();
        };
        let mut claimed_images: Vec<[u8; 32]> = Vec::new();
        let Some(fits) = size
            .fits
            .iter()
            .map(|fit| {
                let transform = parse_transform(&fit.transform)?;
                let source_transform = if fit.source_transform.is_empty() {
                    None
                } else {
                    Some(parse_transform(&fit.source_transform)?)
                };
                let image_id = if fit.image_id.is_empty() {
                    None
                } else {
                    let id = <[u8; 32]>::try_from(fit.image_id.as_slice()).ok()?;
                    if !self.token_images.contains(&id) {
                        return None;
                    }
                    let current = self.tokens[token_index]
                        .variants
                        .iter()
                        .find(|v| v.id == fit.variant_id)
                        .map(|v| v.image_id);
                    if Some(id) != current && self.image_used_as_baked(&id) {
                        return None;
                    }
                    if claimed_images.contains(&id) {
                        return None;
                    }
                    claimed_images.push(id);
                    Some(id)
                };
                Some(ParsedFit {
                    variant_id: fit.variant_id,
                    transform,
                    image_id,
                    source_transform,
                    border_id: fit.border_id,
                    framing_edited: fit.framing_edited,
                })
            })
            .collect::<Option<Vec<_>>>()
        else {
            return Vec::new();
        };
        let token = &mut self.tokens[token_index];
        let mut changed = token.width != size.width || token.height != size.height;
        token.width = size.width;
        token.height = size.height;
        let mut replaced_images = Vec::new();
        for fit in fits {
            let Some(variant) = token.variants.iter_mut().find(|v| v.id == fit.variant_id) else {
                continue;
            };
            if variant.transform != fit.transform {
                variant.transform = fit.transform;
                changed = true;
            }
            if variant.source_image_id.is_none()
                && variant.border_id == 0
                && fit.image_id.is_some_and(|id| id != variant.image_id)
                && fit.border_id.is_some_and(|id| id != 0)
            {
                variant.source_image_id = Some(variant.image_id);
                if variant.source_transform.is_none() {
                    variant.source_transform = Some(variant.transform);
                }
                changed = true;
            }
            if let Some(new_image_id) = fit.image_id
                && variant.image_id != new_image_id
            {
                replaced_images.push(variant.image_id);
                variant.image_id = new_image_id;
                changed = true;
            }
            if let Some(st) = fit.source_transform
                && variant.source_transform != Some(st)
            {
                variant.source_transform = Some(st);
                changed = true;
            }
            if let Some(border_id) = fit.border_id
                && variant.border_id != border_id
            {
                variant.border_id = border_id;
                changed = true;
            }
            if let Some(framing_edited) = fit.framing_edited
                && variant.framing_edited != framing_edited
            {
                variant.framing_edited = framing_edited;
                changed = true;
            }
        }
        if !changed {
            return Vec::new();
        }
        let token_id = token.id;
        let proto = token.to_proto();
        for old_id in replaced_images {
            if !self.image_has_token(&old_id) {
                self.token_images.remove(&old_id);
            }
        }
        self.dirty.tokens.insert(token_id);
        vec![Event::to_all(Body::TokenChanged(TokenChanged {
            token: Some(proto),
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
            let Some(images) = self.resolve_variant_images(
                &variant.image_id,
                &variant.source_image_id,
                &variant.source_transform,
                transform,
            ) else {
                continue;
            };
            if added.iter().any(|v| v.image_id == images.image_id) {
                continue;
            }
            added.push(self.new_variant(
                images,
                transform,
                variant.border_id,
                variant.framing_edited,
            ));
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
        if !self.image_has_token(&variant.image_id) {
            self.token_images.remove(&variant.image_id);
        }
        if let Some(source_id) = variant.source_image_id
            && !self.image_has_token(&source_id)
        {
            self.token_images.remove(&source_id);
        }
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
            if !self.image_has_token(&variant.image_id) {
                self.token_images.remove(&variant.image_id);
            }
            if let Some(source_id) = variant.source_image_id
                && !self.image_has_token(&source_id)
            {
                self.token_images.remove(&source_id);
            }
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
            ..NewVariant::default()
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
            ..proto::VariantFit::default()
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
            source_image_id: &[],
            source_transform: &[],
            border_id: 0,
            framing_edited: false,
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
            source_image_id: &[],
            source_transform: &[],
            border_id: 0,
            framing_edited: false,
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
            source_image_id: &[],
            source_transform: &[],
            border_id: 0,
            framing_edited: false,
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
    fn non_destructive_source_and_baked_images_are_tracked_and_retained() {
        const SOURCE: [u8; 32] = [20; 32];
        const BAKED_1: [u8; 32] = [21; 32];
        const BAKED_2: [u8; 32] = [22; 32];
        const BAKED_3: [u8; 32] = [23; 32];

        let mut state = State::default();
        state
            .token_images
            .extend([SOURCE, BAKED_1, BAKED_2, BAKED_3]);

        // Creating with source_image_id sets source_transform to transform when omitted.
        let scaled = [2.0, 0.0, 0.0, 0.0, 2.0, 0.0, 0.0, 0.0, 1.0];
        let events = bodies(state.create_token(&NewToken {
            image_id: &BAKED_1,
            name: "Knight",
            estimated_name: "",
            width: 1.0,
            height: 1.0,
            transform: &scaled,
            collections: &[],
            source_image_id: &SOURCE,
            source_transform: &[],
            border_id: 7,
            framing_edited: true,
        }));
        let [(None, Body::TokenAdded(added))] = &events[..] else {
            panic!("unexpected events: {events:?}");
        };
        let v1 = &added.token.as_ref().unwrap().variants[0];
        assert_eq!(v1.image_id, BAKED_1);
        assert_eq!(v1.source_image_id, SOURCE);
        assert_eq!(v1.source_transform, scaled);
        assert_eq!(v1.border_id, 7);
        assert!(v1.framing_edited);
        assert!(state.image_has_token(&SOURCE));
        assert!(state.image_has_token(&BAKED_1));

        // Another token can share SOURCE with a different baked image, but not BAKED_1.
        assert!(
            state
                .create_token(&NewToken {
                    image_id: &BAKED_1,
                    name: "Dup Baked",
                    estimated_name: "",
                    width: 1.0,
                    height: 1.0,
                    transform: &[],
                    collections: &[],
                    source_image_id: &SOURCE,
                    source_transform: &[],
                    border_id: 7,
                    framing_edited: false,
                })
                .is_empty()
        );
        state.add_variants(
            1,
            &[NewVariant {
                image_id: BAKED_2.to_vec(),
                transform: Vec::new(),
                source_image_id: SOURCE.to_vec(),
                source_transform: scaled.to_vec(),
                border_id: 8,
                framing_edited: false,
            }],
        );
        assert_eq!(state.tokens[0].variants.len(), 2);

        // size_token can replace baked image_id, source_transform, border_id, and framing_edited.
        let events = bodies(state.size_token(&SizeToken {
            token_id: 1,
            width: 1.0,
            height: 1.0,
            fits: vec![proto::VariantFit {
                variant_id: 1,
                transform: Grid::IDENTITY.to_vec(),
                image_id: BAKED_3.to_vec(),
                source_transform: Grid::IDENTITY.to_vec(),
                border_id: Some(9),
                framing_edited: Some(false),
            }],
        }));
        assert_eq!(events.len(), 1);
        assert!(!state.token_images.contains(&BAKED_1));
        assert!(state.token_images.contains(&BAKED_3));
        assert_eq!(state.tokens[0].variants[0].border_id, 9);
        assert!(!state.tokens[0].variants[0].framing_edited);

        // Removing one variant drops BAKED_3 but retains SOURCE because variant 2 still uses it.
        state.remove_variant(1, 1);
        assert!(!state.token_images.contains(&BAKED_3));
        assert!(state.token_images.contains(&SOURCE));

        // Deleting the token drops both remaining BAKED_2 and SOURCE.
        state.delete_token(1);
        assert!(state.token_images.is_empty());
    }

    #[test]
    fn size_token_preserves_original_image_as_source_when_adding_border() {
        const PORTRAIT: [u8; 32] = [30; 32];
        const BAKED: [u8; 32] = [31; 32];

        let mut state = State::default();
        state.token_images.extend([PORTRAIT, BAKED]);

        state.create_token(&NewToken {
            image_id: &PORTRAIT,
            name: "Scout",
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
        let variant_id = state.tokens[0].variants[0].id;
        assert!(state.tokens[0].variants[0].source_image_id.is_none());

        let events = bodies(state.size_token(&SizeToken {
            token_id: 1,
            width: 1.0,
            height: 1.0,
            fits: vec![proto::VariantFit {
                variant_id,
                transform: Grid::IDENTITY.to_vec(),
                image_id: BAKED.to_vec(),
                source_transform: Grid::IDENTITY.to_vec(),
                border_id: Some(7),
                framing_edited: None,
            }],
        }));
        assert_eq!(events.len(), 1);
        let variant = &state.tokens[0].variants[0];
        assert_eq!(variant.image_id, BAKED);
        assert_eq!(variant.source_image_id, Some(PORTRAIT));
        assert_eq!(variant.border_id, 7);
        assert!(state.token_images.contains(&PORTRAIT));
        assert!(state.token_images.contains(&BAKED));
    }
}
