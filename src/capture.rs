//! User-initiated, one-clip-at-a-time recording. The game-side program is
//! an HLAE script, not a second application server or a web UI.
use crate::{
    archive::Playable,
    library::{self, regular},
    material,
    model::Timeline,
    projects::{self, Clip, Project, Settings, Status, Store},
};
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use std::{
    fs,
    io::{ErrorKind, Write},
    net::{TcpListener, TcpStream},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};
use tungstenite::{
    Message, WebSocket, accept_hdr_with_config,
    handshake::server::{ErrorResponse, Request, Response},
    protocol::WebSocketConfig,
};
use uuid::Uuid;

pub const OUTPUT: &str = r"D:\Videos\CS";
pub const HLAE: &str = r"D:\Download\hlae";
const GUEST: &str = include_str!("../assets/hlae.js");
const TIMEOUT: Duration = Duration::from_secs(120);
pub enum Update {
    Saved(Project),
    Progress(f32),
    Checking,
}
pub fn idle() -> Result<bool> {
    use windows_sys::Win32::{
        Foundation::{CloseHandle, ERROR_NO_MORE_FILES, INVALID_HANDLE_VALUE},
        System::Diagnostics::ToolHelp::*,
    };
    // SAFETY: a process-only snapshot is read through a correctly sized entry
    // and closed on every return path. No process is opened or manipulated.
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE {
            return Err(std::io::Error::last_os_error().into());
        }
        let mut row = PROCESSENTRY32W::default();
        row.dwSize = std::mem::size_of_val(&row) as u32;
        let mut more = Process32FirstW(snap, &mut row);
        let result = loop {
            if more == 0 {
                let e = std::io::Error::last_os_error();
                break if e.raw_os_error() == Some(ERROR_NO_MORE_FILES as i32) {
                    Ok(true)
                } else {
                    Err(e.into())
                };
            }
            let len = row
                .szExeFile
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(row.szExeFile.len());
            let name = String::from_utf16_lossy(&row.szExeFile[..len]);
            if name.eq_ignore_ascii_case("cs2.exe") || name.eq_ignore_ascii_case("ffmpeg.exe") {
                break Ok(false);
            }
            more = Process32NextW(snap, &mut row)
        };
        CloseHandle(snap);
        result
    }
}
fn game_path(s: &Settings) -> Result<PathBuf> {
    use winreg::{RegKey, enums::*};
    if s.playback["customCs2LocationEnabled"].as_bool() == Some(true) {
        let v = s.playback["cs2ExecutablePath"]
            .as_str()
            .context("指定的 CS2 路径为空")?;
        let p = PathBuf::from(v);
        ensure!(
            p.is_absolute()
                && p.file_name()
                    .is_some_and(|n| n.eq_ignore_ascii_case("cs2.exe")),
            "指定的 CS2 路径无效"
        );
        return Ok(p);
    }
    let steam: String = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(r"Software\Valve\Steam")?
        .get_value("SteamPath")?;
    let mut libraries = vec![PathBuf::from(steam.replace('/', "\\"))];
    if let Ok(folders) = fs::read_to_string(libraries[0].join("steamapps/libraryfolders.vdf")) {
        for line in folders.lines() {
            let mut fields = line.split('"').skip(1).step_by(2);
            if fields.next() == Some("path")
                && let Some(p) = fields.next()
            {
                libraries.push(PathBuf::from(p.replace("\\\\", "\\")))
            }
        }
    }
    libraries
        .into_iter()
        .filter(|p| p.is_absolute())
        .map(|p| p.join(r"steamapps\common\Counter-Strike Global Offensive\game\bin\win64\cs2.exe"))
        .find(|p| regular(p, false).is_ok())
        .context("在 Steam 游戏库中未找到 CS2")
}
fn config(text: &str, encoder: &str) -> Result<Vec<String>> {
    let mut commands = vec![];
    let mut focus = false;
    let mut ffmpeg = false;
    for raw in text.trim_start_matches('\u{feff}').lines() {
        let cmd = raw
            .split("//")
            .next()
            .unwrap_or("")
            .trim()
            .trim_end_matches(';')
            .trim();
        if cmd.is_empty() {
            continue;
        }
        let mut args = cmd.split_ascii_whitespace();
        let key = args.next().unwrap().to_ascii_lowercase();
        let second = args.next().unwrap_or("");
        if key == "alias" {
            if !matches!(second, "focus_on" | "mute") {
                continue;
            }
            if second == "focus_on" && cmd.contains("!xTrace") {
                focus = true
            }
        } else if key == "exec" {
            if !cmd.eq_ignore_ascii_case("exec ffmpeg") {
                continue;
            }
            ffmpeg = true
        } else if key.starts_with("bind")
            || key.starts_with("unbind")
            || key == "mirv_streams"
                && second.eq_ignore_ascii_case("record")
                && matches!(
                    args.next().unwrap_or("").to_ascii_lowercase().as_str(),
                    "start" | "end" | "name" | "fps"
                )
        {
            continue;
        }
        commands.push(cmd.to_string())
    }
    ensure!(focus, "demo.cfg 中缺少 focus_on 击杀过滤");
    ensure!(ffmpeg, "demo.cfg 中缺少 exec ffmpeg");
    let valid = encoder.lines().any(|line| {
        let s = line.trim().to_ascii_lowercase();
        let words: Vec<_> = s.split_ascii_whitespace().collect();
        words.starts_with(&["mirv_streams", "settings", "add", "ffmpeg", "a1"])
            && words.contains(&"hevc_amf")
            && words.windows(2).any(|v| v == ["-qp", "12"])
            && s.contains(".mp4")
    });
    ensure!(valid, "ffmpeg.cfg 中没有匹配的 a1 · HEVC AMF QP 12 预设");
    commands.extend(
        [
            "a1",
            "mirv_weather 1",
            "mirv_weather lightning both",
            "mirv_weather rainsound 1.0",
            "mirv_weather thunder 1.0",
        ]
        .map(String::from),
    );
    commands.push(format!("mirv_streams record name \"{OUTPUT}\""));
    commands.extend(
        [
            "mirv_streams record fps 600",
            "mirv_streams record screen enabled 1",
            "mirv_streams record startMovieWav 1",
            "demo_timescale 1",
        ]
        .map(String::from),
    );
    Ok(commands)
}
fn preflight(game: &Path, hlae: &Path) -> Result<Vec<String>> {
    regular(game, false).context("找不到 CS2 程序")?;
    for name in [
        "HLAE.exe",
        r"x64\AfxHookSource2.dll",
        r"ffmpeg\bin\ffmpeg.exe",
        r"ffmpeg\bin\ffprobe.exe",
    ] {
        regular(&hlae.join(name), false).with_context(|| format!("找不到录制组件 {name}"))?;
    }
    let cfg = game
        .ancestors()
        .nth(3)
        .context("游戏目录无效")?
        .join("csgo/cfg");
    let demo = fs::read_to_string(cfg.join("demo.cfg")).context("无法读取 demo.cfg")?;
    let ff = fs::read_to_string(cfg.join("ffmpeg.cfg")).context("无法读取 ffmpeg.cfg")?;
    config(&demo, &ff)
}
/// Resolve the actual recording profile without creating an output directory,
/// starting any process or writing to the CS2 and HLAE installations.
pub fn check_profile(settings: &Settings) -> Result<(usize, String)> {
    use sha2::{Digest, Sha256};
    let profile = preflight(&game_path(settings)?, Path::new(HLAE))?;
    Ok((
        profile.len(),
        hex::encode(Sha256::digest(profile.join("\n").as_bytes())),
    ))
}
fn quoted(path: &Path) -> Result<&str> {
    let s = path.to_str().context("录制路径编码无效")?;
    ensure!(
        path.is_absolute() && !s.contains(['"', ';', '\n', '\r', '\0']),
        "录制路径包含不支持的字符"
    );
    Ok(s)
}
fn guest(addr: &str, clip: &Clip, source: &Path, rate: f64, settings: &[String]) -> Result<String> {
    let job = json!({"address":addr,"source":quoted(source)?.replace('\\',"/").to_lowercase(),"start":clip.start,"end":clip.end,"player":clip.player,"rate":rate,"settings":settings});
    Ok(format!("\"use strict\";\n{{\nconst job = {job};\n{GUEST}"))
}
enum Report {
    Ready,
    Progress(i32),
    Take(String),
    End,
}
#[derive(Default)]
struct Channel {
    ready: bool,
    taken: bool,
    closed: bool,
}
impl Channel {
    fn read(&mut self, data: &[u8], clip: &Clip) -> Result<Report> {
        ensure!(
            !self.closed && data.len() <= 4096,
            "录制会话已关闭或消息过大"
        );
        let msg: Value = serde_json::from_slice(data)?;
        let v = &msg["data"];
        match msg["type"].as_str() {
            Some("ready") if !self.ready && v.as_str() == Some(clip.player.as_str()) => {
                self.ready = true;
                Ok(Report::Ready)
            }
            Some("progress") if self.ready => {
                let t = v
                    .as_i64()
                    .filter(|x| *x >= 0 && *x <= i32::MAX as i64)
                    .context("进度无效")?;
                Ok(Report::Progress(t as i32))
            }
            Some("take") if self.ready && !self.taken => {
                let p = v
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .context("录制目录为空")?;
                self.taken = true;
                Ok(Report::Take(p.into()))
            }
            Some("end")
                if self.taken
                    && v.as_i64()
                        .is_some_and(|t| (clip.end as i64..=clip.end as i64 + 1).contains(&t)) =>
            {
                self.closed = true;
                Ok(Report::End)
            }
            Some("failure") => bail!(
                "HLAE · {}",
                match v.as_str().unwrap_or("录制失败") {
                    "Demo path mismatch" => "Demo 路径不符",
                    "Start tick missed" => "已错过入点",
                    "First-person POV not confirmed" => "未确认第一人称视角",
                    "No recording acknowledgement" => "未收到开始回执",
                    "Controller disconnected" => "录制连接已断开",
                    "Recording stopped early" => "录制提前停止",
                    "Playback ended" => "回放提前结束",
                    other => other,
                }
            ),
            _ => bail!("录制消息顺序、玩家或结束 Tick 不符"),
        }
    }
}

fn deadline(last: Instant, stop: &AtomicBool, child: &mut Child) -> Result<()> {
    ensure!(!stop.load(Ordering::Relaxed), "录制窗口已断开");
    ensure!(last.elapsed() < TIMEOUT, "等待 HLAE 回应超时");
    if let Some(s) = child.try_wait()? {
        ensure!(s.success(), "HLAE 异常退出 · {s}")
    }
    Ok(())
}
fn handshake(stream: TcpStream, token: &str) -> Result<WebSocket<TcpStream>> {
    stream.set_nonblocking(false)?;
    stream.set_read_timeout(Some(Duration::from_secs(3)))?;
    stream.set_write_timeout(Some(Duration::from_secs(3)))?;
    let filter = |req: &Request, resp: Response| -> std::result::Result<Response, ErrorResponse> {
        if req.uri().path() == token && req.uri().query().is_none() {
            Ok(resp)
        } else {
            let mut reject = ErrorResponse::new(None);
            *reject.status_mut() = tungstenite::http::StatusCode::NOT_FOUND;
            Err(reject)
        }
    };
    let cfg = WebSocketConfig::default()
        .max_message_size(Some(4096))
        .max_frame_size(Some(4096));
    let ws = accept_hdr_with_config(stream, filter, Some(cfg))
        .map_err(|_| anyhow::anyhow!("无效的本机连接"))?;
    ws.get_ref()
        .set_read_timeout(Some(Duration::from_millis(400)))?;
    Ok(ws)
}
fn connect(
    listener: &TcpListener,
    token: &str,
    stop: &AtomicBool,
    child: &mut Child,
) -> Result<WebSocket<TcpStream>> {
    listener.set_nonblocking(true)?;
    let start = Instant::now();
    loop {
        deadline(start, stop, child)?;
        match listener.accept() {
            Ok((stream, addr)) => {
                if addr.ip().is_loopback()
                    && let Ok(ws) = handshake(stream, token)
                {
                    return Ok(ws);
                }
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock => thread::sleep(Duration::from_millis(60)),
            Err(e) => return Err(e.into()),
        }
    }
}
fn communicate(
    mut socket: WebSocket<TcpStream>,
    out: &Path,
    before: &material::Before,
    clip: &mut Clip,
    persist: &mut impl FnMut(&Clip) -> Result<()>,
    report: &impl Fn(Update),
    mut check: impl FnMut(Instant) -> Result<()>,
) -> Result<()> {
    let mut state = Channel::default();
    let mut last = Instant::now();
    loop {
        check(last)?;
        let msg = match socket.read() {
            Ok(Message::Text(s)) => state.read(s.as_bytes(), clip)?,
            Ok(Message::Binary(s)) => state.read(&s, clip)?,
            Ok(Message::Ping(_) | Message::Pong(_)) => continue,
            Err(tungstenite::Error::Io(e))
                if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) =>
            {
                continue;
            }
            _ => bail!("录制连接中断"),
        };
        last = Instant::now();
        match msg {
            Report::Ready => (),
            Report::Progress(t) => {
                if material::remember(out, clip)? {
                    persist(clip)?
                }
                if clip.take.is_some() {
                    report(Update::Progress(
                        ((t - clip.start) as f32 / (clip.end - clip.start) as f32).clamp(0., 1.),
                    ))
                }
            }
            Report::Take(dir) => {
                material::bind(out, clip, &dir, before)?;
                persist(clip)?;
                if material::remember(out, clip)? {
                    persist(clip)?
                }
            }
            Report::End => {
                ensure!(clip.take.is_some(), "缺少本次录制的输出回执");
                material::remember(out, clip)?;
                clip.status = Status::Checking;
                persist(clip)?;
                report(Update::Checking);
                return Ok(());
            }
        }
    }
}
struct Attempt<'a> {
    store: &'a Store,
    source: &'a Path,
    rate: f64,
    stop: &'a AtomicBool,
}
fn safe_script_dir(store: &Store) -> Result<PathBuf> {
    let dir = store.root.join("jobs");
    regular(&dir, true)?;
    Ok(dir)
}
fn run(
    ctx: Attempt<'_>,
    clip: &mut Clip,
    mut save: impl FnMut(&Clip) -> Result<()>,
    notice: &impl Fn(Update),
) -> Result<()> {
    ensure!(idle()?, "请先退出 CS2 并等编码器结束");
    let game = game_path(&ctx.store.load_settings()?)?;
    let root = Path::new(HLAE);
    let out = Path::new(OUTPUT);
    let settings = preflight(&game, root)?;
    let before = material::snapshot(out)?;
    let token = format!("/{}", Uuid::new_v4());
    let listener = TcpListener::bind(("127.0.0.1", 0))?;
    let addr = format!("ws://{}{token}", listener.local_addr()?);
    let script = guest(&addr, clip, ctx.source, ctx.rate, &settings)?;
    let dir = safe_script_dir(ctx.store)?;
    let mut tmp = tempfile::Builder::new()
        .prefix("take-capture-")
        .rand_bytes(24)
        .suffix(".js")
        .tempfile_in(dir)?;
    tmp.write_all(script.as_bytes())?;
    tmp.as_file().sync_all()?;
    let tmp = tmp.into_temp_path();
    let command = format!(
        "-insecure -novid +mirv_script_load \"{}\" +playdemo \"{}\"",
        quoted(&tmp)?,
        quoted(ctx.source)?
    );
    ensure!(
        idle()? && !ctx.stop.load(Ordering::Relaxed),
        "录制已取消或仍有活动的 CS2 和编码器"
    );
    let mut child = Command::new(root.join("HLAE.exe"))
        .current_dir(root)
        .args([
            "-noGui",
            "-autoStart",
            "-noConfig",
            "-afxDisableSteamStorage",
            "-customLoader",
            "-hookDllPath",
        ])
        .arg(root.join(r"x64\AfxHookSource2.dll"))
        .arg("-programPath")
        .arg(&game)
        .arg("-cmdLine")
        .arg(command)
        .creation_flags(0x08000000)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .context("启动 HLAE 失败")?;
    let ws = connect(&listener, &token, ctx.stop, &mut child)?;
    drop(listener);
    let result = communicate(ws, out, &before, clip, &mut save, notice, |last| {
        deadline(last, ctx.stop, &mut child)
    });
    drop(tmp);
    for _ in 0..60 {
        if idle()? {
            break;
        }
        thread::sleep(Duration::from_millis(500))
    }
    result
}
fn finalize(clip: &mut Clip, verification: Result<()>) {
    clip.needs_inspection = false;
    match verification {
        Ok(()) => {
            clip.status = Status::Done;
            clip.error = None
        }
        Err(e) => {
            clip.status = Status::Interrupted;
            clip.needs_inspection = material::temporary(&e);
            clip.error = Some(format!("{e:#}"));
        }
    }
}
fn examine(c: &mut Clip) {
    let probe = Path::new(HLAE).join(r"ffmpeg\bin\ffprobe.exe");
    let result = material::verify(Path::new(OUTPUT), c, &probe, idle);
    finalize(c, result)
}
fn store_clip(
    store: &Store,
    p: &mut Project,
    i: usize,
    clip: &Clip,
    send: &impl Fn(Update),
) -> Result<()> {
    store.change(p, |p| {
        let destination = p
            .clips
            .get_mut(i)
            .filter(|v| v.id == clip.id)
            .context("录制队列有变动")?;
        *destination = clip.clone();
        Ok(())
    })?;
    send(Update::Saved(p.clone()));
    Ok(())
}
fn recheck_project(
    store: &Store,
    p: &mut Project,
    send: &impl Fn(Update),
    check: impl Fn(&mut Clip),
) -> Result<()> {
    for i in 0..p.clips.len() {
        if !p.clips[i].unsettled() {
            continue;
        }
        let mut c = p.clips[i].clone();
        check(&mut c);
        store_clip(store, p, i, &c, send)?;
        ensure!(!c.needs_inspection, "素材仍在写入，请稍后重新检查")
    }
    Ok(())
}
pub fn recover(store: &Store, send: impl Fn(Update)) -> Result<usize> {
    let mut count = 0;
    for f in projects::project_files(&store.root.join("projects"))? {
        let mut p = projects::load_project(&f)?;
        let n = p.clips.iter().filter(|c| c.unsettled()).count();
        if n > 0 {
            ensure!(idle()?, "上次录制尚未结束，请在游戏和编码器退出后重新检查");
            recheck_project(store, &mut p, &send, examine)?;
            count += n
        }
    }
    if idle()? {
        let dir = safe_script_dir(store)?;
        for entry in fs::read_dir(&dir)? {
            let path = entry?.path();
            let Some(s) = path
                .file_name()
                .and_then(|v| v.to_str())
                .and_then(|n| n.strip_prefix("take-capture-"))
                .and_then(|n| n.strip_suffix(".js"))
            else {
                continue;
            };
            if s.len() == 24
                && s.bytes().all(|c| c.is_ascii_alphanumeric())
                && regular(&path, false).is_ok()
                && let Ok(body) = fs::read_to_string(&path)
                && body.starts_with("\"use strict\";\n{\nconst job = ")
                && body.ends_with(GUEST)
            {
                fs::remove_file(path)?
            }
        }
    }
    Ok(count)
}

// Each durable transition has its own revision. In particular the attempt is
// committed before launch, and binding the directory precedes file inspection.
fn queue(
    store: &Store,
    p: &mut Project,
    tl: &Timeline,
    paused: &AtomicBool,
    send: &impl Fn(Update),
    mut prepare: impl FnMut() -> Result<()>,
    mut attempt: impl FnMut(&mut Clip, &mut dyn FnMut(&Clip) -> Result<()>) -> Result<()>,
    check: impl Fn(&mut Clip),
) -> Result<usize> {
    let mut completed = 0;
    while !paused.load(Ordering::Acquire) {
        let Some(i) = p.next() else { break };
        let mut c = p.clips[i].clone();
        ensure!(
            tl.valid_cut(c.start, c.end, &c.player) && tl.rate.is_finite() && tl.rate > 0.,
            "选段或玩家已失效，请重新选择"
        );
        prepare()?;
        if paused.load(Ordering::Acquire) {
            break;
        }
        c.attempt = Some(Uuid::new_v4().to_string());
        c.status = Status::Recording;
        c.error = None;
        c.duration = Some((c.end - c.start) as f64 / tl.rate);
        c.needs_inspection = false;
        c.take = None;
        c.directory_id = None;
        c.files.clear();
        store_clip(store, p, i, &c, send)?;
        send(Update::Progress(0.));
        let result = attempt(&mut c, &mut |clip| store_clip(store, p, i, clip, send));
        match result {
            Ok(()) if c.status == Status::Checking && c.take.is_some() => check(&mut c),
            failure => {
                // A failed live session is never silently advanced. Complete
                // files are kept for review even after a lost end message.
                if c.take.is_some() {
                    check(&mut c)
                }
                c.status = Status::Interrupted;
                let msg = failure
                    .err()
                    .map(|e| format!("{e:#}"))
                    .unwrap_or_else(|| "没有收到结束回执".into());
                c.error = Some(if let Some(detail) = c.error.take() {
                    format!("{msg} · {detail}")
                } else {
                    msg
                });
            }
        }
        store_clip(store, p, i, &c, send)?;
        ensure!(
            c.status == Status::Done,
            "{}",
            c.error.as_deref().unwrap_or("录制已中断")
        );
        completed += 1;
    }
    Ok(completed)
}
pub fn record(
    store: &Store,
    playable: &Playable,
    tl: &Timeline,
    mut project: Project,
    paused: &AtomicBool,
    stop: &AtomicBool,
    send: impl Fn(Update),
) -> Result<usize> {
    ensure!(project.next().is_some(), "没有可开始的片段，请先处理中断项");
    let demo = playable.disk();
    let expected = project.key.clone();
    let folders = store.load_settings()?.folders;
    queue(
        store,
        &mut project,
        tl,
        paused,
        &send,
        || {
            playable.verify(&folders)?;
            ensure!(
                library::identity(&demo.path)? == demo.identity
                    && library::hash_file(&demo.path, || stop.load(Ordering::Acquire))? == expected,
                "Demo 已变更，请重新打开"
            );
            Ok(())
        },
        |clip, save| {
            let ctx = Attempt {
                store,
                source: &demo.path,
                rate: tl.rate,
                stop,
            };
            run(ctx, clip, save, &send)
        },
        examine,
    )
}
#[cfg(test)]
mod tests;
