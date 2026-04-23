use std::{net::SocketAddr, path::Path, sync::Arc};

use crate::{
    models::LaneRole,
    state::StateHub,
    sync::{
        handshake::{HandshakeCoordinator, HeartbeatTick, OutboundPacket},
        osc::SyncMessage,
    },
};

pub struct MessageRouter {
    hub: Arc<StateHub>,
    coordinator: Arc<HandshakeCoordinator>,
}

impl MessageRouter {
    pub fn new(hub: Arc<StateHub>, coordinator: Arc<HandshakeCoordinator>) -> Self {
        Self { hub, coordinator }
    }

    pub fn note_packet(&self, sender: SocketAddr, bytes: usize) {
        self.hub.note_packet(sender.to_string(), bytes);
    }

    pub fn route(&self, sender: SocketAddr, message: SyncMessage) -> Vec<OutboundPacket> {
        match message {
            SyncMessage::Hello {
                schema_version,
                hub_version,
                hub_inbound_port,
                nonce,
            } => {
                let (reply, accepted) =
                    self.coordinator
                        .on_hello(sender, schema_version, hub_inbound_port, nonce);
                let level = if accepted { "info" } else { "warn" };
                self.hub.record_debug(
                    level,
                    "handshake",
                    format!(
                        "hello from {sender} hub={hub_version} schema={schema_version} nonce={nonce} accepted={accepted}"
                    ),
                );
                self.hub.set_session(self.coordinator.snapshot());
                vec![reply]
            }
            SyncMessage::Bye { session_id, reason } => {
                self.coordinator.on_bye(&reason);
                self.hub.record_debug(
                    "info",
                    "handshake",
                    format!("bye from {sender} session={session_id} reason={reason}"),
                );
                self.hub.drop_all_lanes(&format!("peer bye: {reason}"));
                self.hub.set_session(self.coordinator.snapshot());
                Vec::new()
            }
            SyncMessage::Ping {
                session_id: _,
                seq,
                ts_ms,
            } => match self.coordinator.on_ping(sender, seq, ts_ms) {
                Some(reply) => vec![reply],
                None => Vec::new(),
            },
            SyncMessage::Pong {
                session_id: _,
                seq,
                ts_ms: _,
            } => {
                self.coordinator.on_pong(seq);
                Vec::new()
            }
            SyncMessage::LaneRegister {
                session_id,
                lane_id,
                lane_name,
                claimed_role,
                track_name,
                nonce,
            } => {
                let Some(result) = self.coordinator.on_lane_register(
                    sender,
                    &lane_id,
                    &lane_name,
                    claimed_role,
                    &track_name,
                    nonce,
                ) else {
                    self.hub.record_debug(
                        "warn",
                        "handshake",
                        format!(
                            "lane_register from {sender} dropped; no hub inbound port on record"
                        ),
                    );
                    return Vec::new();
                };
                self.hub.apply_sync_message(SyncMessage::Register {
                    lane_id: result.assignment.lane_id.clone(),
                    lane_name: result.assignment.lane_name.clone(),
                    role: result.assignment.assigned_role,
                    track_name: result.assignment.track_name.clone(),
                });
                let level = if result.downgraded { "warn" } else { "info" };
                let claimed = role_str(claimed_role);
                let assigned = role_str(result.assignment.assigned_role);
                self.hub.record_debug(
                    level,
                    "handshake",
                    format!(
                        "lane_register session={session_id} lane={lane_id} name={lane_name} claimed={claimed} assigned={assigned} nonce={nonce}"
                    ),
                );
                self.hub.set_session(self.coordinator.snapshot());
                vec![result.outbound]
            }
            streaming => {
                self.coordinator.note_streaming_packet();
                self.hub.apply_sync_message(streaming);
                self.hub.set_session(self.coordinator.snapshot());
                Vec::new()
            }
        }
    }

    pub fn tick_heartbeat(&self) -> Vec<OutboundPacket> {
        match self.coordinator.tick_heartbeat() {
            HeartbeatTick::Idle => Vec::new(),
            HeartbeatTick::Ping(outbound) => vec![outbound],
            HeartbeatTick::PeerDown { missed, outbound } => {
                self.hub.record_debug(
                    "warn",
                    "handshake",
                    format!("peer down: {missed} consecutive ping misses"),
                );
                self.hub.drop_all_lanes(&format!("peer timeout ({missed} misses)"));
                self.hub.set_session(self.coordinator.snapshot());
                outbound.into_iter().collect()
            }
        }
    }

    pub fn record_parse_error(&self, sender: SocketAddr, error: &anyhow::Error) {
        self.hub.note_parse_error();
        self.hub.record_debug(
            "warn",
            "osc",
            format!("failed to parse packet from {sender}: {error}"),
        );
    }

    pub fn record_listener_start(&self, addr: SocketAddr) {
        self.hub
            .record_debug("info", "osc", format!("listening for lane OSC on {addr}"));
        self.hub.set_session(self.coordinator.snapshot());
    }

    pub fn record_listener_stop(&self, error: &anyhow::Error) {
        self.hub
            .record_debug("error", "osc", format!("OSC listener stopped: {error}"));
    }

    pub fn record_bootstrap_persisted(&self, path: &Path, session_id: &str) {
        self.hub.record_debug(
            "info",
            "handshake",
            format!(
                "wrote bootstrap {} (session {session_id})",
                path.display()
            ),
        );
    }

    pub fn record_bootstrap_error(&self, path: &Path, error: &std::io::Error) {
        self.hub.record_debug(
            "warn",
            "handshake",
            format!("failed to write bootstrap {}: {error}", path.display()),
        );
    }
}

fn role_str(role: LaneRole) -> &'static str {
    match role {
        LaneRole::Master => "master",
        LaneRole::Lane => "lane",
    }
}
