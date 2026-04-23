use std::{
    fs::{File, OpenOptions},
    io::{Seek, SeekFrom, Write},
    path::PathBuf,
    sync::Mutex as StdMutex,
    time::{SystemTime, UNIX_EPOCH},
};

use once_cell::sync::Lazy;

const MAX_LOG_BYTES: u64 = 10 * 1024 * 1024;

static LOG_FILE: Lazy<StdMutex<Option<File>>> = Lazy::new(|| StdMutex::new(None));

pub fn runtime_log_path() -> PathBuf {
    std::env::temp_dir()
        .join("abletonvisual")
        .join("runtime.log")
}

pub fn init() {
    let path = runtime_log_path();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let file = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(&path);
    match file {
        Ok(f) => {
            *LOG_FILE.lock().unwrap() = Some(f);
            append("info", "boot", &format!("runtime log opened at {}", path.display()));
        }
        Err(_) => {
            *LOG_FILE.lock().unwrap() = None;
        }
    }
}

pub fn append(level: &str, source: &str, message: &str) {
    let ts = now_iso();
    let line = format!(
        "{{\"t\":\"{}\",\"level\":\"{}\",\"source\":\"{}\",\"message\":{}}}\n",
        ts,
        escape_json(level),
        escape_json(source),
        serde_json::to_string(message).unwrap_or_else(|_| "\"\"".into())
    );
    let mut guard = match LOG_FILE.lock() {
        Ok(g) => g,
        Err(_) => return,
    };
    let Some(file) = guard.as_mut() else { return };
    if let Ok(size) = file.seek(SeekFrom::End(0)) {
        if size > MAX_LOG_BYTES {
            let _ = file.set_len(0);
            let _ = file.seek(SeekFrom::Start(0));
        }
    }
    let _ = file.write_all(line.as_bytes());
}

fn now_iso() -> String {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    let total_ms = now.as_millis() as u64;
    let secs = total_ms / 1000;
    let ms = (total_ms % 1000) as u32;
    let (y, mo, d, h, mi, s) = split_epoch_utc(secs);
    format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z", y, mo, d, h, mi, s, ms)
}

fn split_epoch_utc(mut secs: u64) -> (u32, u32, u32, u32, u32, u32) {
    let s = (secs % 60) as u32;
    secs /= 60;
    let mi = (secs % 60) as u32;
    secs /= 60;
    let h = (secs % 24) as u32;
    let mut days = secs / 24;
    let mut y = 1970u32;
    loop {
        let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
        let days_in_year = if leap { 366 } else { 365 };
        if days < days_in_year as u64 {
            break;
        }
        days -= days_in_year as u64;
        y += 1;
    }
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let months = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    let mut mo = 0u32;
    for (i, &dim) in months.iter().enumerate() {
        if (days as u32) < dim {
            mo = (i + 1) as u32;
            break;
        }
        days -= dim as u64;
    }
    let d = (days as u32) + 1;
    (y, mo, d, h, mi, s)
}

fn escape_json(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}
