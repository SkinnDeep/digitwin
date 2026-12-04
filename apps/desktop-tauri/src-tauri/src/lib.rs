use serde::Serialize;
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Serialize)]
pub struct BridgeStatus {
    pub running: bool,
    pub bind_host: String,
    pub port: u16,
}

fn validate_model_path(path: &str) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Model file path cannot be empty".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.ends_with(".digitwin.json") || lower.ends_with(".json") {
        Ok(())
    } else {
        Err(format!(
            "Unsupported model extension for '{}'; expected .digitwin.json or .json",
            trimmed
        ))
    }
}

#[tauri::command]
pub fn open_model_file(path: String) -> Result<String, String> {
    validate_model_path(&path)?;
    fs::read_to_string(Path::new(&path)).map_err(|err| format!("Failed to read model file: {err}"))
}

#[tauri::command]
pub fn save_model_file(path: String, json: String) -> Result<(), String> {
    validate_model_path(&path)?;
    fs::write(Path::new(&path), json).map_err(|err| format!("Failed to write model file: {err}"))
}

#[tauri::command]
pub fn bridge_status() -> BridgeStatus {
    BridgeStatus {
        running: false,
        bind_host: "127.0.0.1".to_string(),
        port: 4840,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            open_model_file,
            save_model_file,
            bridge_status
        ])
        .run(tauri::generate_context!())
        .expect("error while running DigiTwin Tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_digitwin_extension_and_roundtrips_json() {
        let dir = std::env::temp_dir();
        let path = dir.join("test_model.digitwin.json");
        let path_str = path.to_string_lossy().to_string();
        assert!(save_model_file(path_str.clone(), "{\"schemaVersion\":\"1.0.0\"}".into()).is_ok());
        let loaded = open_model_file(path_str).unwrap();
        assert!(loaded.contains("1.0.0"));
        let _ = std::fs::remove_file(path);
        assert!(save_model_file("bad.exe".into(), "{}".into()).is_err());
    }
}
