use crate::core::models::{SessionConfig, TimetableBundle};
use once_cell::sync::OnceCell;
use std::fs;
use std::path::PathBuf;

static ANDROID_DATA_DIR: OnceCell<PathBuf> = OnceCell::new();

pub fn set_data_dir(path: PathBuf) {
    let _ = ANDROID_DATA_DIR.set(path);
}

pub fn data_dir() -> PathBuf {
    if let Ok(custom) = std::env::var("ORARIO_DATA_DIR") {
        if !custom.trim().is_empty() {
            return PathBuf::from(custom);
        }
    }
    if let Some(dir) = ANDROID_DATA_DIR.get() {
        return dir.clone();
    }
    #[cfg(target_os = "android")]
    {
        return PathBuf::from("/data/data/it.orarioscolastico.app/files");
    }
    #[cfg(not(target_os = "android"))]
    {
        if let Ok(home) = std::env::var("HOME") {
            return PathBuf::from(home).join(".local/share/orario-scolastico");
        }
        PathBuf::from(".orario-data")
    }
}

fn ensure_dir() -> std::io::Result<PathBuf> {
    let dir = data_dir();
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn write_atomic(path: &PathBuf, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, bytes)?;
    fs::rename(&tmp, path)?;
    Ok(())
}

pub fn load_session() -> SessionConfig {
    let path = data_dir().join("session.json");
    fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(SessionConfig::with_default_url)
}

pub fn save_session(cfg: &SessionConfig) {
    if let Ok(dir) = ensure_dir() {
        if let Ok(json) = serde_json::to_vec_pretty(cfg) {
            let _ = write_atomic(&dir.join("session.json"), &json);
        }
    }
}

fn bundle_filename(username: &str) -> String {
    let safe: String = username
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .collect();
    let id = if safe.is_empty() { "default" } else { &safe };
    format!("bundle_{}.json", id)
}

pub fn load_cached_bundle(username: &str) -> Option<TimetableBundle> {
    let path = data_dir().join(bundle_filename(username));
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn save_cached_bundle(username: &str, bundle: &TimetableBundle) {
    if let Ok(dir) = ensure_dir() {
        if let Ok(json) = serde_json::to_vec(bundle) {
            let _ = write_atomic(&dir.join(bundle_filename(username)), &json);
        }
    }
}

pub fn clear_cached_bundle(username: &str) {
    let path = data_dir().join(bundle_filename(username));
    let _ = fs::remove_file(path);
}
