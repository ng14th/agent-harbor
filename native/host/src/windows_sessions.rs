//! Local Windows terminal owner. Browser/gateway clients never own the ConPTY.
use super::{pty_writer, size};
use base64::{engine::general_purpose::STANDARD, Engine};
use portable_pty::{native_pty_system, CommandBuilder, MasterPty};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, VecDeque},
    fs::{File, OpenOptions},
    io::{self, BufRead, BufReader, BufWriter, Read, Write},
    mem::size_of,
    os::windows::{
        fs::OpenOptionsExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    path::{Component, Path, PathBuf, Prefix},
    ptr::{null, null_mut},
    sync::{
        mpsc::{sync_channel, SyncSender},
        Arc, Mutex,
    },
    thread,
};
use windows_sys::Win32::{
    Foundation::{
        LocalFree, ERROR_BROKEN_PIPE, ERROR_FILE_NOT_FOUND, ERROR_NO_DATA, ERROR_PIPE_BUSY,
        ERROR_PIPE_CONNECTED, HANDLE, INVALID_HANDLE_VALUE,
    },
    Security::{
        Authorization::{
            ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW,
            SDDL_REVISION_1,
        },
        GetTokenInformation, TokenUser, SECURITY_ATTRIBUTES, TOKEN_QUERY, TOKEN_USER,
    },
    Storage::FileSystem::{
        FILE_FLAG_FIRST_PIPE_INSTANCE, PIPE_ACCESS_DUPLEX, SECURITY_IDENTIFICATION,
    },
    System::{
        JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        },
        Pipes::{
            ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, GetNamedPipeServerProcessId,
            PIPE_REJECT_REMOTE_CLIENTS,
        },
        SystemInformation::GetSystemDirectoryW,
        Threading::{
            GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION,
            PROCESS_SET_QUOTA, PROCESS_TERMINATE,
        },
    },
};

const REPLAY_BYTES: usize = 512 * 1024;
const FRAME_BYTES: usize = 256 * 1024;
const OUTPUT_PER_READ: usize = 16 * 1024;
const MAX_SESSIONS: usize = 8;
const UNAVAILABLE: &str = "owner-unavailable";

fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(Some(0)).collect()
}

fn checked_handle(raw: HANDLE) -> io::Result<OwnedHandle> {
    if raw.is_null() || raw == INVALID_HANDLE_VALUE {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: every caller passes a successful, newly owned Win32 handle.
    Ok(unsafe { OwnedHandle::from_raw_handle(raw) })
}

fn sid(process: HANDLE) -> io::Result<String> {
    let mut token = null_mut();
    if unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut token) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let token = checked_handle(token)?;
    let mut needed = 0;
    unsafe { GetTokenInformation(token.as_raw_handle(), TokenUser, null_mut(), 0, &mut needed) };
    if !(size_of::<TOKEN_USER>() as u32..=64 * 1024).contains(&needed) {
        return Err(io::Error::other("Invalid Windows token data"));
    }
    // usize alignment is sufficient for TOKEN_USER (pointer plus attributes).
    let mut storage = vec![0_usize; (needed as usize).div_ceil(size_of::<usize>())];
    if unsafe {
        GetTokenInformation(
            token.as_raw_handle(),
            TokenUser,
            storage.as_mut_ptr().cast(),
            needed,
            &mut needed,
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    let user = unsafe { &*storage.as_ptr().cast::<TOKEN_USER>() };
    let mut raw = null_mut();
    if unsafe { ConvertSidToStringSidW(user.User.Sid, &mut raw) } == 0 {
        return Err(io::Error::last_os_error());
    }
    // Windows SIDs are shorter than 256 UTF-16 code units.
    let units = (0..256).find(|n| unsafe { *raw.add(*n) } == 0);
    let result =
        units.map(|n| String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(raw, n) }));
    unsafe { LocalFree(raw.cast()) };
    result.ok_or_else(|| io::Error::other("Invalid Windows SID"))
}

fn pipe_name(key: &str, user: &str) -> io::Result<String> {
    if key.len() != 32 || !key.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(io::Error::other("Invalid Windows session owner address"));
    }
    Ok(format!(r"\\.\pipe\AgentHarbor-terminal-v1-{user}-{key}"))
}

fn listener(path: &str, user: &str) -> io::Result<File> {
    // Protected DACL grants access solely to the actual current user; no inherited ACEs.
    let sddl = wide(&format!("D:P(A;;GA;;;{user})"));
    let mut descriptor = null_mut();
    if unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(
            sddl.as_ptr(),
            SDDL_REVISION_1,
            &mut descriptor,
            null_mut(),
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    let attributes = SECURITY_ATTRIBUTES {
        nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor: descriptor,
        bInheritHandle: 0,
    };
    let path = wide(path);
    let raw = unsafe {
        CreateNamedPipeW(
            path.as_ptr(),
            PIPE_ACCESS_DUPLEX | FILE_FLAG_FIRST_PIPE_INSTANCE,
            PIPE_REJECT_REMOTE_CLIENTS,
            1,
            32 * 1024,
            32 * 1024,
            100,
            &attributes,
        )
    };
    let pipe = checked_handle(raw);
    unsafe { LocalFree(descriptor) };
    pipe.map(File::from)
}

fn connect(path: &str, user: &str) -> Result<File, String> {
    let mut retries = 4;
    let pipe = loop {
        match OpenOptions::new()
            .read(true)
            .write(true)
            .share_mode(0)
            .security_qos_flags(SECURITY_IDENTIFICATION)
            .open(path)
        {
            Ok(pipe) => break pipe,
            Err(error) if error.raw_os_error() == Some(ERROR_PIPE_BUSY as i32) && retries > 0 => {
                retries -= 1;
                thread::sleep(std::time::Duration::from_millis(12));
            }
            Err(error) if error.raw_os_error() == Some(ERROR_FILE_NOT_FOUND as i32) => {
                return Err(UNAVAILABLE.into());
            }
            Err(_) => return Err("Windows session pipe unavailable or busy".into()),
        }
    };
    // Prevent handing terminal input to a pipe pre-created by another Windows account.
    let mut pid = 0;
    if unsafe { GetNamedPipeServerProcessId(pipe.as_raw_handle(), &mut pid) } == 0 || pid == 0 {
        return Err("Cannot verify Windows session owner".into());
    }
    let owner = checked_handle(unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) })
        .map_err(|_| "Cannot verify Windows session owner")?;
    if sid(owner.as_raw_handle()).ok().as_deref() != Some(user) {
        return Err("Windows session owner user mismatch".into());
    }
    Ok(pipe)
}

fn frame(reader: &mut impl BufRead) -> io::Result<Option<Value>> {
    let mut bytes = Vec::new();
    let length = reader
        .take((FRAME_BYTES + 1) as u64)
        .read_until(b'\n', &mut bytes)?;
    if length == 0 {
        return Ok(None);
    }
    if length > FRAME_BYTES || !bytes.ends_with(b"\n") {
        return Err(io::Error::other("Invalid Windows session frame"));
    }
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(io::Error::other)
}

fn reply(writer: &mut impl Write, value: &Value) -> io::Result<()> {
    serde_json::to_writer(&mut *writer, value)?;
    writer.write_all(b"\n")?;
    writer.flush()
}

fn system_shell(shell: &str) -> Result<(PathBuf, &'static [&'static str]), String> {
    let mut dir = vec![0_u16; 32768];
    let units = unsafe { GetSystemDirectoryW(dir.as_mut_ptr(), dir.len() as u32) } as usize;
    if units == 0 || units >= dir.len() {
        return Err("Cannot find Windows system shell".into());
    }
    let base = PathBuf::from(String::from_utf16_lossy(&dir[..units]));
    match shell {
        "powershell" => Ok((
            base.join(r"WindowsPowerShell\v1.0\powershell.exe"),
            &["-NoLogo", "-NoProfile"],
        )),
        "cmd" => Ok((base.join("cmd.exe"), &["/D"])),
        _ => Err("Unsupported Windows shell".into()),
    }
}

fn job() -> Result<OwnedHandle, String> {
    let job = checked_handle(unsafe { CreateJobObjectW(null(), null()) })
        .map_err(|_| "Cannot create Windows shell job")?;
    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    let ok = unsafe {
        SetInformationJobObject(
            job.as_raw_handle(),
            JobObjectExtendedLimitInformation,
            (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        )
    };
    if ok == 0 {
        return Err("Cannot configure Windows shell job".into());
    }
    Ok(job)
}

fn join_job(job: &OwnedHandle, pid: u32) -> Result<(), String> {
    let process =
        checked_handle(unsafe { OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid) })
            .map_err(|_| "Cannot open Windows shell process")?;
    if unsafe { AssignProcessToJobObject(job.as_raw_handle(), process.as_raw_handle()) } == 0 {
        return Err("Cannot contain Windows shell in a Job Object".into());
    }
    Ok(())
}

#[derive(Default)]
struct Replay {
    start: u64,
    bytes: VecDeque<u8>,
    eof: bool,
    exit_code: Option<u32>,
}

impl Replay {
    fn push(&mut self, bytes: &[u8]) {
        self.bytes.extend(bytes);
        let drop = self.bytes.len().saturating_sub(REPLAY_BYTES);
        self.bytes.drain(..drop);
        self.start += drop as u64;
    }

    fn at(&self, requested: u64) -> Value {
        let end = self.start + self.bytes.len() as u64;
        let reset = requested < self.start || requested > end;
        let offset = if reset { self.start } else { requested };
        let chunk: Vec<_> = self
            .bytes
            .iter()
            .skip((offset - self.start) as usize)
            .take(OUTPUT_PER_READ)
            .copied()
            .collect();
        let cursor = offset + chunk.len() as u64;
        let exit_code = if self.eof && cursor == end {
            self.exit_code
        } else {
            None
        };
        json!({"data": STANDARD.encode(&chunk), "cursor": cursor, "reset": reset, "exitCode": exit_code})
    }
}

struct Session {
    master: Arc<Mutex<Option<Box<dyn MasterPty + Send>>>>,
    job: Arc<OwnedHandle>,
    input: SyncSender<Vec<u8>>,
    replay: Arc<Mutex<Replay>>,
    meta: Value,
}

fn field<'a>(request: &'a Value, key: &str) -> Result<&'a str, String> {
    request[key]
        .as_str()
        .ok_or_else(|| format!("Missing {key}"))
}

fn launch(request: &Value) -> Result<Session, String> {
    let id = field(request, "id")?;
    let name = field(request, "name")?.trim();
    let cwd = field(request, "cwd")?;
    let shell = field(request, "shell")?;
    let cwd_path = Path::new(cwd);
    // Only local drive-qualified paths are accepted; do not probe UNC/SMB paths.
    let drive = matches!(cwd_path.components().next(), Some(Component::Prefix(prefix))
        if matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)));
    let rest = id.strip_prefix("tm-").ok_or("Invalid Windows session ID")?;
    if rest.len() != 36
        || !rest.bytes().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            _ => b.is_ascii_hexdigit(),
        })
        || name.is_empty()
        || name.chars().count() > 80
        || cwd.len() > 32768
        || !drive
        || !cwd_path.is_absolute()
        || !cwd_path.is_dir()
    {
        return Err("Invalid Windows terminal metadata".into());
    }
    let (program, args) = system_shell(shell)?;
    let mut command = CommandBuilder::new(program);
    for arg in args {
        command.arg(arg);
    }
    command.cwd(cwd);
    // Do not propagate gateway/provider tokens to the persistent shell process.
    for (key, _) in std::env::vars_os() {
        let name = key.to_string_lossy().to_ascii_uppercase();
        if [
            "OPENAI_",
            "CODEX_",
            "ANTHROPIC_",
            "CLAUDE_",
            "GEMINI_",
            "HARBOR_",
        ]
        .iter()
        .any(|prefix| name.starts_with(prefix))
            || name == "GOOGLE_API_KEY"
        {
            command.env_remove(key);
        }
    }
    let pair = native_pty_system()
        .openpty(size(&json!({"cols":120,"rows":35}))?)
        .map_err(|_| "Cannot open Windows ConPTY")?;
    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|_| "Cannot read Windows ConPTY")?;
    let mut writer = pty_writer(pair.master.as_ref())?;
    let job = Arc::new(job()?);
    let mut child = pair
        .slave
        .spawn_command(command)
        .map_err(|_| "Cannot launch Windows shell")?;
    // Use the fixed shell variants with startup profiles disabled; fail closed if
    // job assignment is forbidden by the gateway's Windows execution environment.
    let assigned = child
        .process_id()
        .ok_or_else(|| "Missing Windows shell PID".to_string())
        .and_then(|pid| join_job(&job, pid).map(|()| pid));
    let pid = match assigned {
        Ok(pid) => pid,
        Err(error) => {
            let _ = child.kill();
            return Err(error);
        }
    };
    drop(pair.slave);
    let (input, writes) = sync_channel::<Vec<u8>>(16);
    thread::spawn(move || {
        for data in writes {
            if writer.write_all(&data).is_err() {
                break;
            }
        }
    });
    let replay = Arc::new(Mutex::new(Replay::default()));
    let output = replay.clone();
    thread::spawn(move || {
        let mut bytes = [0; 4096];
        loop {
            match reader.read(&mut bytes) {
                Ok(0) => break,
                Ok(n) => output.lock().unwrap().push(&bytes[..n]),
                Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }
        output.lock().unwrap().eof = true;
    });
    let master = Arc::new(Mutex::new(Some(pair.master)));
    let exiting_master = master.clone();
    let exit = replay.clone();
    let group = job.clone();
    thread::spawn(move || {
        let status = child.wait().map(|status| status.exit_code()).unwrap_or(1);
        // Stop children left behind when the controlling shell exits.
        unsafe { TerminateJobObject(group.as_raw_handle(), status) };
        exit.lock().unwrap().exit_code = Some(status);
        let finished = exiting_master.lock().unwrap().take();
        drop(finished);
    });
    let created = request["createdAt"].as_str().unwrap_or("");
    Ok(Session {
        master,
        job,
        input,
        replay,
        meta: json!({"id":id, "name":name, "provider":"shell", "kind":"agent", "accountId":null,
            "backend":"windows-conpty", "cwd":cwd, "shell":shell, "pid":pid, "createdAt":created}),
    })
}

impl Session {
    fn info(&self) -> Value {
        let running = self.replay.lock().unwrap().exit_code.is_none();
        let mut value = self.meta.clone();
        value["status"] = json!(if running { "running" } else { "stopped" });
        value["attachable"] = json!(running);
        value["statusKnown"] = json!(true);
        value
    }
}

fn operation(request: &Value, sessions: &mut HashMap<String, Session>) -> Result<Value, String> {
    match field(request, "type")? {
        "ping" => return Ok(json!({"protocol":1})),
        "list" => {
            let mut rows: Vec<_> = sessions.values().map(Session::info).collect();
            rows.sort_by(|a, b| b["createdAt"].as_str().cmp(&a["createdAt"].as_str()));
            return Ok(json!(rows));
        }
        "create" => {
            let id = field(request, "id")?;
            if let Some(session) = sessions.get(id) {
                return Ok(session.info());
            }
            if sessions.len() >= MAX_SESSIONS {
                return Err(format!("Tối đa {MAX_SESSIONS} phiên Windows, kể cả phiên đã dừng. Xóa phiên không dùng."));
            }
            let session = launch(request)?;
            let info = session.info();
            sessions.insert(id.to_string(), session);
            return Ok(info);
        }
        "remove" => {
            let id = field(request, "id")?;
            if let Some(session) = sessions.get(id) {
                if session.replay.lock().unwrap().exit_code.is_none()
                    && unsafe { TerminateJobObject(session.job.as_raw_handle(), 1) } == 0
                {
                    return Err("Cannot stop Windows shell".into());
                }
                sessions.remove(id);
                return Ok(json!(true));
            }
            return Ok(json!(false));
        }
        _ => {}
    }
    let id = field(request, "id")?;
    let session = sessions.get_mut(id).ok_or("Windows terminal not found")?;
    match field(request, "type")? {
        "read" => {
            let cursor = request["cursor"]
                .as_u64()
                .ok_or("Invalid Windows output cursor")?;
            Ok(session.replay.lock().unwrap().at(cursor))
        }
        "write" => {
            let data = field(request, "data")?;
            if data.len() > 128 * 1024 || session.input.try_send(data.as_bytes().to_vec()).is_err()
            {
                return Err("Windows terminal input unavailable or full".into());
            }
            Ok(json!(true))
        }
        "resize" => {
            session
                .master
                .lock()
                .unwrap()
                .as_ref()
                .ok_or("Windows terminal stopped")?
                .resize(size(request)?)
                .map_err(|_| "Cannot resize Windows terminal")?;
            Ok(json!(true))
        }
        _ => Err("Unknown Windows terminal operation".into()),
    }
}

fn owner(mut pipe: File) -> io::Result<()> {
    let mut sessions = HashMap::new();
    loop {
        let connected = unsafe { ConnectNamedPipe(pipe.as_raw_handle(), null_mut()) } != 0;
        if !connected {
            let error = io::Error::last_os_error();
            match error.raw_os_error().map(|code| code as u32) {
                Some(ERROR_PIPE_CONNECTED) => {}
                Some(ERROR_NO_DATA) | Some(ERROR_BROKEN_PIPE) => {
                    unsafe { DisconnectNamedPipe(pipe.as_raw_handle()) };
                    continue;
                }
                _ => return Err(error),
            }
        }
        // One local authenticated operation at a time. The same-account bridge is
        // bounded by the gateway RPC timeout and acknowledges before disconnect.
        let request = frame(&mut BufReader::new(&mut pipe));
        if let Ok(Some(request)) = request {
            let message = match operation(&request, &mut sessions) {
                Ok(result) => json!({"result":result}),
                Err(error) => json!({"error":error}),
            };
            if reply(&mut BufWriter::new(&mut pipe), &message).is_ok() {
                let _ = pipe.read_exact(&mut [0]);
            }
        }
        unsafe { DisconnectNamedPipe(pipe.as_raw_handle()) };
    }
}

fn client(path: &str, user: &str) -> io::Result<()> {
    let mut input = BufReader::new(io::stdin().lock());
    let mut output = BufWriter::new(io::stdout().lock());
    while let Some(mut request) = frame(&mut input)? {
        let request_id = request["requestId"].take();
        let result = (|| {
            let mut pipe = connect(path, user)?;
            reply(&mut BufWriter::new(&mut pipe), &request)
                .map_err(|_| "Windows owner pipe write failed")?;
            let value = frame(&mut BufReader::new(&mut pipe))
                .map_err(|_| "Windows owner pipe response failed")?
                .ok_or("Windows owner closed its pipe")?;
            pipe.write_all(&[1])
                .map_err(|_| "Windows owner acknowledgement failed")?;
            Ok::<_, String>(value)
        })();
        let mut message = result.unwrap_or_else(|error| json!({"error":error}));
        if !message.is_object() {
            return Err(io::Error::other("Invalid Windows owner response"));
        }
        message["requestId"] = request_id;
        reply(&mut output, &message)?;
    }
    Ok(())
}

pub fn run(mode: &str, key: &str) -> io::Result<()> {
    let user = sid(unsafe { GetCurrentProcess() })?;
    let path = pipe_name(key, &user)?;
    match mode {
        "--windows-session-owner" => owner(listener(&path, &user)?),
        "--windows-session-client" => client(&path, &user),
        _ => Err(io::Error::other("Unknown Windows session mode")),
    }
}
