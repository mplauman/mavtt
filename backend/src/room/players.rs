use crate::proto::{Player, PlayerJoined, PlayerLeft, Pull, Ripple, server_message::Body};

use super::{Event, State, Target};

const MAX_NAME_CHARS: usize = 32;

pub(super) struct PlayerEntry {
    pub(super) player: Player,
    session_id: Vec<u8>,
    connection_id: u64,
    disconnected: bool,
}

fn clean_name(raw: &str) -> Option<String> {
    let name = raw.trim();
    let fits = !name.is_empty() && name.chars().count() <= MAX_NAME_CHARS;
    fits.then(|| name.to_owned())
}

pub(super) fn ripple(id: u64, x: f64, y: f64) -> Vec<Event> {
    if !x.is_finite() || !y.is_finite() {
        return Vec::new();
    }
    vec![Event::fleeting(
        Target::Except(id),
        Body::Ripple(Ripple { x, y }),
    )]
}

impl State {
    pub(super) fn join(&mut self, id: u64, name: &str, session_id: &[u8]) -> Option<Vec<Event>> {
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

    pub(super) fn disconnect(&mut self, id: u64) -> bool {
        let Some(entry) = self.players.iter_mut().find(|p| p.connection_id == id) else {
            return false;
        };
        entry.disconnected = true;
        true
    }

    pub(super) fn expire_leave(&mut self, id: u64) -> Vec<Event> {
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

    pub(super) fn pull(&self, id: u64, pull: &Pull) -> Vec<Event> {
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::room::test_support::{bodies, targets};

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
}
