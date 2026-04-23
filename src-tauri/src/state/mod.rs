use std::{
    collections::HashMap,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use parking_lot::RwLock;

use crate::{
    models::{
        DebugEvent, DebugSnapshot, EngineSnapshot, LaneEvent, LaneFrame, LaneInfo, LaneRole,
        LaneSnapshot, PerfSnapshot, SessionSnapshot, TransportFrame,
    },
    sync::osc::SyncMessage,
};

const STALE_AFTER: Duration = Duration::from_secs(1);
const PRUNE_AFTER: Duration = Duration::from_secs(5);
const MAX_EVENTS: usize = 160;
const MAX_LANE_EVENTS: usize = 16;
const UNKNOWN_LANE_WARN_INTERVAL: Duration = Duration::from_secs(1);

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[derive(Clone)]
struct LaneState {
    info: LaneInfo,
    frame: Option<LaneFrame>,
    recent_events: Vec<LaneEvent>,
    last_seen_at: Option<Instant>,
}

impl LaneState {
    fn new(lane_id: String, lane_name: String, role: LaneRole, track_name: String) -> Self {
        Self {
            info: LaneInfo {
                lane_id,
                lane_name,
                role,
                track_name,
                connected: true,
                last_seen_ms: Some(now_ms()),
            },
            frame: None,
            recent_events: Vec::new(),
            last_seen_at: Some(Instant::now()),
        }
    }
}

struct PerfCounters {
    window_start: Instant,
    snapshots_in_window: u32,
    events_in_window: u32,
    packets_in_window: u32,
    parse_ok_total: u64,
    parse_err_total: u64,
    last_snapshot_hz: f32,
    last_events_per_sec: f32,
    last_packets_per_sec: f32,
}

impl Default for PerfCounters {
    fn default() -> Self {
        Self {
            window_start: Instant::now(),
            snapshots_in_window: 0,
            events_in_window: 0,
            packets_in_window: 0,
            parse_ok_total: 0,
            parse_err_total: 0,
            last_snapshot_hz: 0.0,
            last_events_per_sec: 0.0,
            last_packets_per_sec: 0.0,
        }
    }
}

impl PerfCounters {
    fn tick_snapshot(&mut self) {
        self.snapshots_in_window = self.snapshots_in_window.saturating_add(1);
        let elapsed = self.window_start.elapsed();
        if elapsed >= Duration::from_secs(1) {
            let secs = elapsed.as_secs_f32().max(0.001);
            self.last_snapshot_hz = self.snapshots_in_window as f32 / secs;
            self.last_events_per_sec = self.events_in_window as f32 / secs;
            self.last_packets_per_sec = self.packets_in_window as f32 / secs;
            self.window_start = Instant::now();
            self.snapshots_in_window = 0;
            self.events_in_window = 0;
            self.packets_in_window = 0;
        }
    }
}

struct RuntimeState {
    lanes: HashMap<String, LaneState>,
    transport: TransportFrame,
    debug: DebugSnapshot,
    session: SessionSnapshot,
    unknown_lane_warnings: HashMap<String, Instant>,
    perf: PerfCounters,
}

impl Default for RuntimeState {
    fn default() -> Self {
        Self {
            lanes: HashMap::new(),
            transport: TransportFrame::default(),
            debug: DebugSnapshot::default(),
            session: SessionSnapshot::default(),
            unknown_lane_warnings: HashMap::new(),
            perf: PerfCounters::default(),
        }
    }
}

pub struct StateHub {
    inner: RwLock<RuntimeState>,
}

impl StateHub {
    pub fn new() -> Self {
        Self {
            inner: RwLock::new(RuntimeState::default()),
        }
    }

    pub fn engine_snapshot(&self) -> EngineSnapshot {
        let mut guard = self.inner.write();
        refresh_lane_liveness(&mut guard);
        guard.perf.tick_snapshot();
        guard.debug.lane_count = guard.lanes.len();
        guard.debug.connected_lane_count = guard.lanes.values().filter(|lane| lane.info.connected).count();
        let mut lanes: Vec<LaneSnapshot> = guard
            .lanes
            .values()
            .cloned()
            .map(|lane| LaneSnapshot {
                info: lane.info,
                frame: lane.frame,
                recent_events: lane.recent_events,
            })
            .collect();
        lanes.sort_by(|a, b| {
            let a_master = matches!(a.info.role, LaneRole::Master);
            let b_master = matches!(b.info.role, LaneRole::Master);
            b_master
                .cmp(&a_master)
                .then_with(|| a.info.track_name.cmp(&b.info.track_name))
                .then_with(|| a.info.lane_name.cmp(&b.info.lane_name))
        });
        let perf = PerfSnapshot {
            snapshot_hz: guard.perf.last_snapshot_hz,
            events_per_sec: guard.perf.last_events_per_sec,
            packets_per_sec: guard.perf.last_packets_per_sec,
            parse_ok_count: guard.perf.parse_ok_total,
            parse_err_count: guard.perf.parse_err_total,
        };
        EngineSnapshot {
            lanes,
            transport: guard.transport.clone(),
            debug: guard.debug.clone(),
            session: guard.session.clone(),
            perf,
            timestamp_ms: now_ms(),
        }
    }

    pub fn set_session(&self, session: SessionSnapshot) {
        self.inner.write().session = session;
    }

    pub fn apply_sync_message(&self, message: SyncMessage) {
        let mut guard = self.inner.write();
        let timestamp_ms = now_ms();

        match message {
            SyncMessage::Register {
                lane_id,
                lane_name,
                role,
                track_name,
            } => {
                let (display_name, display_track) = {
                    let lane = guard
                        .lanes
                        .entry(lane_id.clone())
                        .or_insert_with(|| LaneState::new(lane_id.clone(), lane_name.clone(), role, track_name.clone()));
                    if !lane_name.is_empty() {
                        lane.info.lane_name = lane_name.clone();
                    }
                    lane.info.role = role;
                    if !track_name.is_empty() {
                        lane.info.track_name = track_name.clone();
                    }
                    lane.info.connected = true;
                    lane.info.last_seen_ms = Some(timestamp_ms);
                    lane.last_seen_at = Some(Instant::now());
                    let display_name = if lane.info.lane_name.is_empty() { lane_id.clone() } else { lane.info.lane_name.clone() };
                    let display_track = if lane.info.track_name.is_empty() { "?".to_string() } else { lane.info.track_name.clone() };
                    (display_name, display_track)
                };
                guard.unknown_lane_warnings.remove(&lane_id);
                guard.debug.register_count += 1;
                guard.debug.last_registration = Some(format!("{display_name} ({role:?}) on {display_track}"));
                push_event(
                    &mut guard.debug,
                    "info",
                    "lane",
                    format!("registered lane {display_name} ({role:?}) from {display_track} [{lane_id}]"),
                );
            }
            SyncMessage::Frame(mut frame) => {
                let Some(lane) = guard.lanes.get_mut(&frame.lane_id) else {
                    note_unknown_lane(&mut guard, &frame.lane_id, "frame");
                    return;
                };
                frame.timestamp_ms = timestamp_ms;
                lane.info.connected = true;
                lane.info.last_seen_ms = Some(timestamp_ms);
                lane.last_seen_at = Some(Instant::now());
                lane.frame = Some(frame);
                guard.debug.lane_frame_count += 1;
            }
            SyncMessage::Event(mut event) => {
                let Some(lane) = guard.lanes.get_mut(&event.lane_id) else {
                    note_unknown_lane(&mut guard, &event.lane_id, "event");
                    return;
                };
                event.timestamp_ms = timestamp_ms;
                lane.info.connected = true;
                lane.info.last_seen_ms = Some(timestamp_ms);
                lane.last_seen_at = Some(Instant::now());
                let lane_name = lane.info.lane_name.clone();
                lane.recent_events.push(event.clone());
                if lane.recent_events.len() > MAX_LANE_EVENTS {
                    let trim = lane.recent_events.len() - MAX_LANE_EVENTS;
                    lane.recent_events.drain(0..trim);
                }
                guard.debug.lane_event_count += 1;
                guard.perf.events_in_window =
                    guard.perf.events_in_window.saturating_add(1);
                guard.debug.last_lane_event = Some(format!(
                    "{} {:?} {:.3}",
                    lane_name, event.kind, event.strength
                ));
                push_event(
                    &mut guard.debug,
                    "debug",
                    "lane",
                    format!("lane {} {:?} {:.3}", lane_name, event.kind, event.strength),
                );
            }
            SyncMessage::Transport {
                bpm,
                is_playing,
                beat_phase,
                bar_phase,
            } => {
                guard.transport.bpm = bpm;
                guard.transport.is_playing = is_playing;
                guard.transport.beat_phase = beat_phase.clamp(0.0, 1.0);
                guard.transport.bar_phase = bar_phase.clamp(0.0, 1.0);
            }
            SyncMessage::Section {
                section_name,
                section_progress,
            } => {
                guard.transport.section_name = section_name;
                guard.transport.section_progress = section_progress.clamp(0.0, 1.0);
            }
            SyncMessage::Debug {
                lane_id,
                level,
                message,
            } => {
                let source = guard
                    .lanes
                    .get(&lane_id)
                    .map(|lane| lane.info.lane_name.clone())
                    .unwrap_or(lane_id);
                push_event(
                    &mut guard.debug,
                    &level,
                    &source,
                    message,
                );
            }
            SyncMessage::Hello { .. }
            | SyncMessage::Bye { .. }
            | SyncMessage::LaneRegister { .. }
            | SyncMessage::Ping { .. }
            | SyncMessage::Pong { .. } => {}
        }
    }

    pub fn note_packet(&self, sender: String, bytes: usize) {
        let mut guard = self.inner.write();
        guard.debug.packet_count += 1;
        guard.perf.packets_in_window = guard.perf.packets_in_window.saturating_add(1);
        guard.perf.parse_ok_total = guard.perf.parse_ok_total.saturating_add(1);
        guard.debug.last_sender = Some(sender.clone());
        guard.debug.last_packet_ms = Some(now_ms());
        if guard.debug.packet_count == 1 || guard.debug.packet_count % 120 == 0 {
            push_event(
                &mut guard.debug,
                "debug",
                "osc",
                format!("received packet from {sender} ({bytes} bytes)"),
            );
        }
    }

    pub fn record_debug(&self, level: &str, source: &str, message: impl Into<String>) {
        let mut guard = self.inner.write();
        push_event(&mut guard.debug, level, source, message.into());
    }

    pub fn note_parse_error(&self) {
        let mut guard = self.inner.write();
        guard.perf.parse_err_total = guard.perf.parse_err_total.saturating_add(1);
    }

    pub fn clear_lanes(&self) {
        let mut guard = self.inner.write();
        let cleared = guard.lanes.len();
        guard.lanes.clear();
        guard.unknown_lane_warnings.clear();
        push_event(
            &mut guard.debug,
            "info",
            "lane",
            format!("discovery requested — cleared {cleared} lane(s)"),
        );
    }

    pub fn drop_all_lanes(&self, reason: &str) {
        let mut guard = self.inner.write();
        if guard.lanes.is_empty() {
            return;
        }
        let cleared = guard.lanes.len();
        guard.lanes.clear();
        guard.unknown_lane_warnings.clear();
        push_event(
            &mut guard.debug,
            "info",
            "lane",
            format!("dropped {cleared} lane(s) — {reason}"),
        );
    }
}

fn note_unknown_lane(state: &mut RuntimeState, lane_id: &str, kind: &str) {
    let now = Instant::now();
    let should_log = match state.unknown_lane_warnings.get(lane_id) {
        Some(last) => now.duration_since(*last) >= UNKNOWN_LANE_WARN_INTERVAL,
        None => true,
    };
    if should_log {
        state.unknown_lane_warnings.insert(lane_id.to_string(), now);
        push_event(
            &mut state.debug,
            "warn",
            "lane",
            format!("{kind} for unknown lane [{lane_id}]"),
        );
    }
}

fn refresh_lane_liveness(state: &mut RuntimeState) {
    let mut to_prune: Vec<String> = Vec::new();
    for (lane_id, lane) in state.lanes.iter_mut() {
        let elapsed = lane
            .last_seen_at
            .map(|instant| instant.elapsed())
            .unwrap_or(Duration::from_secs(u64::MAX / 2));
        if elapsed > PRUNE_AFTER {
            to_prune.push(lane_id.clone());
            continue;
        }
        lane.info.connected = elapsed <= STALE_AFTER;
    }
    for lane_id in &to_prune {
        if let Some(lane) = state.lanes.remove(lane_id) {
            push_event(
                &mut state.debug,
                "info",
                "lane",
                format!(
                    "pruned stale lane {} [{}] after {:.1}s silence",
                    lane.info.lane_name,
                    lane_id,
                    PRUNE_AFTER.as_secs_f32()
                ),
            );
        }
    }
}

fn push_event(debug: &mut DebugSnapshot, level: &str, source: &str, message: String) {
    crate::debug_log::append(level, source, &message);
    debug.events.push(DebugEvent {
        timestamp_ms: now_ms(),
        level: level.to_string(),
        source: source.to_string(),
        message,
    });
    if debug.events.len() > MAX_EVENTS {
        let trim = debug.events.len() - MAX_EVENTS;
        debug.events.drain(0..trim);
    }
}

#[cfg(test)]
mod tests {
    use crate::{
        models::{LaneEventType, LaneRole},
        sync::osc::SyncMessage,
    };

    use super::StateHub;

    #[test]
    fn stores_registered_lanes_and_frames() {
        let hub = StateHub::new();
        hub.apply_sync_message(SyncMessage::Register {
            lane_id: "bass-id".into(),
            lane_name: "Bass".into(),
            role: LaneRole::Lane,
            track_name: "Bass Track".into(),
        });
        hub.apply_sync_message(SyncMessage::Frame(crate::models::LaneFrame {
            lane_id: "bass-id".into(),
            timestamp_ms: 0,
            level: 0.7,
            rms: 0.6,
            peak: 0.8,
            sub: 0.9,
            bass: 0.8,
            low_mid: 0.4,
            high_mid: 0.2,
            presence: 0.1,
            air: 0.05,
            centroid: 0.3,
            flux: 0.2,
            gate: 1.0,
            sustain: 0.8,
        }));

        let snapshot = hub.engine_snapshot();
        assert_eq!(snapshot.lanes.len(), 1);
        assert_eq!(snapshot.lanes[0].info.lane_id, "bass-id");
        assert_eq!(snapshot.lanes[0].info.track_name, "Bass Track");
        assert_eq!(snapshot.lanes[0].frame.as_ref().map(|frame| frame.level), Some(0.7));
    }

    #[test]
    fn stores_lane_events_and_transport() {
        let hub = StateHub::new();
        hub.apply_sync_message(SyncMessage::Register {
            lane_id: "kick-id".into(),
            lane_name: "Kick".into(),
            role: LaneRole::Lane,
            track_name: "Kick Track".into(),
        });
        hub.apply_sync_message(SyncMessage::Event(crate::models::LaneEvent {
            lane_id: "kick-id".into(),
            timestamp_ms: 0,
            kind: LaneEventType::Hit,
            strength: 0.9,
        }));
        hub.apply_sync_message(SyncMessage::Transport {
            bpm: Some(140.0),
            is_playing: true,
            beat_phase: 0.25,
            bar_phase: 0.5,
        });

        let snapshot = hub.engine_snapshot();
        assert_eq!(snapshot.transport.bpm, Some(140.0));
        assert_eq!(snapshot.lanes.len(), 1);
        assert_eq!(snapshot.lanes[0].recent_events.len(), 1);
    }

    #[test]
    fn drops_frame_for_unknown_lane() {
        let hub = StateHub::new();
        hub.apply_sync_message(SyncMessage::Frame(crate::models::LaneFrame {
            lane_id: "ghost-id".into(),
            timestamp_ms: 0,
            level: 0.5,
            rms: 0.5,
            peak: 0.5,
            sub: 0.5,
            bass: 0.5,
            low_mid: 0.5,
            high_mid: 0.5,
            presence: 0.5,
            air: 0.5,
            centroid: 0.5,
            flux: 0.5,
            gate: 0.5,
            sustain: 0.5,
        }));
        hub.apply_sync_message(SyncMessage::Event(crate::models::LaneEvent {
            lane_id: "ghost-id".into(),
            timestamp_ms: 0,
            kind: LaneEventType::Hit,
            strength: 1.0,
        }));

        let snapshot = hub.engine_snapshot();
        assert!(snapshot.lanes.is_empty());
    }

    #[test]
    fn clear_lanes_empties_registry() {
        let hub = StateHub::new();
        hub.apply_sync_message(SyncMessage::Register {
            lane_id: "bass-id".into(),
            lane_name: "Bass".into(),
            role: LaneRole::Lane,
            track_name: "Bass Track".into(),
        });
        hub.apply_sync_message(SyncMessage::Register {
            lane_id: "kick-id".into(),
            lane_name: "Kick".into(),
            role: LaneRole::Lane,
            track_name: "Kick Track".into(),
        });
        assert_eq!(hub.engine_snapshot().lanes.len(), 2);

        hub.clear_lanes();

        let snapshot = hub.engine_snapshot();
        assert!(snapshot.lanes.is_empty());
        assert!(snapshot
            .debug
            .events
            .iter()
            .any(|event| event.message.contains("discovery requested")));
    }
}
