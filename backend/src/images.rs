use std::{
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

use crate::parse_hex;

#[derive(Clone, Copy)]
pub enum Kind {
    Map,
    Token,
}

impl Kind {
    fn dir(self) -> &'static str {
        match self {
            Self::Map => "maps",
            Self::Token => "tokens",
        }
    }
}

pub struct Images {
    dir: PathBuf,
    next_temp: AtomicU64,
}

impl Images {
    pub fn open(data_dir: &Path) -> io::Result<Self> {
        for kind in [Kind::Map, Kind::Token] {
            fs::create_dir_all(data_dir.join(kind.dir()))?;
        }
        Ok(Self {
            dir: data_dir.to_owned(),
            next_temp: AtomicU64::new(0),
        })
    }

    pub fn path(&self, kind: Kind, id: &[u8; 32]) -> PathBuf {
        self.dir.join(kind.dir()).join(hex(id))
    }

    pub fn put(&self, kind: Kind, id: &[u8; 32], bytes: &[u8]) -> io::Result<()> {
        let path = self.path(kind, id);
        if path.exists() {
            return Ok(());
        }
        let n = self.next_temp.fetch_add(1, Ordering::Relaxed);
        let temp = path.with_extension(format!("{n}.tmp"));
        let written = File::create(&temp).and_then(|mut file| {
            file.write_all(bytes)?;
            file.sync_all()
        });
        match written.and_then(|()| fs::rename(&temp, &path)) {
            Ok(()) => Ok(()),
            Err(e) => {
                let _ = fs::remove_file(&temp);
                Err(e)
            }
        }
    }

    pub fn list(&self, kind: Kind) -> io::Result<Vec<[u8; 32]>> {
        let mut ids = Vec::new();
        for entry in fs::read_dir(self.dir.join(kind.dir()))? {
            let entry = entry?;
            let name = entry.file_name();
            let Some(name) = name.to_str() else {
                continue;
            };
            if name.ends_with(".tmp") {
                fs::remove_file(entry.path())?;
            } else if let Some(id) = parse_hex(name) {
                ids.push(id);
            }
        }
        Ok(ids)
    }

    pub fn remove(&self, kind: Kind, id: &[u8; 32]) -> io::Result<()> {
        fs::remove_file(self.path(kind, id))
    }
}

fn hex(id: &[u8; 32]) -> String {
    id.iter().map(|b| format!("{b:02x}")).collect()
}
