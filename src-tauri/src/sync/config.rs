use std::{
    fs,
    net::{IpAddr, Ipv4Addr, SocketAddr},
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};

pub const BOOTSTRAP_SCHEMA_VERSION: u32 = 1;
const APP_PORT_RANGE: std::ops::RangeInclusive<u16> = 9100..=9119;
const LEGACY_PORT: u16 = 7777;
const LOOPBACK: IpAddr = IpAddr::V4(Ipv4Addr::new(127, 0, 0, 1));

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct HandshakeBootstrap {
    #[serde(default)]
    pub schema_version: u32,
    #[serde(default)]
    pub app_inbound_port: Option<u16>,
    #[serde(default)]
    pub hub_inbound_port: Option<u16>,
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub app_pid: Option<u32>,
    #[serde(default)]
    pub hub_started_at_ms: Option<u64>,
    #[serde(default)]
    pub app_started_at_ms: Option<u64>,
}

#[derive(Debug, Clone)]
pub struct ConfigProvider {
    handshake_path: PathBuf,
    session_id: String,
    pinned_port: Option<u16>,
    legacy_mode: bool,
    app_started_at_ms: u64,
}

impl ConfigProvider {
    pub fn new() -> Self {
        Self {
            handshake_path: resolve_handshake_path(),
            session_id: new_session_id(),
            pinned_port: read_env_port("AV_APP_PORT"),
            legacy_mode: read_env_flag("AV_LEGACY_SYNC"),
            app_started_at_ms: now_ms(),
        }
    }

    pub fn handshake_path(&self) -> &PathBuf {
        &self.handshake_path
    }

    pub fn session_id(&self) -> &str {
        &self.session_id
    }

    pub fn is_legacy_mode(&self) -> bool {
        self.legacy_mode
    }

    pub fn candidate_addrs(&self) -> Vec<SocketAddr> {
        if let Some(port) = self.pinned_port {
            return vec![SocketAddr::new(LOOPBACK, port)];
        }
        if self.legacy_mode {
            return vec![SocketAddr::new(LOOPBACK, LEGACY_PORT)];
        }
        APP_PORT_RANGE
            .map(|port| SocketAddr::new(LOOPBACK, port))
            .collect()
    }

    pub fn read_bootstrap(&self) -> HandshakeBootstrap {
        fs::read_to_string(&self.handshake_path)
            .ok()
            .and_then(|content| serde_json::from_str::<HandshakeBootstrap>(&content).ok())
            .unwrap_or_default()
    }

    pub fn persist_app_port(&self, port: u16) -> std::io::Result<()> {
        let mut bootstrap = self.read_bootstrap();
        bootstrap.schema_version = BOOTSTRAP_SCHEMA_VERSION;
        bootstrap.app_inbound_port = Some(port);
        bootstrap.session_id = Some(self.session_id.clone());
        bootstrap.app_pid = Some(std::process::id());
        bootstrap.app_started_at_ms = Some(self.app_started_at_ms);
        write_bootstrap(&self.handshake_path, &bootstrap)
    }
}

impl Default for ConfigProvider {
    fn default() -> Self {
        Self::new()
    }
}

fn resolve_handshake_path() -> PathBuf {
    if let Ok(path) = std::env::var("AV_HANDSHAKE_PATH") {
        return PathBuf::from(path);
    }
    #[cfg(windows)]
    {
        if let Ok(base) = std::env::var("LOCALAPPDATA") {
            return PathBuf::from(base).join("abletonvisual").join("handshake.json");
        }
    }
    #[cfg(not(windows))]
    {
        if let Ok(home) = std::env::var("HOME") {
            return PathBuf::from(home)
                .join(".local")
                .join("share")
                .join("abletonvisual")
                .join("handshake.json");
        }
    }
    std::env::temp_dir().join("abletonvisual").join("handshake.json")
}

fn read_env_port(name: &str) -> Option<u16> {
    std::env::var(name).ok()?.trim().parse::<u16>().ok()
}

fn read_env_flag(name: &str) -> bool {
    matches!(
        std::env::var(name).ok().as_deref().map(|v| v.trim()),
        Some("1") | Some("true") | Some("TRUE") | Some("yes")
    )
}

fn write_bootstrap(path: &PathBuf, bootstrap: &HandshakeBootstrap) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_vec_pretty(bootstrap)
        .map_err(|error| std::io::Error::new(std::io::ErrorKind::InvalidData, error))?;
    fs::write(path, json)
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn new_session_id() -> String {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos() as u64;
    let pid = std::process::id() as u64;
    let mixed = ts.wrapping_mul(0x9E37_79B9_7F4A_7C15).wrapping_add(pid);
    format!("s-{mixed:016x}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn candidate_addrs_cover_full_range_by_default() {
        let config = ConfigProvider {
            handshake_path: PathBuf::from("/tmp/nonexistent.json"),
            session_id: "s-test".into(),
            pinned_port: None,
            legacy_mode: false,
            app_started_at_ms: 0,
        };
        let addrs = config.candidate_addrs();
        assert_eq!(addrs.len(), 20);
        assert_eq!(addrs.first().unwrap().port(), 9100);
        assert_eq!(addrs.last().unwrap().port(), 9119);
    }

    #[test]
    fn pinned_port_short_circuits_scan() {
        let config = ConfigProvider {
            handshake_path: PathBuf::from("/tmp/nonexistent.json"),
            session_id: "s-test".into(),
            pinned_port: Some(9999),
            legacy_mode: false,
            app_started_at_ms: 0,
        };
        let addrs = config.candidate_addrs();
        assert_eq!(addrs.len(), 1);
        assert_eq!(addrs[0].port(), 9999);
    }

    #[test]
    fn legacy_mode_returns_legacy_port() {
        let config = ConfigProvider {
            handshake_path: PathBuf::from("/tmp/nonexistent.json"),
            session_id: "s-test".into(),
            pinned_port: None,
            legacy_mode: true,
            app_started_at_ms: 0,
        };
        let addrs = config.candidate_addrs();
        assert_eq!(addrs.len(), 1);
        assert_eq!(addrs[0].port(), LEGACY_PORT);
    }

    #[test]
    fn persist_app_port_preserves_hub_fields() {
        let tmp = std::env::temp_dir().join(format!(
            "av-handshake-test-{}.json",
            std::process::id()
        ));
        let seed = HandshakeBootstrap {
            schema_version: BOOTSTRAP_SCHEMA_VERSION,
            hub_inbound_port: Some(9142),
            hub_started_at_ms: Some(1000),
            ..Default::default()
        };
        write_bootstrap(&tmp, &seed).unwrap();

        let config = ConfigProvider {
            handshake_path: tmp.clone(),
            session_id: "s-merge".into(),
            pinned_port: None,
            legacy_mode: false,
            app_started_at_ms: 2000,
        };
        config.persist_app_port(9111).unwrap();

        let roundtrip = config.read_bootstrap();
        assert_eq!(roundtrip.app_inbound_port, Some(9111));
        assert_eq!(roundtrip.hub_inbound_port, Some(9142));
        assert_eq!(roundtrip.hub_started_at_ms, Some(1000));
        assert_eq!(roundtrip.app_started_at_ms, Some(2000));
        assert_eq!(roundtrip.session_id.as_deref(), Some("s-merge"));

        let _ = std::fs::remove_file(&tmp);
    }
}
