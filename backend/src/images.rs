use std::{
    fs::{self, File},
    io::{self, Cursor, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, Instant},
};

use image::{DynamicImage, ImageFormat, codecs::jpeg::JpegEncoder};

use crate::parse_hex;

const THUMB_MAX_DIM: u32 = 128;
const THUMB_JPEG_QUALITY: u8 = 80;

#[derive(Clone, Copy)]
pub enum Kind {
    Map,
    Token,
    Border,
}

impl Kind {
    pub fn label(self) -> &'static str {
        match self {
            Self::Map => "map",
            Self::Token => "token",
            Self::Border => "border",
        }
    }

    fn dir(self) -> &'static str {
        match self {
            Self::Map => "maps",
            Self::Token => "tokens",
            Self::Border => "borders",
        }
    }
}

pub enum ThumbRead {
    Hit(Vec<u8>),
    Generated(Vec<u8>, Duration),
    Fallback(Vec<u8>),
}

pub struct Images {
    dir: PathBuf,
    next_temp: AtomicU64,
}

impl Images {
    pub fn open(data_dir: &Path) -> io::Result<Self> {
        for kind in [Kind::Map, Kind::Token, Kind::Border] {
            fs::create_dir_all(data_dir.join(kind.dir()))?;
            fs::create_dir_all(data_dir.join("thumbs").join(kind.dir()))?;
        }
        Ok(Self {
            dir: data_dir.to_owned(),
            next_temp: AtomicU64::new(0),
        })
    }

    pub fn path(&self, kind: Kind, id: &[u8; 32]) -> PathBuf {
        self.dir.join(kind.dir()).join(hex(id))
    }

    pub fn thumb_path(&self, kind: Kind, id: &[u8; 32]) -> PathBuf {
        self.dir.join("thumbs").join(kind.dir()).join(hex(id))
    }

    pub fn put(&self, kind: Kind, id: &[u8; 32], bytes: &[u8]) -> io::Result<Option<Duration>> {
        let path = self.path(kind, id);
        if !path.exists() {
            self.write_atomic(&path, bytes)?;
        }
        let thumb_path = self.thumb_path(kind, id);
        if !thumb_path.exists() {
            let started = Instant::now();
            if let Some(thumb) = generate_thumbnail(bytes) {
                let elapsed = started.elapsed();
                let _ = self.write_atomic(&thumb_path, &thumb);
                return Ok(Some(elapsed));
            }
        }
        Ok(None)
    }

    pub fn read_or_create_thumb(&self, kind: Kind, id: &[u8; 32]) -> io::Result<ThumbRead> {
        let thumb_path = self.thumb_path(kind, id);
        match fs::read(&thumb_path) {
            Ok(bytes) => return Ok(ThumbRead::Hit(bytes)),
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
        let original = fs::read(self.path(kind, id))?;
        let started = Instant::now();
        if let Some(thumb) = generate_thumbnail(&original) {
            let elapsed = started.elapsed();
            let _ = self.write_atomic(&thumb_path, &thumb);
            return Ok(ThumbRead::Generated(thumb, elapsed));
        }
        Ok(ThumbRead::Fallback(original))
    }

    fn write_atomic(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
        let n = self.next_temp.fetch_add(1, Ordering::Relaxed);
        let temp = path.with_extension(format!("{n}.tmp"));
        let written = File::create(&temp).and_then(|mut file| {
            file.write_all(bytes)?;
            file.sync_all()
        });
        match written.and_then(|()| fs::rename(&temp, path)) {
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
        let result = fs::remove_file(self.path(kind, id));
        if let Err(e) = fs::remove_file(self.thumb_path(kind, id))
            && e.kind() != io::ErrorKind::NotFound
        {
            eprintln!("deleting a thumbnail failed: {e}");
        }
        result
    }
}

fn generate_thumbnail(bytes: &[u8]) -> Option<Vec<u8>> {
    let img = image::load_from_memory(bytes).ok()?;
    let thumb = if img.width() > THUMB_MAX_DIM || img.height() > THUMB_MAX_DIM {
        img.thumbnail(THUMB_MAX_DIM, THUMB_MAX_DIM)
    } else {
        img
    };
    let mut out = Vec::new();
    if thumb.color().has_alpha() {
        let rgba = DynamicImage::ImageRgba8(thumb.into_rgba8());
        rgba.write_to(&mut Cursor::new(&mut out), ImageFormat::WebP)
            .ok()?;
    } else {
        let rgb = thumb.into_rgb8();
        let encoder = JpegEncoder::new_with_quality(&mut out, THUMB_JPEG_QUALITY);
        rgb.write_with_encoder(encoder).ok()?;
    }
    Some(out)
}

fn hex(id: &[u8; 32]) -> String {
    id.iter().map(|b| format!("{b:02x}")).collect()
}
