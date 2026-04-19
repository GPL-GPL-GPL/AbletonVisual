#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod models;
mod state;
mod sync;

use std::{
    fs,
    net::UdpSocket,
    path::{Path, PathBuf},
    sync::Arc,
    thread,
    time::Duration,
};

use anyhow::Result;
use models::EngineSnapshot;
use state::StateHub;
use sync::osc::parse_packet;
use tauri::{Emitter, Manager, State};

struct AppState {
    state: Arc<StateHub>,
}

impl AppState {
    fn new() -> Self {
        Self {
            state: Arc::new(StateHub::new()),
        }
    }
}

#[tauri::command]
fn get_engine_snapshot(app_state: State<'_, AppState>) -> Result<EngineSnapshot, String> {
    Ok(app_state.state.engine_snapshot())
}

fn spawn_sync_listener(state: Arc<StateHub>) {
    thread::spawn(move || {
        if let Err(error) = sync_worker(state.clone()) {
            state.record_debug("error", "osc", format!("OSC listener stopped: {error}"));
        }
    });
}

fn sync_worker(state: Arc<StateHub>) -> Result<()> {
    state.record_debug("info", "osc", "listening for lane OSC on 127.0.0.1:7777");
    let socket = UdpSocket::bind("127.0.0.1:7777")?;
    socket.set_read_timeout(Some(Duration::from_millis(250)))?;

    let mut buffer = [0_u8; 4096];
    loop {
        match socket.recv_from(&mut buffer) {
            Ok((size, sender)) => {
                state.note_packet(sender.to_string(), size);
                let messages = match parse_packet(&buffer[..size]) {
                    Ok(messages) => messages,
                    Err(error) => {
                        state.record_debug(
                            "warn",
                            "osc",
                            format!("failed to parse packet from {sender}: {error}"),
                        );
                        continue;
                    }
                };
                if messages.is_empty() {
                    continue;
                }
                for message in messages {
                    state.apply_sync_message(message);
                }
            }
            Err(error)
                if error.kind() == std::io::ErrorKind::WouldBlock
                    || error.kind() == std::io::ErrorKind::TimedOut => {}
            Err(error) => return Err(error.into()),
        }
    }
}

fn spawn_emitters(app: tauri::AppHandle, state: Arc<StateHub>) {
    let debug_path = debug_snapshot_path();
    thread::spawn(move || {
        let mut tick = 0_u64;
        loop {
            thread::sleep(Duration::from_millis(33));
            let snapshot = state.engine_snapshot();
            let _ = app.emit("engine_snapshot", snapshot.clone());
            tick += 1;
            if tick == 1 || tick % 15 == 0 {
                write_debug_snapshot(&debug_path, &snapshot);
            }
        }
    });
}

fn debug_snapshot_path() -> PathBuf {
    std::env::temp_dir()
        .join("v2")
        .join("engine-debug-latest.json")
}

fn write_debug_snapshot(path: &Path, snapshot: &EngineSnapshot) {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_vec_pretty(snapshot) {
        let _ = fs::write(path, json);
    }
}

fn main() {
    tauri::Builder::default()
        .manage(AppState::new())
        .setup(|app| {
            let state = app.state::<AppState>().state.clone();
            spawn_sync_listener(state.clone());
            spawn_emitters(app.handle().clone(), state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![get_engine_snapshot])
        .run(tauri::generate_context!())
        .expect("failed to run v2");
}
