#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod debug_log;
mod models;
mod state;
mod sync;

use std::{
    fs,
    net::UdpSocket,
    path::{Path, PathBuf},
    sync::Arc,
    thread,
    time::{Duration, Instant},
};

use anyhow::Result;
use models::EngineSnapshot;
use parking_lot::Mutex;
use state::StateHub;
use sync::{
    config::ConfigProvider,
    handshake::HandshakeCoordinator,
    router::MessageRouter,
    transport::{OscTransport, ReceiveOutcome},
};
use tauri::{Emitter, Manager, State, WindowEvent};

const HEARTBEAT_INTERVAL: Duration = Duration::from_millis(1000);

struct AppState {
    state: Arc<StateHub>,
    config: ConfigProvider,
    coordinator: Arc<HandshakeCoordinator>,
    outbound_socket: Arc<Mutex<Option<Arc<UdpSocket>>>>,
}

impl AppState {
    fn new() -> Self {
        let config = ConfigProvider::new();
        let coordinator = Arc::new(HandshakeCoordinator::new(
            config.session_id().to_string(),
            config.is_legacy_mode(),
        ));
        let hub = Arc::new(StateHub::new());
        hub.set_session(coordinator.snapshot());
        Self {
            state: hub,
            config,
            coordinator,
            outbound_socket: Arc::new(Mutex::new(None)),
        }
    }
}

#[tauri::command]
fn get_engine_snapshot(app_state: State<'_, AppState>) -> Result<EngineSnapshot, String> {
    Ok(app_state.state.engine_snapshot())
}

#[tauri::command]
fn discover_lanes(app_state: State<'_, AppState>) -> Result<(), String> {
    app_state.state.clear_lanes();
    Ok(())
}

fn spawn_sync_listener(
    config: ConfigProvider,
    hub: Arc<StateHub>,
    coordinator: Arc<HandshakeCoordinator>,
    outbound_slot: Arc<Mutex<Option<Arc<UdpSocket>>>>,
) {
    let router = MessageRouter::new(hub, coordinator);
    thread::spawn(move || {
        if let Err(error) = sync_worker(config, &router, outbound_slot) {
            router.record_listener_stop(&error);
        }
    });
}

fn sync_worker(
    config: ConfigProvider,
    router: &MessageRouter,
    outbound_slot: Arc<Mutex<Option<Arc<UdpSocket>>>>,
) -> Result<()> {
    let candidates = config.candidate_addrs();
    let mut transport = OscTransport::bind_scan(&candidates)?;
    let bound = transport.local_addr()?;
    *outbound_slot.lock() = Some(transport.socket_handle());
    router.record_listener_start(bound);

    match config.persist_app_port(bound.port()) {
        Ok(()) => router.record_bootstrap_persisted(config.handshake_path(), config.session_id()),
        Err(error) => router.record_bootstrap_error(config.handshake_path(), &error),
    }

    let mut last_heartbeat = Instant::now();
    loop {
        match transport.recv()? {
            ReceiveOutcome::Received {
                sender,
                bytes,
                messages,
            } => {
                router.note_packet(sender, bytes);
                for message in messages {
                    for outbound in router.route(sender, message) {
                        if let Err(error) = transport.send_to(outbound.addr, &outbound.bytes) {
                            router.record_listener_stop(&anyhow::anyhow!(
                                "failed to send reply to {}: {error}",
                                outbound.addr
                            ));
                        }
                    }
                }
                let _ = bytes;
            }
            ReceiveOutcome::ParseError { sender, error, .. } => {
                router.record_parse_error(sender, &error);
            }
            ReceiveOutcome::Timeout => {}
        }

        if last_heartbeat.elapsed() >= HEARTBEAT_INTERVAL {
            last_heartbeat = Instant::now();
            for outbound in router.tick_heartbeat() {
                if let Err(error) = transport.send_to(outbound.addr, &outbound.bytes) {
                    router.record_listener_stop(&anyhow::anyhow!(
                        "failed to send heartbeat to {}: {error}",
                        outbound.addr
                    ));
                }
            }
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
        .join("abletonvisual")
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
    debug_log::init();
    tauri::Builder::default()
        .manage(AppState::new())
        .setup(|app| {
            let app_state = app.state::<AppState>();
            let hub = app_state.state.clone();
            let config = app_state.config.clone();
            let coordinator = app_state.coordinator.clone();
            let outbound_slot = app_state.outbound_socket.clone();
            spawn_sync_listener(config, hub.clone(), coordinator, outbound_slot);
            spawn_emitters(app.handle().clone(), hub);
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { .. } = event {
                let app_state = window.state::<AppState>();
                send_bye_blocking(&app_state, "app closing");
            }
        })
        .invoke_handler(tauri::generate_handler![get_engine_snapshot, discover_lanes])
        .run(tauri::generate_context!())
        .expect("failed to run v2");
}

fn send_bye_blocking(app_state: &AppState, reason: &str) {
    let Some(socket) = app_state.outbound_socket.lock().as_ref().cloned() else {
        return;
    };
    let Some(packet) = app_state.coordinator.prepare_bye(reason) else {
        return;
    };
    let _ = socket.send_to(&packet.bytes, packet.addr);
}
