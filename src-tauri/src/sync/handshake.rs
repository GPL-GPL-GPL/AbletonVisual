use std::{
    collections::HashMap,
    net::SocketAddr,
    time::{SystemTime, UNIX_EPOCH},
};

use anyhow::Result;
use parking_lot::RwLock;
use rosc::{OscMessage, OscPacket, OscType};

use crate::models::{LaneRole, SessionSnapshot};

pub const PROTOCOL_SCHEMA_VERSION: u32 = 1;
const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const HEARTBEAT_MISS_THRESHOLD: u32 = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SessionState {
    Listening,
    Welcomed,
    Streaming,
    Degraded,
}

impl SessionState {
    fn as_str(self) -> &'static str {
        match self {
            SessionState::Listening => "listening",
            SessionState::Welcomed => "welcomed",
            SessionState::Streaming => "streaming",
            SessionState::Degraded => "degraded",
        }
    }
}

#[derive(Debug, Clone)]
pub struct OutboundPacket {
    pub addr: SocketAddr,
    pub bytes: Vec<u8>,
}

struct Inner {
    state: SessionState,
    peer: Option<SocketAddr>,
    hub_inbound_port: Option<u16>,
    reject_reason: Option<String>,
    last_hello_ms: Option<u64>,
    last_welcome_ms: Option<u64>,
    lanes: HashMap<String, LaneAssignment>,
    master_lane_id: Option<String>,
    ping_seq: u32,
    consecutive_missed: u32,
    last_pong_seq: Option<u32>,
    last_pong_ms: Option<u64>,
}

#[derive(Debug, Clone)]
pub struct LaneAssignment {
    pub lane_id: String,
    pub lane_name: String,
    pub track_name: String,
    pub assigned_role: LaneRole,
}

#[derive(Debug, Clone)]
pub struct LaneAckResult {
    pub outbound: OutboundPacket,
    pub assignment: LaneAssignment,
    pub downgraded: bool,
}

#[derive(Debug, Clone)]
pub enum HeartbeatTick {
    Idle,
    Ping(OutboundPacket),
    PeerDown { missed: u32, outbound: Option<OutboundPacket> },
}

pub struct HandshakeCoordinator {
    inner: RwLock<Inner>,
    session_id: String,
    legacy_mode: bool,
}

impl HandshakeCoordinator {
    pub fn new(session_id: String, legacy_mode: bool) -> Self {
        let initial = if legacy_mode {
            SessionState::Streaming
        } else {
            SessionState::Listening
        };
        Self {
            inner: RwLock::new(Inner {
                state: initial,
                peer: None,
                hub_inbound_port: None,
                reject_reason: None,
                last_hello_ms: None,
                last_welcome_ms: None,
                lanes: HashMap::new(),
                master_lane_id: None,
                ping_seq: 0,
                consecutive_missed: 0,
                last_pong_seq: None,
                last_pong_ms: None,
            }),
            session_id,
            legacy_mode,
        }
    }

    pub fn is_streaming_allowed(&self) -> bool {
        if self.legacy_mode {
            return true;
        }
        matches!(
            self.inner.read().state,
            SessionState::Welcomed | SessionState::Streaming
        )
    }

    pub fn note_streaming_packet(&self) {
        if self.legacy_mode {
            return;
        }
        let mut inner = self.inner.write();
        if inner.state == SessionState::Welcomed {
            inner.state = SessionState::Streaming;
        }
    }

    pub fn on_hello(
        &self,
        sender: SocketAddr,
        schema_version: u32,
        hub_inbound_port: u16,
        nonce: i32,
    ) -> (OutboundPacket, bool) {
        let accepted = schema_version == PROTOCOL_SCHEMA_VERSION;
        let reject_reason = if accepted {
            None
        } else {
            Some(format!(
                "schema {schema_version} not supported (expected {PROTOCOL_SCHEMA_VERSION})"
            ))
        };

        {
            let mut inner = self.inner.write();
            inner.peer = Some(sender);
            inner.hub_inbound_port = Some(hub_inbound_port);
            inner.reject_reason = reject_reason.clone();
            inner.state = if accepted {
                SessionState::Welcomed
            } else {
                SessionState::Degraded
            };
            inner.last_hello_ms = Some(now_ms());
            if accepted {
                inner.last_welcome_ms = Some(now_ms());
            }
            inner.ping_seq = 0;
            inner.consecutive_missed = 0;
            inner.last_pong_seq = None;
            inner.last_pong_ms = None;
        }

        let hub_target = SocketAddr::new(sender.ip(), hub_inbound_port);
        let packet = encode_welcome(
            &self.session_id,
            nonce,
            accepted,
            reject_reason.as_deref().unwrap_or(""),
        );
        (
            OutboundPacket {
                addr: hub_target,
                bytes: packet,
            },
            accepted,
        )
    }

    pub fn on_bye(&self, reason: &str) {
        let mut inner = self.inner.write();
        inner.state = SessionState::Listening;
        inner.peer = None;
        inner.hub_inbound_port = None;
        inner.reject_reason = Some(format!("peer bye: {reason}"));
        inner.lanes.clear();
        inner.master_lane_id = None;
        inner.ping_seq = 0;
        inner.consecutive_missed = 0;
        inner.last_pong_seq = None;
        inner.last_pong_ms = None;
    }

    pub fn tick_heartbeat(&self) -> HeartbeatTick {
        let mut inner = self.inner.write();
        if self.legacy_mode {
            return HeartbeatTick::Idle;
        }
        if !matches!(
            inner.state,
            SessionState::Welcomed | SessionState::Streaming
        ) {
            return HeartbeatTick::Idle;
        }
        let Some(peer) = inner.peer else {
            return HeartbeatTick::Idle;
        };
        let Some(hub_port) = inner.hub_inbound_port else {
            return HeartbeatTick::Idle;
        };

        inner.ping_seq = inner.ping_seq.wrapping_add(1);
        inner.consecutive_missed = inner.consecutive_missed.saturating_add(1);
        let seq = inner.ping_seq;
        let ts = now_ms();
        let ping = encode_ping(&self.session_id, seq, ts);
        let hub_addr = SocketAddr::new(peer.ip(), hub_port);
        let outbound = OutboundPacket {
            addr: hub_addr,
            bytes: ping,
        };

        if inner.consecutive_missed >= HEARTBEAT_MISS_THRESHOLD {
            let missed = inner.consecutive_missed;
            let bye_bytes = encode_bye(&self.session_id, "heartbeat timeout");
            let bye_outbound = OutboundPacket {
                addr: hub_addr,
                bytes: bye_bytes,
            };
            inner.state = SessionState::Listening;
            inner.peer = None;
            inner.hub_inbound_port = None;
            inner.reject_reason = Some("peer timeout".into());
            inner.lanes.clear();
            inner.master_lane_id = None;
            inner.ping_seq = 0;
            inner.consecutive_missed = 0;
            inner.last_pong_seq = None;
            inner.last_pong_ms = None;
            return HeartbeatTick::PeerDown {
                missed,
                outbound: Some(bye_outbound),
            };
        }

        HeartbeatTick::Ping(outbound)
    }

    pub fn on_ping(
        &self,
        sender: SocketAddr,
        seq: u32,
        ts_ms: u64,
    ) -> Option<OutboundPacket> {
        let inner = self.inner.read();
        let hub_inbound_port = inner.hub_inbound_port?;
        if !matches!(
            inner.state,
            SessionState::Welcomed | SessionState::Streaming
        ) {
            return None;
        }
        let hub_target = SocketAddr::new(sender.ip(), hub_inbound_port);
        let bytes = encode_pong(&self.session_id, seq, ts_ms);
        Some(OutboundPacket {
            addr: hub_target,
            bytes,
        })
    }

    pub fn on_pong(&self, seq: u32) -> bool {
        let mut inner = self.inner.write();
        if !matches!(
            inner.state,
            SessionState::Welcomed | SessionState::Streaming
        ) {
            return false;
        }
        inner.consecutive_missed = 0;
        inner.last_pong_seq = Some(seq);
        inner.last_pong_ms = Some(now_ms());
        true
    }

    pub fn prepare_bye(&self, reason: &str) -> Option<OutboundPacket> {
        let inner = self.inner.read();
        let peer = inner.peer?;
        let hub_port = inner.hub_inbound_port?;
        let hub_addr = SocketAddr::new(peer.ip(), hub_port);
        Some(OutboundPacket {
            addr: hub_addr,
            bytes: encode_bye(&self.session_id, reason),
        })
    }

    pub fn on_lane_register(
        &self,
        sender: SocketAddr,
        lane_id: &str,
        lane_name: &str,
        claimed_role: LaneRole,
        track_name: &str,
        nonce: i32,
    ) -> Option<LaneAckResult> {
        let mut inner = self.inner.write();
        let hub_inbound_port = inner.hub_inbound_port?;

        let assigned_role = match claimed_role {
            LaneRole::Master => match inner.master_lane_id.as_deref() {
                Some(holder) if holder == lane_id => LaneRole::Master,
                Some(_) => LaneRole::Lane,
                None => LaneRole::Master,
            },
            LaneRole::Lane => LaneRole::Lane,
        };

        if assigned_role == LaneRole::Master {
            inner.master_lane_id = Some(lane_id.to_string());
        } else if inner.master_lane_id.as_deref() == Some(lane_id) {
            inner.master_lane_id = None;
        }

        let assignment = LaneAssignment {
            lane_id: lane_id.to_string(),
            lane_name: lane_name.to_string(),
            track_name: track_name.to_string(),
            assigned_role,
        };
        inner.lanes.insert(lane_id.to_string(), assignment.clone());

        let downgraded =
            claimed_role == LaneRole::Master && assigned_role == LaneRole::Lane;
        let hub_target = SocketAddr::new(sender.ip(), hub_inbound_port);
        let bytes = encode_lane_ack(&self.session_id, lane_id, assigned_role, nonce);

        Some(LaneAckResult {
            outbound: OutboundPacket {
                addr: hub_target,
                bytes,
            },
            assignment,
            downgraded,
        })
    }

    #[cfg(test)]
    pub fn lane_assignments(&self) -> Vec<LaneAssignment> {
        self.inner.read().lanes.values().cloned().collect()
    }

    pub fn snapshot(&self) -> SessionSnapshot {
        let inner = self.inner.read();
        SessionSnapshot {
            state: inner.state.as_str().into(),
            session_id: self.session_id.clone(),
            schema_version: PROTOCOL_SCHEMA_VERSION,
            peer: inner.peer.map(|addr| addr.to_string()),
            reject_reason: inner.reject_reason.clone(),
            legacy_mode: self.legacy_mode,
            last_hello_ms: inner.last_hello_ms,
            last_welcome_ms: inner.last_welcome_ms,
        }
    }
}

fn encode_lane_ack(
    session_id: &str,
    lane_id: &str,
    assigned_role: LaneRole,
    nonce: i32,
) -> Vec<u8> {
    let role_str = match assigned_role {
        LaneRole::Master => "master",
        LaneRole::Lane => "lane",
    };
    let message = OscMessage {
        addr: "/av/hs/lane_ack".into(),
        args: vec![
            OscType::String(session_id.into()),
            OscType::String(lane_id.into()),
            OscType::String(role_str.into()),
            OscType::Int(nonce),
        ],
    };
    encode_packet(OscPacket::Message(message)).unwrap_or_default()
}

fn encode_ping(session_id: &str, seq: u32, ts_ms: u64) -> Vec<u8> {
    let message = OscMessage {
        addr: "/av/hs/ping".into(),
        args: vec![
            OscType::String(session_id.into()),
            OscType::Int(seq as i32),
            OscType::Long(ts_ms as i64),
        ],
    };
    encode_packet(OscPacket::Message(message)).unwrap_or_default()
}

fn encode_pong(session_id: &str, seq: u32, ts_ms: u64) -> Vec<u8> {
    let message = OscMessage {
        addr: "/av/hs/pong".into(),
        args: vec![
            OscType::String(session_id.into()),
            OscType::Int(seq as i32),
            OscType::Long(ts_ms as i64),
        ],
    };
    encode_packet(OscPacket::Message(message)).unwrap_or_default()
}

fn encode_bye(session_id: &str, reason: &str) -> Vec<u8> {
    let message = OscMessage {
        addr: "/av/hs/bye".into(),
        args: vec![
            OscType::String(session_id.into()),
            OscType::String(reason.into()),
        ],
    };
    encode_packet(OscPacket::Message(message)).unwrap_or_default()
}

fn encode_welcome(session_id: &str, nonce: i32, accepted: bool, reject_reason: &str) -> Vec<u8> {
    let message = OscMessage {
        addr: "/av/hs/welcome".into(),
        args: vec![
            OscType::String(session_id.into()),
            OscType::Int(PROTOCOL_SCHEMA_VERSION as i32),
            OscType::String(APP_VERSION.into()),
            OscType::Int(nonce),
            OscType::Int(if accepted { 1 } else { 0 }),
            OscType::String(reject_reason.into()),
        ],
    };
    encode_packet(OscPacket::Message(message)).unwrap_or_default()
}

fn encode_packet(packet: OscPacket) -> Result<Vec<u8>> {
    rosc::encoder::encode(&packet).map_err(|error| anyhow::anyhow!("encode failed: {error}"))
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[cfg(test)]
mod tests {
    use std::net::{IpAddr, Ipv4Addr, SocketAddr};

    use super::*;

    fn peer() -> SocketAddr {
        SocketAddr::new(IpAddr::V4(Ipv4Addr::new(127, 0, 0, 1)), 60001)
    }

    #[test]
    fn legacy_mode_streams_immediately() {
        let coordinator = HandshakeCoordinator::new("s-legacy".into(), true);
        assert!(coordinator.is_streaming_allowed());
        assert_eq!(coordinator.snapshot().state, "streaming");
    }

    #[test]
    fn hello_with_supported_schema_opens_stream() {
        let coordinator = HandshakeCoordinator::new("s-test".into(), false);
        assert!(!coordinator.is_streaming_allowed());
        let (outbound, accepted) = coordinator.on_hello(peer(), PROTOCOL_SCHEMA_VERSION, 7788, 42);
        assert!(accepted);
        assert!(coordinator.is_streaming_allowed());
        assert_eq!(outbound.addr.port(), 7788);
        assert_eq!(coordinator.snapshot().state, "welcomed");

        coordinator.note_streaming_packet();
        assert_eq!(coordinator.snapshot().state, "streaming");
    }

    #[test]
    fn hello_with_wrong_schema_is_rejected() {
        let coordinator = HandshakeCoordinator::new("s-test".into(), false);
        let (_, accepted) = coordinator.on_hello(peer(), 999, 7788, 1);
        assert!(!accepted);
        assert!(!coordinator.is_streaming_allowed());
        let snapshot = coordinator.snapshot();
        assert_eq!(snapshot.state, "degraded");
        assert!(snapshot.reject_reason.is_some());
    }

    #[test]
    fn bye_returns_to_listening() {
        let coordinator = HandshakeCoordinator::new("s-test".into(), false);
        coordinator.on_hello(peer(), PROTOCOL_SCHEMA_VERSION, 7788, 1);
        coordinator.note_streaming_packet();
        assert_eq!(coordinator.snapshot().state, "streaming");
        coordinator.on_bye("shutdown");
        assert_eq!(coordinator.snapshot().state, "listening");
        assert!(!coordinator.is_streaming_allowed());
    }

    fn welcomed_coordinator() -> HandshakeCoordinator {
        let coordinator = HandshakeCoordinator::new("s-f".into(), false);
        coordinator.on_hello(peer(), PROTOCOL_SCHEMA_VERSION, 7788, 1);
        coordinator
    }

    #[test]
    fn first_master_claim_wins() {
        let coordinator = welcomed_coordinator();
        let result = coordinator
            .on_lane_register(peer(), "lane-a", "Kick", LaneRole::Master, "Kick Track", 10)
            .expect("expected ack");
        assert_eq!(result.assignment.assigned_role, LaneRole::Master);
        assert!(!result.downgraded);
        assert_eq!(result.outbound.addr.port(), 7788);
    }

    #[test]
    fn second_master_claim_is_downgraded() {
        let coordinator = welcomed_coordinator();
        coordinator
            .on_lane_register(peer(), "lane-a", "Kick", LaneRole::Master, "Kick Track", 1)
            .expect("expected first ack");
        let result = coordinator
            .on_lane_register(peer(), "lane-b", "Snare", LaneRole::Master, "Snare Track", 2)
            .expect("expected second ack");
        assert_eq!(result.assignment.assigned_role, LaneRole::Lane);
        assert!(result.downgraded);
        let holders: Vec<_> = coordinator
            .lane_assignments()
            .into_iter()
            .filter(|a| a.assigned_role == LaneRole::Master)
            .collect();
        assert_eq!(holders.len(), 1);
        assert_eq!(holders[0].lane_id, "lane-a");
    }

    #[test]
    fn master_releases_when_reregistered_as_lane() {
        let coordinator = welcomed_coordinator();
        coordinator
            .on_lane_register(peer(), "lane-a", "Kick", LaneRole::Master, "Kick Track", 1)
            .unwrap();
        coordinator
            .on_lane_register(peer(), "lane-a", "Kick", LaneRole::Lane, "Kick Track", 2)
            .unwrap();
        let result = coordinator
            .on_lane_register(peer(), "lane-b", "Snare", LaneRole::Master, "Snare Track", 3)
            .unwrap();
        assert_eq!(result.assignment.assigned_role, LaneRole::Master);
        assert!(!result.downgraded);
    }

    #[test]
    fn lane_register_before_welcome_returns_none() {
        let coordinator = HandshakeCoordinator::new("s-f".into(), false);
        let result =
            coordinator.on_lane_register(peer(), "lane-a", "Kick", LaneRole::Lane, "Track", 1);
        assert!(result.is_none());
    }

    #[test]
    fn bye_clears_lane_registry() {
        let coordinator = welcomed_coordinator();
        coordinator
            .on_lane_register(peer(), "lane-a", "Kick", LaneRole::Master, "Kick Track", 1)
            .unwrap();
        coordinator.on_bye("shutdown");
        assert!(coordinator.lane_assignments().is_empty());
    }

    #[test]
    fn heartbeat_emits_ping_when_streaming() {
        let coordinator = welcomed_coordinator();
        match coordinator.tick_heartbeat() {
            HeartbeatTick::Ping(packet) => assert_eq!(packet.addr.port(), 7788),
            other => panic!("expected Ping, got {other:?}"),
        }
    }

    #[test]
    fn heartbeat_idle_before_welcome() {
        let coordinator = HandshakeCoordinator::new("s-t".into(), false);
        assert!(matches!(coordinator.tick_heartbeat(), HeartbeatTick::Idle));
    }

    #[test]
    fn pong_resets_miss_counter() {
        let coordinator = welcomed_coordinator();
        let _ = coordinator.tick_heartbeat();
        let _ = coordinator.tick_heartbeat();
        coordinator.on_pong(2);
        match coordinator.tick_heartbeat() {
            HeartbeatTick::Ping(_) => {}
            other => panic!("expected Ping after pong reset, got {other:?}"),
        }
    }

    #[test]
    fn three_consecutive_misses_trigger_peer_down() {
        let coordinator = welcomed_coordinator();
        assert!(matches!(coordinator.tick_heartbeat(), HeartbeatTick::Ping(_)));
        assert!(matches!(coordinator.tick_heartbeat(), HeartbeatTick::Ping(_)));
        match coordinator.tick_heartbeat() {
            HeartbeatTick::PeerDown { missed, outbound } => {
                assert_eq!(missed, HEARTBEAT_MISS_THRESHOLD);
                assert!(outbound.is_some());
            }
            other => panic!("expected PeerDown, got {other:?}"),
        }
        assert_eq!(coordinator.snapshot().state, "listening");
    }

    #[test]
    fn on_ping_returns_pong_to_hub_port() {
        let coordinator = welcomed_coordinator();
        let reply = coordinator
            .on_ping(peer(), 42, 12345)
            .expect("pong expected");
        assert_eq!(reply.addr.port(), 7788);
    }

    #[test]
    fn prepare_bye_emits_to_hub_port_when_peer_known() {
        let coordinator = welcomed_coordinator();
        let packet = coordinator.prepare_bye("closing").expect("bye expected");
        assert_eq!(packet.addr.port(), 7788);
    }

    #[test]
    fn prepare_bye_returns_none_when_no_peer() {
        let coordinator = HandshakeCoordinator::new("s-t".into(), false);
        assert!(coordinator.prepare_bye("closing").is_none());
    }
}
