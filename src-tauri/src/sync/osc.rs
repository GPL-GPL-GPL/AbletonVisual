use anyhow::{Result, anyhow};
use rosc::{OscMessage, OscPacket, OscType};

use crate::models::{LaneEvent, LaneEventType, LaneFrame, LaneRole};

#[derive(Debug, Clone)]
pub enum SyncMessage {
    Register {
        lane_id: String,
        lane_name: String,
        role: LaneRole,
        track_name: String,
    },
    Frame(LaneFrame),
    Event(LaneEvent),
    Transport {
        bpm: Option<f32>,
        is_playing: bool,
        beat_phase: f32,
        bar_phase: f32,
    },
    Section {
        section_name: Option<String>,
        section_progress: f32,
    },
    Debug {
        lane_id: String,
        level: String,
        message: String,
    },
    Hello {
        schema_version: u32,
        hub_version: String,
        hub_inbound_port: u16,
        nonce: i32,
    },
    Bye {
        session_id: String,
        reason: String,
    },
    LaneRegister {
        session_id: String,
        lane_id: String,
        lane_name: String,
        claimed_role: LaneRole,
        track_name: String,
        nonce: i32,
    },
    Ping {
        #[allow(dead_code)]
        session_id: String,
        seq: u32,
        ts_ms: u64,
    },
    Pong {
        #[allow(dead_code)]
        session_id: String,
        seq: u32,
        #[allow(dead_code)]
        ts_ms: u64,
    },
}


pub fn parse_packet(bytes: &[u8]) -> Result<Vec<SyncMessage>> {
    let (_, packet) = rosc::decoder::decode_udp(bytes)?;
    let mut messages = Vec::new();
    collect_messages(packet, &mut messages)?;
    Ok(messages)
}

fn collect_messages(packet: OscPacket, messages: &mut Vec<SyncMessage>) -> Result<()> {
    match packet {
        OscPacket::Message(message) => {
            if let Some(parsed) = parse_message(message)? {
                messages.push(parsed);
            }
        }
        OscPacket::Bundle(bundle) => {
            for packet in bundle.content {
                collect_messages(packet, messages)?;
            }
        }
    }
    Ok(())
}

fn parse_message(message: OscMessage) -> Result<Option<SyncMessage>> {
    let args = message.args;
    let parsed = match normalize_addr(&message.addr) {
        "/av/lane/register" => {
            if args.len() < 4 {
                return Err(anyhow!("lane register requires 4 arguments"));
            }
            Some(SyncMessage::Register {
                lane_id: coerce_string(&args[0])?,
                lane_name: coerce_string(&args[1])?,
                role: coerce_role(&args[2])?,
                track_name: coerce_string(&args[3])?,
            })
        }
        "/av/lane/frame" => {
            if args.len() < 14 {
                return Err(anyhow!("lane frame requires 14 arguments"));
            }
            Some(SyncMessage::Frame(LaneFrame {
                lane_id: coerce_string(&args[0])?,
                timestamp_ms: 0,
                level: coerce_f32(&args[1])?,
                rms: coerce_f32(&args[2])?,
                peak: coerce_f32(&args[3])?,
                sub: coerce_f32(&args[4])?,
                bass: coerce_f32(&args[5])?,
                low_mid: coerce_f32(&args[6])?,
                high_mid: coerce_f32(&args[7])?,
                presence: coerce_f32(&args[8])?,
                air: coerce_f32(&args[9])?,
                centroid: coerce_f32(&args[10])?,
                flux: coerce_f32(&args[11])?,
                gate: coerce_f32(&args[12])?,
                sustain: coerce_f32(&args[13])?,
            }))
        }
        "/av/lane/event" => {
            if args.len() < 3 {
                return Err(anyhow!("lane event requires 3 arguments"));
            }
            Some(SyncMessage::Event(LaneEvent {
                lane_id: coerce_string(&args[0])?,
                timestamp_ms: 0,
                kind: coerce_event_type(&args[1])?,
                strength: coerce_f32(&args[2])?,
            }))
        }
        "/av/master/transport" => {
            if args.len() < 4 {
                return Err(anyhow!("master transport requires 4 arguments"));
            }
            Some(SyncMessage::Transport {
                bpm: Some(coerce_f32(&args[0])?),
                is_playing: coerce_bool(&args[1])?,
                beat_phase: coerce_f32(&args[2])?,
                bar_phase: coerce_f32(&args[3])?,
            })
        }
        "/av/master/section" => {
            if args.len() < 2 {
                return Err(anyhow!("master section requires 2 arguments"));
            }
            Some(SyncMessage::Section {
                section_name: Some(coerce_string(&args[0])?),
                section_progress: coerce_f32(&args[1])?,
            })
        }
        "/av/debug" => {
            if args.len() < 3 {
                return Err(anyhow!("debug requires 3 arguments"));
            }
            Some(SyncMessage::Debug {
                lane_id: coerce_string(&args[0])?,
                level: coerce_string(&args[1])?,
                message: coerce_string(&args[2])?,
            })
        }
        "/av/hs/hello" => {
            if args.len() < 4 {
                return Err(anyhow!("hello requires 4 arguments"));
            }
            let port = coerce_f32(&args[2])?.round();
            if !(1.0..=65535.0).contains(&port) {
                return Err(anyhow!("hello hub_inbound_port out of range"));
            }
            Some(SyncMessage::Hello {
                schema_version: coerce_f32(&args[0])?.round() as u32,
                hub_version: coerce_string(&args[1])?,
                hub_inbound_port: port as u16,
                nonce: coerce_f32(&args[3])?.round() as i32,
            })
        }
        "/av/hs/bye" => {
            if args.len() < 2 {
                return Err(anyhow!("bye requires 2 arguments"));
            }
            Some(SyncMessage::Bye {
                session_id: coerce_string(&args[0])?,
                reason: coerce_string(&args[1])?,
            })
        }
        "/av/hs/lane_register" => {
            if args.len() < 6 {
                return Err(anyhow!("lane_register requires 6 arguments"));
            }
            Some(SyncMessage::LaneRegister {
                session_id: coerce_string(&args[0])?,
                lane_id: coerce_string(&args[1])?,
                lane_name: coerce_string(&args[2])?,
                claimed_role: coerce_role(&args[3])?,
                track_name: coerce_string(&args[4])?,
                nonce: coerce_f32(&args[5])?.round() as i32,
            })
        }
        "/av/hs/ping" => {
            if args.len() < 3 {
                return Err(anyhow!("ping requires 3 arguments"));
            }
            Some(SyncMessage::Ping {
                session_id: coerce_string(&args[0])?,
                seq: coerce_f32(&args[1])?.round().max(0.0) as u32,
                ts_ms: coerce_f32(&args[2])?.round().max(0.0) as u64,
            })
        }
        "/av/hs/pong" => {
            if args.len() < 3 {
                return Err(anyhow!("pong requires 3 arguments"));
            }
            Some(SyncMessage::Pong {
                session_id: coerce_string(&args[0])?,
                seq: coerce_f32(&args[1])?.round().max(0.0) as u32,
                ts_ms: coerce_f32(&args[2])?.round().max(0.0) as u64,
            })
        }
        _ => None,
    };

    Ok(parsed)
}

fn normalize_addr(addr: &str) -> &str {
    addr.strip_suffix("/list").unwrap_or(addr)
}

fn coerce_string(value: &OscType) -> Result<String> {
    match value {
        OscType::String(value) => Ok(value.clone()),
        OscType::Int(value) => Ok(value.to_string()),
        OscType::Long(value) => Ok(value.to_string()),
        OscType::Float(value) => Ok(value.to_string()),
        OscType::Double(value) => Ok(value.to_string()),
        OscType::Bool(value) => Ok(if *value { "1" } else { "0" }.to_string()),
        _ => Err(anyhow!("expected string-compatible OSC value")),
    }
}

fn coerce_f32(value: &OscType) -> Result<f32> {
    match value {
        OscType::Float(value) => Ok(*value),
        OscType::Double(value) => Ok(*value as f32),
        OscType::Int(value) => Ok(*value as f32),
        OscType::Long(value) => Ok(*value as f32),
        OscType::Bool(value) => Ok(if *value { 1.0 } else { 0.0 }),
        OscType::String(value) => value
            .trim()
            .parse::<f32>()
            .map_err(|_| anyhow!("expected numeric OSC value")),
        _ => Err(anyhow!("expected numeric OSC value")),
    }
}

fn coerce_bool(value: &OscType) -> Result<bool> {
    match value {
        OscType::Bool(value) => Ok(*value),
        OscType::Int(value) => Ok(*value != 0),
        OscType::Long(value) => Ok(*value != 0),
        OscType::Float(value) => Ok(*value >= 0.5),
        OscType::Double(value) => Ok(*value >= 0.5),
        OscType::String(value) => match value.trim().to_ascii_lowercase().as_str() {
            "1" | "true" | "playing" | "on" => Ok(true),
            "0" | "false" | "paused" | "off" => Ok(false),
            _ => Err(anyhow!("expected bool-compatible OSC value")),
        },
        _ => Err(anyhow!("expected bool-compatible OSC value")),
    }
}

fn coerce_role(value: &OscType) -> Result<LaneRole> {
    match coerce_string(value)?.trim().to_ascii_lowercase().as_str() {
        "lane" => Ok(LaneRole::Lane),
        "master" => Ok(LaneRole::Master),
        other => Err(anyhow!("unsupported lane role: {other}")),
    }
}

fn coerce_event_type(value: &OscType) -> Result<LaneEventType> {
    match coerce_string(value)?.trim().to_ascii_lowercase().as_str() {
        "attack" => Ok(LaneEventType::Attack),
        "release" => Ok(LaneEventType::Release),
        "hit" => Ok(LaneEventType::Hit),
        other => Err(anyhow!("unsupported lane event type: {other}")),
    }
}

#[cfg(test)]
mod tests {
    use rosc::{OscMessage, OscPacket, OscType, encoder};

    use super::{SyncMessage, parse_packet};
    use crate::models::{LaneEventType, LaneRole};

    #[test]
    fn parses_lane_register_messages() {
        let packet = OscPacket::Message(OscMessage {
            addr: "/av/lane/register".into(),
            args: vec![
                OscType::String("hats-id-001".into()),
                OscType::String("Hats".into()),
                OscType::String("lane".into()),
                OscType::String("Hat Track".into()),
            ],
        });
        let encoded = encoder::encode(&packet).expect("expected encoded packet");
        let parsed = parse_packet(&encoded).expect("expected parsed packet");
        assert!(matches!(
            parsed.first(),
            Some(SyncMessage::Register {
                lane_id,
                lane_name,
                role: LaneRole::Lane,
                track_name
            }) if lane_id == "hats-id-001" && lane_name == "Hats" && track_name == "Hat Track"
        ));
    }

    #[test]
    fn parses_lane_frame_messages() {
        let packet = OscPacket::Message(OscMessage {
            addr: "/av/lane/frame".into(),
            args: vec![
                OscType::String("bass-id-001".into()),
                OscType::Float(0.5),
                OscType::Float(0.4),
                OscType::Float(0.7),
                OscType::Float(0.8),
                OscType::Float(0.6),
                OscType::Float(0.3),
                OscType::Float(0.2),
                OscType::Float(0.1),
                OscType::Float(0.05),
                OscType::Float(0.45),
                OscType::Float(0.2),
                OscType::Float(1.0),
                OscType::Float(0.9),
            ],
        });
        let encoded = encoder::encode(&packet).expect("expected encoded packet");
        let parsed = parse_packet(&encoded).expect("expected parsed packet");
        assert!(matches!(parsed.first(), Some(SyncMessage::Frame(frame)) if frame.lane_id == "bass-id-001"));
    }

    #[test]
    fn parses_lane_events_and_master_transport_from_strings() {
        let bundle = OscPacket::Bundle(rosc::OscBundle {
            timetag: (0, 1).into(),
            content: vec![
                OscPacket::Message(OscMessage {
                    addr: "/av/lane/event".into(),
                    args: vec![
                        OscType::String("kick-id-001".into()),
                        OscType::String("hit".into()),
                        OscType::String("0.9".into()),
                    ],
                }),
                OscPacket::Message(OscMessage {
                    addr: "/av/master/transport/list".into(),
                    args: vec![
                        OscType::String("128".into()),
                        OscType::String("1".into()),
                        OscType::String("0.25".into()),
                        OscType::String("0.5".into()),
                    ],
                }),
            ],
        });
        let encoded = encoder::encode(&bundle).expect("expected encoded packet");
        let parsed = parse_packet(&encoded).expect("expected parsed packet");
        assert!(matches!(
            parsed.first(),
            Some(SyncMessage::Event(event))
                if event.lane_id == "kick-id-001" && event.kind == LaneEventType::Hit
        ));
        assert!(matches!(parsed.get(1), Some(SyncMessage::Transport { bpm: Some(value), .. }) if (*value - 128.0).abs() < f32::EPSILON));
    }
}
