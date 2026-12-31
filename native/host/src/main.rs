use base64::{engine::general_purpose::STANDARD, Engine};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{self, BufRead, BufReader, Read, Write},
    sync::{
        mpsc::{sync_channel, SyncSender},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use sysinfo::System;

mod memory;
mod token_scan;
#[cfg(windows)]
mod windows_sessions;

type Sessions = Arc<Mutex<HashMap<String, Session>>>;
type Output = SyncSender<Value>;
const MAX_FRAME: usize = 2 * 1024 * 1024;

struct Session {
    master: Box<dyn MasterPty + Send>,
    input: SyncSender<Vec<u8>>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

fn capacity(total: u64, used: u64, available: u64) -> Value {
    if total == 0 {
        return Value::Null;
    }
    let used = used.min(total);
    json!({"totalBytes": total, "usedBytes": used, "availableBytes": available.min(total),
        "usedPercent": (used as f64 / total as f64 * 1000.0).round() / 10.0})
}

struct Monitoring {
    system: System,
    latest: Option<(String, Instant, Value)>,
    sampled: bool,
}

impl Monitoring {
    fn new() -> Self {
        Self {
            system: System::new(),
            latest: None,
            sampled: false,
        }
    }
    fn sample(&mut self, path: &str) -> Value {
        if let Some((previous, at, value)) = &self.latest {
            if previous == path && at.elapsed() < Duration::from_secs(1) {
                return value.clone();
            }
        }
        if !self.sampled {
            self.system.refresh_cpu_all();
            thread::sleep(sysinfo::MINIMUM_CPU_UPDATE_INTERVAL);
            self.sampled = true;
        }
        self.system.refresh_cpu_all();
        self.system.refresh_memory();
        let mut disk = json!({"path": path});
        if let (true, Ok(total), Ok(free), Ok(available)) = (
            std::path::Path::new(path).exists(),
            fs2::total_space(path),
            fs2::free_space(path),
            fs2::available_space(path),
        ) {
            if let Some(values) = capacity(total, total.saturating_sub(free), available).as_object()
            {
                disk.as_object_mut().unwrap().extend(values.clone());
            }
        }
        let value = json!({
            "observedAt": SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64,
            "cpu": {"usedPercent": (self.system.global_cpu_usage() as f64 * 10.0).round() / 10.0,
                "cores": self.system.cpus().len(), "model": self.system.cpus().first().map(|cpu| cpu.brand()).unwrap_or("")},
            "memory": memory::sample(&self.system), "disk": disk,
        });
        self.latest = Some((path.into(), Instant::now(), value.clone()));
        value
    }
}

fn text<'a>(request: &'a Value, key: &str) -> Result<&'a str, String> {
    request[key]
        .as_str()
        .ok_or_else(|| format!("Missing {key}"))
}

fn size(request: &Value) -> Result<PtySize, String> {
    let cols = request["cols"]
        .as_u64()
        .filter(|n| (10..=500).contains(n))
        .ok_or("Invalid columns")?;
    let rows = request["rows"]
        .as_u64()
        .filter(|n| (3..=200).contains(n))
        .ok_or("Invalid rows")?;
    Ok(PtySize {
        cols: cols as u16,
        rows: rows as u16,
        pixel_width: 0,
        pixel_height: 0,
    })
}

fn pty_writer(master: &dyn MasterPty) -> Result<Box<dyn Write + Send>, String> {
    #[cfg(unix)]
    {
        use std::os::fd::BorrowedFd;
        let descriptor = master.as_raw_fd().ok_or("Missing PTY descriptor")?;
        // SAFETY: master owns this live descriptor throughout the borrow and duplication.
        let descriptor = unsafe { BorrowedFd::borrow_raw(descriptor) }
            .try_clone_to_owned()
            .map_err(|_| "Cannot duplicate PTY writer")?;
        // portable-pty's Unix writer injects newline+EOF on drop. A viewer disconnect
        // must only close its fd, never send EOF through tmux into the user's shell.
        Ok(Box::new(std::fs::File::from(descriptor)))
    }
    #[cfg(not(unix))]
    {
        master.take_writer().map_err(|_| "Cannot write PTY".into())
    }
}

fn open_pty(request: &Value, sessions: &Sessions, output: &Output) -> Result<Value, String> {
    let channel = text(request, "channel")?.to_string();
    if channel.len() > 128 || channel.is_empty() {
        return Err("Invalid channel".into());
    }
    let mut active = sessions.lock().unwrap();
    if active.len() >= 256 || active.contains_key(&channel) {
        return Err("PTY capacity reached".into());
    }
    let mut command = CommandBuilder::new(text(request, "command")?);
    for argument in request["args"].as_array().ok_or("Missing arguments")? {
        command.arg(argument.as_str().ok_or("Invalid argument")?);
    }
    command.cwd(text(request, "cwd")?);
    command.env_clear();
    for (key, value) in request["env"].as_object().ok_or("Missing environment")? {
        command.env(key, value.as_str().ok_or("Invalid environment")?);
    }
    let pair = native_pty_system()
        .openpty(size(request)?)
        .map_err(|_| "Cannot create PTY")?;
    // Prepare pipe handles before launch, so a failure cannot orphan a child process.
    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|_| "Cannot read PTY")?;
    let mut writer = pty_writer(pair.master.as_ref())?;
    let mut child = pair
        .slave
        .spawn_command(command)
        .map_err(|_| "Cannot launch PTY command")?;
    let pid = child.process_id();
    let (input, writes) = sync_channel::<Vec<u8>>(4);
    active.insert(
        channel.clone(),
        Session {
            master: pair.master,
            input,
            killer: child.clone_killer(),
        },
    );
    drop(pair.slave);
    drop(active);
    thread::spawn(move || {
        for data in writes {
            if writer.write_all(&data).is_err() {
                break;
            }
        }
    });
    let sessions = Arc::clone(sessions);
    let output = output.clone();
    thread::spawn(move || {
        let mut buffer = [0; 4096];
        while let Ok(count) = reader.read(&mut buffer) {
            if count == 0 {
                break;
            }
            if output.send(json!({"event": "pty-data", "channel": channel, "data": STANDARD.encode(&buffer[..count])})).is_err() { break; }
        }
        let _ = child.kill();
        let exit = child.wait().map(|status| status.exit_code()).unwrap_or(1);
        sessions.lock().unwrap().remove(&channel);
        let _ = output.send(json!({"event": "pty-exit", "channel": channel, "exitCode": exit}));
    });
    Ok(json!({"pid": pid}))
}

fn control(request: &Value, sessions: &Sessions) -> Result<Value, String> {
    let channel = text(request, "channel")?;
    let mut active = sessions.lock().unwrap();
    if request["type"] == "pty-close" {
        if let Some(mut session) = active.remove(channel) {
            let _ = session.killer.kill();
        }
        return Ok(json!({"ok": true}));
    }
    let session = active.get_mut(channel).ok_or("PTY unavailable")?;
    match request["type"].as_str() {
        Some("pty-write") => {
            let data = text(request, "data")?;
            if data.len() > 128 * 1024 {
                return Err("PTY input too large".into());
            }
            if session.input.try_send(data.as_bytes().to_vec()).is_err() {
                if let Some(mut session) = active.remove(channel) {
                    let _ = session.killer.kill();
                }
                return Err("PTY input queue full".into());
            }
        }
        Some("pty-resize") => session
            .master
            .resize(size(request)?)
            .map_err(|_| "Cannot resize PTY")?,
        _ => return Err("Unknown operation".into()),
    }
    Ok(json!({"ok": true}))
}

fn reply(output: &Output, id: &Value, result: Result<Value, String>) {
    if !id.is_string() {
        return;
    }
    let value = match result {
        Ok(result) => json!({"id": id, "result": result}),
        Err(error) => json!({"id": id, "error": error}),
    };
    let _ = output.send(value);
}

fn main() {
    if std::env::args().nth(1).as_deref() == Some("--token-scan") {
        if token_scan::run().is_err() {
            std::process::exit(1);
        }
        return;
    }
    if std::env::args().nth(1).as_deref() == Some("--version") {
        println!(
            "harbor-host {}",
            option_env!("HARBOR_VERSION").unwrap_or("dev")
        );
        return;
    }
    #[cfg(windows)]
    {
        let mut args = std::env::args().skip(1);
        if let Some(mode) = args.next() {
            if mode == "--windows-session-capabilities" && args.next().is_none() {
                println!(
                    "{}",
                    json!({"runtime": "windows-conpty", "protocol": 1, "windowsSessionsV1": true})
                );
                return;
            }
            if !matches!(
                mode.as_str(),
                "--windows-session-owner" | "--windows-session-client"
            ) {
                std::process::exit(2);
            }
            let Some(key) = args.next() else {
                std::process::exit(2);
            };
            if args.next().is_some() || windows_sessions::run(&mode, &key).is_err() {
                std::process::exit(1);
            }
            return;
        }
    }
    let (output, messages) = sync_channel::<Value>(64);
    thread::spawn(move || {
        let mut stdout = io::BufWriter::new(io::stdout().lock());
        for message in messages {
            if serde_json::to_writer(&mut stdout, &message).is_err()
                || stdout.write_all(b"\n").is_err()
                || stdout.flush().is_err()
            {
                break;
            }
        }
    });
    let _ = output
        .send(json!({"type": "ready", "protocol": 1, "runtime": "rust-host", "tokenScanV1": true}));
    let sessions: Sessions = Arc::new(Mutex::new(HashMap::new()));
    let (samples, requests) = sync_channel::<Value>(64);
    let metrics_output = output.clone();
    thread::spawn(move || {
        let mut monitoring = Monitoring::new();
        for request in requests {
            let path = request["path"].as_str().unwrap();
            reply(&metrics_output, &request["id"], Ok(monitoring.sample(path)));
        }
    });
    let mut reader = BufReader::new(io::stdin().lock());
    loop {
        let mut line = Vec::new();
        match Read::by_ref(&mut reader)
            .take((MAX_FRAME + 1) as u64)
            .read_until(b'\n', &mut line)
        {
            Ok(0) | Err(_) => break,
            Ok(_) if line.len() > MAX_FRAME || !line.ends_with(b"\n") => break,
            _ => {}
        }
        let request: Value = match serde_json::from_slice(&line) {
            Ok(value) => value,
            Err(_) => continue,
        };
        if request["type"] == "monitor" {
            if !matches!(text(&request, "path"), Ok(path) if path.len() <= 4096) {
                reply(&output, &request["id"], Err("Invalid path".into()));
                continue;
            }
            if let Err(error) = samples.try_send(request) {
                let (std::sync::mpsc::TrySendError::Full(request)
                | std::sync::mpsc::TrySendError::Disconnected(request)) = error;
                reply(&output, &request["id"], Err("Monitoring queue full".into()));
            }
        } else {
            let result = if request["type"] == "pty-open" {
                open_pty(&request, &sessions, &output)
            } else {
                control(&request, &sessions)
            };
            reply(&output, &request["id"], result);
        }
    }
    for (_, mut session) in sessions.lock().unwrap().drain() {
        let _ = session.killer.kill();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn metrics_bound_capacity_and_preserve_unknown_values() {
        assert!(capacity(0, 0, 0).is_null());
        assert_eq!(
            capacity(100, 200, 300),
            json!({"totalBytes":100,"usedBytes":100,"availableBytes":100,"usedPercent":100.0})
        );
        let mut monitoring = Monitoring::new();
        let path = std::env::current_dir().unwrap();
        let first = monitoring.sample(path.to_str().unwrap());
        assert!(first["memory"]["totalBytes"].as_u64().unwrap() > 0);
        assert_eq!(first, monitoring.sample(path.to_str().unwrap()));
        let missing = std::env::temp_dir().join(format!(
            "missing-harbor-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        assert!(!missing.exists());
        assert!(monitoring.sample(missing.to_str().unwrap())["disk"]["totalBytes"].is_null());
    }
    #[test]
    fn pty_rejects_invalid_dimensions_and_missing_commands() {
        assert!(size(&json!({"cols":0,"rows":35})).is_err());
        let sessions = Arc::new(Mutex::new(HashMap::new()));
        let (output, _) = sync_channel(4);
        assert!(open_pty(
            &json!({"channel":"x","cols":120,"rows":35}),
            &sessions,
            &output
        )
        .is_err());
        assert!(sessions.lock().unwrap().is_empty());
    }
}
