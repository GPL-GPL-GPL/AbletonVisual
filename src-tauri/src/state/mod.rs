use std::{
    collections::BTreeMap,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use parking_lot::RwLock;

use crate::{
    models::{
        DebugEvent, DebugSnapshot, EngineSnapshot, LaneEvent, LaneFrame, LaneInfo, LaneRole,
        LaneSnapshot, TransportFrame,
    },
    sync::osc::SyncMessage,
};

const STALE_AFTER: Duration = Duration::from_secs(1);
const MAX_EVENTS: usize = 160;
const MAX_LANE_EVENTS: usize = 16;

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
    fn new(lane_name: String, role: LaneRole, track_name: String) -> Self {
        Self {
            info: LaneInfo {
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

struct RuntimeState {
    lanes: BTreeMap<String, LaneState>,
    transport: TransportFrame,
    debug: DebugSnapshot,
}

impl Default for RuntimeState {
    fn default() -> Self {
        Self {
            lanes: BTreeMap::new(),
            transport: TransportFrame::default(),
            debug: DebugSnapshot::default(),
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
        guard.debug.lane_count = guard.lanes.len();
        guard.debug.connected_lane_count = guard.lanes.values().filter(|lane| lane.info.connected).count();
        EngineSnapshot {
            lanes: guard
                .lanes
                .values()
                .cloned()
                .map(|lane| LaneSnapshot {
                    info: lane.info,
                    frame: lane.frame,
                    recent_events: lane.recent_events,
                })
                .collect(),
            transport: guard.transport.clone(),
            debug: guard.debug.clone(),
            timestamp_ms: now_ms(),
        }
    }

    pub fn apply_sync_message(&self, message: SyncMessage) {
        let mut guard = self.inner.write();
        let timestamp_ms = now_ms();

        match message {
            SyncMessage::Register {
                lane_name,
                role,
                track_name,
            } => {
                let lane = guard
                    .lanes
                    .entry(lane_name.clone())
                    .or_insert_with(|| LaneState::new(lane_name.clone(), role, track_name.clone()));
                lane.info.role = role;
                lane.info.track_name = track_name.clone();
                lane.info.connected = true;
                lane.info.last_seen_ms = Some(timestamp_ms);
                lane.last_seen_at = Some(Instant::now());
                guard.debug.register_count += 1;
                guard.debug.last_registration = Some(format!("{lane_name} ({role:?}) on {track_name}"));
                push_event(
                    &mut guard.debug,
                    "info",
                    "lane",
                    format!("registered lane {lane_name} ({role:?}) from {track_name}"),
                );
            }
            SyncMessage::Frame(mut frame) => {
                let lane = guard
                    .lanes
                    .entry(frame.lane_name.clone())
                    .or_insert_with(|| LaneState::new(frame.lane_name.clone(), LaneRole::Lane, frame.lane_name.clone()));
                frame.timestamp_ms = timestamp_ms;
                lane.info.connected = true;
                lane.info.last_seen_ms = Some(timestamp_ms);
                lane.last_seen_at = Some(Instant::now());
                lane.frame = Some(frame);
                guard.debug.lane_frame_count += 1;
            }
            SyncMessage::Event(mut event) => {
                let lane = guard
                    .lanes
                    .entry(event.lane_name.clone())
                    .or_insert_with(|| LaneState::new(event.lane_name.clone(), LaneRole::Lane, event.lane_name.clone()));
                event.timestamp_ms = timestamp_ms;
                lane.info.connected = true;
                lane.info.last_seen_ms = Some(timestamp_ms);
                lane.last_seen_at = Some(Instant::now());
                lane.recent_events.push(event.clone());
                if lane.recent_events.len() > MAX_LANE_EVENTS {
                    let trim = lane.recent_events.len() - MAX_LANE_EVENTS;
                    lane.recent_events.drain(0..trim);
                }
                guard.debug.lane_event_count += 1;
                guard.debug.last_lane_event = Some(format!(
                    "{} {:?} {:.3}",
                    event.lane_name, event.kind, event.strength
                ));
                push_event(
                    &mut guard.debug,
                    "debug",
                    "lane",
                    format!("lane {} {:?} {:.3}", event.lane_name, event.kind, event.strength),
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
                lane_name,
                level,
                message,
            } => {
                push_event(
                    &mut guard.debug,
                    &level,
                    &lane_name,
                    message,
                );
            }
        }
    }

    pub fn note_packet(&self, sender: String, bytes: usize) {
        let mut guard = self.inner.write();
        guard.debug.packet_count += 1;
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
}

fn refresh_lane_liveness(state: &mut RuntimeState) {
    for lane in state.lanes.values_mut() {
        let connected = lane
            .last_seen_at
            .map(|instant| instant.elapsed() <= STALE_AFTER)
            .unwrap_or(false);
        lane.info.connected = connected;
    }
}

fn push_event(debug: &mut DebugSnapshot, level: &str, source: &str, message: String) {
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
            lane_name: "Bass".into(),
            role: LaneRole::Lane,
            track_name: "Bass Track".into(),
        });
        hub.apply_sync_message(SyncMessage::Frame(crate::models::LaneFrame {
            lane_name: "Bass".into(),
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
        assert_eq!(snapshot.lanes[0].info.track_name, "Bass Track");
        assert_eq!(snapshot.lanes[0].frame.as_ref().map(|frame| frame.level), Some(0.7));
    }

    #[test]
    fn stores_lane_events_and_transport() {
        let hub = StateHub::new();
        hub.apply_sync_message(SyncMessage::Event(crate::models::LaneEvent {
            lane_name: "Kick".into(),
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
        assert_eq!(snapshot.lanes[0].recent_events.len(), 1);
    }
}
