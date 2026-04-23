use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, Eq, PartialEq, Ord, PartialOrd)]
#[serde(rename_all = "lowercase")]
pub enum LaneRole {
    Lane,
    Master,
}

impl Default for LaneRole {
    fn default() -> Self {
        Self::Lane
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaneInfo {
    pub lane_id: String,
    pub lane_name: String,
    pub role: LaneRole,
    pub track_name: String,
    pub connected: bool,
    pub last_seen_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaneFrame {
    pub lane_id: String,
    pub timestamp_ms: u64,
    pub level: f32,
    pub rms: f32,
    pub peak: f32,
    pub sub: f32,
    pub bass: f32,
    pub low_mid: f32,
    pub high_mid: f32,
    pub presence: f32,
    pub air: f32,
    pub centroid: f32,
    pub flux: f32,
    pub gate: f32,
    pub sustain: f32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, Eq, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum LaneEventType {
    Attack,
    Release,
    Hit,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaneEvent {
    pub lane_id: String,
    pub timestamp_ms: u64,
    #[serde(rename = "type")]
    pub kind: LaneEventType,
    pub strength: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransportFrame {
    pub bpm: Option<f32>,
    pub beat_phase: f32,
    pub bar_phase: f32,
    pub is_playing: bool,
    pub section_name: Option<String>,
    pub section_progress: f32,
}

impl Default for TransportFrame {
    fn default() -> Self {
        Self {
            bpm: None,
            beat_phase: 0.0,
            bar_phase: 0.0,
            is_playing: false,
            section_name: None,
            section_progress: 0.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DebugEvent {
    pub timestamp_ms: u64,
    pub level: String,
    pub source: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DebugSnapshot {
    pub packet_count: u64,
    pub lane_count: usize,
    pub connected_lane_count: usize,
    pub lane_frame_count: u64,
    pub lane_event_count: u64,
    pub register_count: u64,
    pub last_sender: Option<String>,
    pub last_packet_ms: Option<u64>,
    pub last_registration: Option<String>,
    pub last_lane_event: Option<String>,
    pub events: Vec<DebugEvent>,
}

impl Default for DebugSnapshot {
    fn default() -> Self {
        Self {
            packet_count: 0,
            lane_count: 0,
            connected_lane_count: 0,
            lane_frame_count: 0,
            lane_event_count: 0,
            register_count: 0,
            last_sender: None,
            last_packet_ms: None,
            last_registration: None,
            last_lane_event: None,
            events: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaneSnapshot {
    pub info: LaneInfo,
    pub frame: Option<LaneFrame>,
    pub recent_events: Vec<LaneEvent>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSnapshot {
    pub state: String,
    pub session_id: String,
    pub schema_version: u32,
    pub peer: Option<String>,
    pub reject_reason: Option<String>,
    pub legacy_mode: bool,
    pub last_hello_ms: Option<u64>,
    pub last_welcome_ms: Option<u64>,
}

impl Default for SessionSnapshot {
    fn default() -> Self {
        Self {
            state: "idle".into(),
            session_id: String::new(),
            schema_version: 0,
            peer: None,
            reject_reason: None,
            legacy_mode: false,
            last_hello_ms: None,
            last_welcome_ms: None,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PerfSnapshot {
    pub snapshot_hz: f32,
    pub events_per_sec: f32,
    pub packets_per_sec: f32,
    pub parse_ok_count: u64,
    pub parse_err_count: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineSnapshot {
    pub lanes: Vec<LaneSnapshot>,
    pub transport: TransportFrame,
    pub debug: DebugSnapshot,
    pub session: SessionSnapshot,
    pub perf: PerfSnapshot,
    pub timestamp_ms: u64,
}
