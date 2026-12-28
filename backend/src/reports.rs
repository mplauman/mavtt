use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub const MAX_REPORT_BYTES: usize = 64 * 1024;
pub const MAX_STORED_REPORTS: usize = 100;
const MAX_NOTE_CHARS: usize = 2000;

static COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Deserialize)]
pub struct IncomingReport {
    #[serde(default)]
    pub note: String,
    pub report: serde_json::Value,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StoredReport {
    id: String,
    saved_at_ms: u128,
    note: String,
    report: serde_json::Value,
}

#[derive(Serialize)]
pub struct ReportSaved {
    pub id: String,
}

#[derive(Debug)]
pub enum ReportError {
    Invalid,
    Io(io::Error),
}

pub fn save_report(data_dir: &Path, raw: &[u8]) -> Result<ReportSaved, ReportError> {
    let incoming: IncomingReport = serde_json::from_slice(raw).map_err(|_| ReportError::Invalid)?;
    if !incoming.report.is_object() {
        return Err(ReportError::Invalid);
    }
    let note: String = incoming.note.trim().chars().take(MAX_NOTE_CHARS).collect();
    let saved_at_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let seq = COUNTER.fetch_add(1, Ordering::Relaxed);
    let mut hasher = Sha256::new();
    hasher.update(saved_at_ms.to_le_bytes());
    hasher.update(seq.to_le_bytes());
    hasher.update(raw);
    let digest = hasher.finalize();
    let short: String = digest[..4].iter().map(|b| format!("{b:02x}")).collect();
    let id = format!("{saved_at_ms:013}-{short}");

    let dir = data_dir.join("reports");
    fs::create_dir_all(&dir).map_err(ReportError::Io)?;

    let stored = StoredReport {
        id: id.clone(),
        saved_at_ms,
        note,
        report: incoming.report,
    };
    let encoded = serde_json::to_vec_pretty(&stored).map_err(|_| ReportError::Invalid)?;
    let path = dir.join(format!("{id}.json"));
    let tmp = dir.join(format!("{id}.tmp"));
    fs::write(&tmp, encoded).map_err(ReportError::Io)?;
    fs::rename(&tmp, &path).map_err(ReportError::Io)?;

    let _ = prune_oldest(&dir, MAX_STORED_REPORTS);

    Ok(ReportSaved { id })
}

fn prune_oldest(dir: &Path, limit: usize) -> io::Result<()> {
    let mut files: Vec<PathBuf> = fs::read_dir(dir)?
        .filter_map(|entry| {
            let path = entry.ok()?.path();
            (path.extension().and_then(|e| e.to_str()) == Some("json")).then_some(path)
        })
        .collect();
    if files.len() <= limit {
        return Ok(());
    }
    files.sort();
    let remove = files.len() - limit;
    for path in files.into_iter().take(remove) {
        let _ = fs::remove_file(path);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prunes_oldest_reports_past_limit() {
        let dir = std::env::temp_dir().join(format!("mavtt-reports-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        for i in 0..(MAX_STORED_REPORTS + 5) {
            let body = format!(r#"{{"note":"n{i}","report":{{"i":{i}}}}}"#);
            save_report(&dir, body.as_bytes()).unwrap();
        }
        let entries: Vec<_> = fs::read_dir(dir.join("reports"))
            .unwrap()
            .filter_map(|e| e.ok())
            .collect();
        assert_eq!(entries.len(), MAX_STORED_REPORTS);
        let _ = fs::remove_dir_all(&dir);
    }
}
