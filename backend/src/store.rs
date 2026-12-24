use std::{fmt, path::Path};

use prost::Message;
use redb::{Database, ReadableTable, TableDefinition, WriteTransaction};

use crate::proto::{StoredMap, StoredRoom, StoredScene, StoredToken};

const ROOM: TableDefinition<&str, &[u8]> = TableDefinition::new("room");
const MAPS: TableDefinition<&[u8], &[u8]> = TableDefinition::new("maps");
const SCENES: TableDefinition<u64, &[u8]> = TableDefinition::new("scenes");
const TOKENS: TableDefinition<u64, &[u8]> = TableDefinition::new("tokens");

const ROOM_KEY: &str = "room";

type Migration = fn(&WriteTransaction) -> Result<(), Error>;

const MIGRATIONS: &[Migration] = &[name_maps_after_their_scenes];

pub const VERSION: u32 = MIGRATIONS.len() as u32 + 1;

#[derive(Debug)]
pub enum Error {
    Database(redb::Error),
    Decode(prost::DecodeError),
    Key,
    Version(u32),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Database(e) => write!(f, "{e}"),
            Self::Decode(e) => write!(f, "stored data can't be read: {e}"),
            Self::Key => write!(f, "stored data has a malformed key"),
            Self::Version(v) => write!(
                f,
                "stored data has version {v}, but this build reads versions 1 to {VERSION}"
            ),
        }
    }
}

impl std::error::Error for Error {}

impl From<prost::DecodeError> for Error {
    fn from(e: prost::DecodeError) -> Self {
        Self::Decode(e)
    }
}

macro_rules! database_errors {
    ($($error:ty),*) => {$(
        impl From<$error> for Error {
            fn from(e: $error) -> Self {
                Self::Database(e.into())
            }
        }
    )*};
}

database_errors!(
    redb::Error,
    redb::DatabaseError,
    redb::TransactionError,
    redb::TableError,
    redb::StorageError,
    redb::CommitError
);

#[derive(Default)]
pub struct Saved {
    pub room: Option<StoredRoom>,
    pub maps: Vec<([u8; 32], StoredMap)>,
    pub scenes: Vec<(u64, StoredScene)>,
    pub tokens: Vec<(u64, StoredToken)>,
}

pub struct Batch {
    pub room: StoredRoom,
    pub maps: Vec<([u8; 32], Option<StoredMap>)>,
    pub scenes: Vec<(u64, Option<StoredScene>)>,
    pub tokens: Vec<(u64, Option<StoredToken>)>,
}

pub struct Store {
    db: Database,
}

impl Store {
    pub fn open(path: &Path) -> Result<(Self, Saved), Error> {
        let db = Database::create(path)?;
        let txn = db.begin_write()?;
        let room = read_room(&txn)?;
        if let Some(room) = &room {
            match room.version {
                v if v == 0 || v > VERSION => return Err(Error::Version(v)),
                v => {
                    for migrate in &MIGRATIONS[v as usize - 1..] {
                        migrate(&txn)?;
                    }
                }
            }
        }
        let room = read_room(&txn)?.map(|room| StoredRoom {
            version: VERSION,
            ..room
        });
        if let Some(room) = &room {
            txn.open_table(ROOM)?
                .insert(ROOM_KEY, room.encode_to_vec().as_slice())?;
        }
        let saved = Saved {
            room,
            maps: read_all(&txn.open_table(MAPS)?, |key: &[u8]| {
                <[u8; 32]>::try_from(key).ok()
            })?,
            scenes: read_all(&txn.open_table(SCENES)?, Some)?,
            tokens: read_all(&txn.open_table(TOKENS)?, Some)?,
        };
        txn.commit()?;
        Ok((Self { db }, saved))
    }

    pub fn commit(&self, batch: &Batch) -> Result<(), Error> {
        let txn = self.db.begin_write()?;
        {
            let room = StoredRoom {
                version: VERSION,
                ..batch.room
            };
            txn.open_table(ROOM)?
                .insert(ROOM_KEY, room.encode_to_vec().as_slice())?;
            let mut maps = txn.open_table(MAPS)?;
            for (id, map) in &batch.maps {
                match map {
                    Some(map) => maps.insert(id.as_slice(), map.encode_to_vec().as_slice())?,
                    None => maps.remove(id.as_slice())?,
                };
            }
            let mut scenes = txn.open_table(SCENES)?;
            for (id, scene) in &batch.scenes {
                match scene {
                    Some(scene) => scenes.insert(id, scene.encode_to_vec().as_slice())?,
                    None => scenes.remove(id)?,
                };
            }
            let mut tokens = txn.open_table(TOKENS)?;
            for (id, token) in &batch.tokens {
                match token {
                    Some(token) => tokens.insert(id, token.encode_to_vec().as_slice())?,
                    None => tokens.remove(id)?,
                };
            }
        }
        txn.commit()?;
        Ok(())
    }
}

fn name_maps_after_their_scenes(txn: &WriteTransaction) -> Result<(), Error> {
    let mut scenes: Vec<(u64, StoredScene)> = read_all(&txn.open_table(SCENES)?, Some)?;
    scenes.sort_by_key(|(id, _)| *id);
    let mut maps = txn.open_table(MAPS)?;
    let stored: Vec<(Vec<u8>, StoredMap)> = read_all(&maps, |key: &[u8]| Some(key.to_vec()))?;
    for (id, mut map) in stored {
        if !map.name.is_empty() {
            continue;
        }
        let Some((_, scene)) = scenes.iter().find(|(_, s)| s.map_id == id) else {
            continue;
        };
        map.name = scene.name.clone();
        maps.insert(id.as_slice(), map.encode_to_vec().as_slice())?;
    }
    Ok(())
}

fn read_room(txn: &WriteTransaction) -> Result<Option<StoredRoom>, Error> {
    let table = txn.open_table(ROOM)?;
    let room = table.get(ROOM_KEY)?;
    Ok(room
        .map(|room| StoredRoom::decode(room.value()))
        .transpose()?)
}

fn read_all<K, KeyOut, V>(
    table: &impl ReadableTable<K, &'static [u8]>,
    key: impl Fn(K::SelfType<'_>) -> Option<KeyOut>,
) -> Result<Vec<(KeyOut, V)>, Error>
where
    K: redb::Key + 'static,
    V: Message + Default,
{
    let mut records = Vec::new();
    for entry in table.iter()? {
        let (k, v) = entry?;
        let k = key(k.value()).ok_or(Error::Key)?;
        records.push((k, V::decode(v.value())?));
    }
    Ok(records)
}

#[cfg(test)]
mod tests {
    use std::{
        env, fs,
        path::PathBuf,
        sync::atomic::{AtomicU64, Ordering},
    };

    use super::*;
    use crate::proto::PlacedToken;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let n = NEXT.fetch_add(1, Ordering::Relaxed);
            let dir = env::temp_dir().join(format!("mavtt-store-{}-{n}", std::process::id()));
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        fn db(&self) -> PathBuf {
            self.0.join("room.redb")
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn scene(name: &str) -> StoredScene {
        StoredScene {
            map_id: vec![1; 32],
            name: name.to_owned(),
            placed: vec![PlacedToken {
                id: 1,
                token_id: 1,
                x: 1.0,
                y: 2.0,
                variant_id: 1,
                hidden: false,
            }],
            grid: None,
            collections: Vec::new(),
            ..Default::default()
        }
    }

    fn batch(scenes: Vec<(u64, Option<StoredScene>)>) -> Batch {
        Batch {
            room: StoredRoom {
                current_scene: 1,
                next_scene: 3,
                ..StoredRoom::default()
            },
            maps: vec![([1; 32], Some(StoredMap::default()))],
            scenes,
            tokens: vec![(
                1,
                Some(StoredToken {
                    name: "Hero".to_owned(),
                    ..StoredToken::default()
                }),
            )],
        }
    }

    #[test]
    fn a_new_store_holds_nothing() {
        let dir = TempDir::new();
        let (_, saved) = Store::open(&dir.db()).unwrap();
        assert!(saved.room.is_none());
        assert!(saved.maps.is_empty() && saved.scenes.is_empty() && saved.tokens.is_empty());
    }

    #[test]
    fn committed_records_are_read_back_and_removed_ones_are_gone() {
        let dir = TempDir::new();
        {
            let (store, _) = Store::open(&dir.db()).unwrap();
            store
                .commit(&batch(vec![
                    (1, Some(scene("Town"))),
                    (2, Some(scene("Cave"))),
                ]))
                .unwrap();
            store.commit(&batch(vec![(1, None)])).unwrap();
        }
        let (_, saved) = Store::open(&dir.db()).unwrap();
        let room = saved.room.unwrap();
        assert_eq!(
            (room.version, room.current_scene, room.next_scene),
            (VERSION, 1, 3)
        );
        assert_eq!(saved.maps.len(), 1);
        assert_eq!(saved.scenes, vec![(2, scene("Cave"))]);
        assert_eq!(saved.tokens[0].1.name, "Hero");
    }

    #[test]
    fn version_one_maps_are_named_after_their_first_scene() {
        let dir = TempDir::new();
        {
            let db = Database::create(dir.db()).unwrap();
            let txn = db.begin_write().unwrap();
            let first = StoredRoom {
                version: 1,
                ..StoredRoom::default()
            };
            txn.open_table(ROOM)
                .unwrap()
                .insert(ROOM_KEY, first.encode_to_vec().as_slice())
                .unwrap();
            {
                let mut maps = txn.open_table(MAPS).unwrap();
                for id in [[1; 32], [2; 32]] {
                    maps.insert(
                        id.as_slice(),
                        StoredMap::default().encode_to_vec().as_slice(),
                    )
                    .unwrap();
                }
                let mut scenes = txn.open_table(SCENES).unwrap();
                for (id, name) in [(3, "Later"), (2, "Town")] {
                    scenes
                        .insert(id, scene(name).encode_to_vec().as_slice())
                        .unwrap();
                }
            }
            txn.commit().unwrap();
        }
        let (_, saved) = Store::open(&dir.db()).unwrap();
        assert_eq!(saved.room.unwrap().version, VERSION);
        let names: Vec<_> = saved.maps.iter().map(|(_, m)| m.name.as_str()).collect();
        assert_eq!(names, ["Town", ""]);
    }

    #[test]
    fn data_from_a_newer_build_is_refused() {
        let dir = TempDir::new();
        {
            let db = Database::create(dir.db()).unwrap();
            let txn = db.begin_write().unwrap();
            let newer = StoredRoom {
                version: VERSION + 1,
                ..StoredRoom::default()
            };
            txn.open_table(ROOM)
                .unwrap()
                .insert(ROOM_KEY, newer.encode_to_vec().as_slice())
                .unwrap();
            txn.commit().unwrap();
        }
        assert!(matches!(
            Store::open(&dir.db()),
            Err(Error::Version(v)) if v == VERSION + 1
        ));
    }
}
