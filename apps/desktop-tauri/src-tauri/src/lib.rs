use serde::Serialize;
use std::fs;
use std::io::Write;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::Manager;

#[derive(Default)]
struct BridgeProcess(Mutex<Option<(Child, u16)>>);

impl BridgeProcess {
    fn stop(&self) -> Result<(), String> {
        if let Some((mut child, _)) = self.0.lock().map_err(|e| e.to_string())?.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        Ok(())
    }
}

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
fn open_model_file(path: String) -> Result<String, String> {
    validate_model_path(&path)?;
    fs::read_to_string(Path::new(&path)).map_err(|err| format!("Failed to read model file: {err}"))
}

#[tauri::command]
fn save_model_file(path: String, json: String) -> Result<(), String> {
    validate_model_path(&path)?;
    fs::write(Path::new(&path), json).map_err(|err| format!("Failed to write model file: {err}"))
}

#[tauri::command]
fn bridge_status(process: tauri::State<'_, BridgeProcess>) -> Result<BridgeStatus, String> {
    let mut current = process.0.lock().map_err(|e| e.to_string())?;
    let mut running = false;
    let mut port = 4840;
    if let Some((child, active_port)) = current.as_mut() {
        running = child.try_wait().map_err(|e| e.to_string())?.is_none();
        port = *active_port;
    }
    if !running {
        *current = None;
    }
    Ok(BridgeStatus {
        running,
        bind_host: "127.0.0.1".to_string(),
        port,
    })
}

#[tauri::command]
async fn start_bridge(
    process: tauri::State<'_, BridgeProcess>,
    protocol: String,
    endpoint: String,
    token: String,
    port: u16,
    model_json: String,
) -> Result<(), String> {
    if !matches!(protocol.as_str(), "opcua" | "modbus-tcp" | "ethernet-ip")
        || endpoint.trim().is_empty()
        || token.trim().is_empty()
        || port == 0
    {
        return Err("Enter a PLC endpoint, bridge port, and token.".into());
    }
    let mut current = process.0.lock().map_err(|e| e.to_string())?;
    if let Some((child, _)) = current.as_mut() {
        if child.try_wait().map_err(|e| e.to_string())?.is_none() {
            return Err("The desktop bridge is already running.".into());
        }
    }
    let script = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../packages/plc-bridge/dist/bridgeCli.js");
    if !script.is_file() {
        return Err("Build the DigiTwin PLC bridge in the workspace before launching it.".into());
    }
    let address = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    if std::net::TcpListener::bind(address).is_err() {
        return Err(format!("Bridge port {port} is already in use."));
    }
    let mut command = Command::new("node");
    command
        .arg(script)
        .arg(protocol)
        .arg(endpoint)
        .arg("--stdin-model")
        .env("DIGITWIN_BRIDGE_TOKEN", token)
        .env("DIGITWIN_BRIDGE_PORT", port.to_string())
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command
        .spawn()
        .map_err(|e| format!("Could not start the Node bridge: {e}"))?;
    if let Some(mut input) = child.stdin.take() {
        if let Err(error) = input.write_all(model_json.as_bytes()) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("Could not configure the Node bridge: {error}"));
        }
    }
    let deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline {
        if child.try_wait().map_err(|e| e.to_string())?.is_some() {
            return Err("The Node bridge exited before listening.".into());
        }
        if std::net::TcpStream::connect_timeout(&address, Duration::from_millis(50)).is_ok() {
            *current = Some((child, port));
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    let _ = child.kill();
    let _ = child.wait();
    Err("Timed out waiting for the desktop bridge.".into())
}

#[tauri::command]
fn stop_bridge(process: tauri::State<'_, BridgeProcess>) -> Result<(), String> {
    process.stop()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(BridgeProcess::default())
        .invoke_handler(tauri::generate_handler![
            open_model_file,
            save_model_file,
            bridge_status,
            start_bridge,
            stop_bridge
        ])
        .build(tauri::generate_context!())
        .expect("error while building DigiTwin Tauri application")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                let _ = app.state::<BridgeProcess>().stop();
            }
        });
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
