//! Bind material to a unique capture attempt. Never infer ownership from a
//! directory name or timestamp alone. Cleanup only uses verified file handles.
use crate::{
    library::{normal, regular},
    projects::Clip,
};
use anyhow::{Context, Result, bail, ensure};
use serde::Deserialize;
use std::{
    collections::BTreeSet,
    fs::{self, File, OpenOptions},
    io::Read,
    os::windows::{fs::OpenOptionsExt, io::AsRawHandle, process::CommandExt},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};
use windows_sys::Win32::Storage::FileSystem::*;

const VIDEO: &str = "screen.mp4";
const AUDIO: &str = "audio.wav";
const STABLE: Duration = Duration::from_millis(1200);
#[derive(Clone, Debug, PartialEq)]
struct Stamp {
    id: String,
    modified: u64,
    bytes: u64,
}
fn stamp(file: &File, directory: bool) -> Result<Stamp> {
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: file is borrowed for this call, info is an initialized out parameter.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
        return Err(std::io::Error::last_os_error().into());
    }
    ensure!(
        info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT == 0
            && (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0) == directory,
        "素材路径类型不符或指向链接"
    );
    ensure!(
        directory || info.nNumberOfLinks == 1,
        "此文件有多个硬链接，已保留"
    );
    let join = |hi: u32, lo: u32| ((hi as u64) << 32) | lo as u64;
    let ino = join(info.nFileIndexHigh, info.nFileIndexLow);
    ensure!(ino > 0, "无法确认素材身份");
    // Keep the Node fs.stat({bigint:true}) identity used by the preceding app.
    let born = (join(
        info.ftCreationTime.dwHighDateTime,
        info.ftCreationTime.dwLowDateTime,
    ) as i128
        - 116444736000000000)
        * 100;
    let id = format!("{}-{ino}-{born}", info.dwVolumeSerialNumber);
    Ok(Stamp {
        id,
        modified: join(
            info.ftLastWriteTime.dwHighDateTime,
            info.ftLastWriteTime.dwLowDateTime,
        ),
        bytes: join(info.nFileSizeHigh, info.nFileSizeLow),
    })
}
fn handle(path: &Path, directory: bool, remove: bool) -> Result<File> {
    regular(path, directory)?;
    let access = FILE_READ_ATTRIBUTES | if remove { DELETE } else { 0 };
    let share = if remove {
        FILE_SHARE_READ
    } else {
        FILE_SHARE_READ | FILE_SHARE_WRITE | if directory { 0 } else { FILE_SHARE_DELETE }
    };
    let file = OpenOptions::new()
        .access_mode(access)
        .share_mode(share)
        .custom_flags(
            FILE_FLAG_OPEN_REPARSE_POINT
                | if directory {
                    FILE_FLAG_BACKUP_SEMANTICS
                } else {
                    0
                },
        )
        .open(path)?;
    Ok(file)
}
fn real(path: &Path) -> Result<()> {
    let actual = normal(&fs::canonicalize(path)?);
    ensure!(
        actual.trim_start_matches(r"\\?\") == normal(path).trim_start_matches(r"\\?\"),
        "素材路径包含重定向或别名 · {} → {actual}",
        path.display()
    );
    Ok(())
}
fn folder(root: &Path, path: &Path) -> Result<(File, String)> {
    let name = path
        .file_name()
        .and_then(|v| v.to_str())
        .context("输出目录无效")?
        .to_ascii_lowercase();
    ensure!(
        path.is_absolute()
            && path.parent().is_some_and(|v| normal(v) == normal(root))
            && name
                .strip_prefix("take")
                .is_some_and(|n| n.len() >= 4 && n.bytes().all(|c| c.is_ascii_digit())),
        "输出目录不是本次录制位置"
    );
    let guard = handle(path, true, false)?;
    real(path)?;
    let id = stamp(&guard, true)?.id;
    Ok((guard, id))
}
pub struct Before {
    _directory: File,
    names: BTreeSet<String>,
}
pub fn snapshot(root: &Path) -> Result<Before> {
    fs::create_dir_all(root)?;
    let guard = handle(root, true, false)?;
    stamp(&guard, true)?;
    real(root)?;
    let mut names = BTreeSet::new();
    for entry in fs::read_dir(root)? {
        names.insert(entry?.file_name().to_string_lossy().to_lowercase());
    }
    Ok(Before {
        _directory: guard,
        names,
    })
}
pub fn bind(root: &Path, clip: &mut Clip, reported: &str, before: &Before) -> Result<()> {
    ensure!(
        clip.take.is_none() && clip.attempt.is_some(),
        "录制会话已变化"
    );
    let path = PathBuf::from(reported.replace('/', "\\"));
    let (_, id) = folder(root, &path)?;
    ensure!(
        !before
            .names
            .contains(&path.file_name().unwrap().to_string_lossy().to_lowercase()),
        "不能覆盖已有素材"
    );
    clip.take = Some(path);
    clip.directory_id = Some(id);
    Ok(())
}
#[derive(Debug, PartialEq)]
struct Entry {
    name: &'static str,
    path: PathBuf,
    stamp: Stamp,
}
fn inspect(root: &Path, clip: &Clip) -> Result<(File, Vec<Entry>)> {
    let dir = clip.take.as_ref().context("未收到输出目录回执")?;
    let (guard, id) = folder(root, dir)?;
    ensure!(
        Some(&id) == clip.directory_id.as_ref(),
        "输出目录已变化，已保留素材"
    );
    let mut entries = vec![];
    for name in [VIDEO, AUDIO] {
        let path = dir.join(name);
        match fs::symlink_metadata(&path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(e.into()),
            Ok(_) => {}
        }
        let f = handle(&path, false, false)?;
        real(&path)?;
        let stamp = stamp(&f, false)?;
        ensure!(
            clip.files.get(name).is_none_or(|v| *v == stamp.id),
            "素材已被替换，已保留"
        );
        entries.push(Entry { name, path, stamp })
    }
    Ok((guard, entries))
}
pub fn remember(root: &Path, c: &mut Clip) -> Result<bool> {
    if c.take.is_none() {
        return Ok(false);
    }
    let (_, files) = inspect(root, c)?;
    let mut changed = false;
    for f in files {
        if !c.files.contains_key(f.name) {
            c.files.insert(f.name.into(), f.stamp.id);
            changed = true
        }
    }
    Ok(changed)
}

#[derive(Deserialize, Debug)]
pub struct Stream {
    #[serde(default)]
    codec_type: String,
    #[serde(default)]
    codec_name: String,
    #[serde(default)]
    avg_frame_rate: String,
    #[serde(default)]
    duration: String,
}
pub enum Probe {
    Stream(Stream),
    NoIndex,
}
fn parse_probe(video: bool, ok: bool, out: &[u8], err: &[u8]) -> Result<Probe> {
    if !ok
        && video
        && String::from_utf8_lossy(err)
            .to_ascii_lowercase()
            .contains("moov atom not found")
    {
        return Ok(Probe::NoIndex);
    }
    ensure!(ok, "无法探测素材的编码或时长");
    #[derive(Deserialize)]
    struct Report {
        streams: Vec<Stream>,
    }
    let report: Report = serde_json::from_slice(out).context("无法读取 ffprobe 报告")?;
    ensure!(report.streams.len() == 1, "每份素材应当只有一条媒体流");
    Ok(Probe::Stream(report.streams.into_iter().next().unwrap()))
}
fn drain(mut pipe: impl Read + Send + 'static) -> thread::JoinHandle<std::io::Result<Vec<u8>>> {
    thread::spawn(move || {
        let mut bytes = vec![];
        pipe.by_ref().take(1 << 20).read_to_end(&mut bytes)?;
        std::io::copy(&mut pipe, &mut std::io::sink())?;
        Ok(bytes)
    })
}
pub fn probe(exe: &Path, path: &Path) -> Result<Probe> {
    regular(exe, false).context("未找到 ffprobe.exe")?;
    let mut child = Command::new(exe)
        .creation_flags(0x08000000)
        .args([
            "-v",
            "error",
            "-protocol_whitelist",
            "file",
            "-show_entries",
            "stream=codec_type,codec_name,avg_frame_rate,duration",
            "-of",
            "json",
        ])
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let stdout = drain(child.stdout.take().unwrap());
    let stderr = drain(child.stderr.take().unwrap());
    let start = Instant::now();
    let ok = loop {
        match child.try_wait() {
            Ok(Some(s)) => break s.success(),
            Ok(None) if start.elapsed() < Duration::from_secs(30) => {
                thread::sleep(Duration::from_millis(60))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = stdout.join();
                let _ = stderr.join();
                bail!("探测素材超时或失败")
            }
        }
    };
    let out = stdout.join().ok().context("读取 ffprobe 输出失败")??;
    let err = stderr.join().ok().context("读取 ffprobe 报错失败")??;
    parse_probe(path.file_name().is_some_and(|s| s == VIDEO), ok, &out, &err)
}

#[derive(Debug)]
struct Busy;
impl std::fmt::Display for Busy {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "素材仍在写入或编码器正在运行，请稍后复查")
    }
}
impl std::error::Error for Busy {}
pub fn temporary(e: &anyhow::Error) -> bool {
    e.is::<Busy>()
        || e.downcast_ref::<std::io::Error>()
            .is_some_and(|e| matches!(e.raw_os_error(), Some(32 | 33)))
}
fn assess(file: &Entry, data: Probe, expected: f64) -> Result<Option<f64>> {
    let Probe::Stream(s) = data else {
        ensure!(file.name == VIDEO, "音轨探测失败");
        return Ok(None);
    };
    let secs = s.duration.parse::<f64>().context("无法确认素材时长")?;
    ensure!(secs.is_finite() && secs > 0., "无法确认素材时长");
    const ERROR: f64 = 0.100000001;
    if file.name == VIDEO {
        let (num, den) = s.avg_frame_rate.split_once('/').context("缺少平均帧率")?;
        let fps = num.parse::<f64>()? / den.parse::<f64>()?;
        ensure!(
            s.codec_type == "video"
                && s.codec_name == "hevc"
                && fps.is_finite()
                && (fps - 600.).abs() <= 0.010000001,
            "视频格式应为 600 FPS HEVC，已保留原素材"
        )
    } else {
        ensure!(s.codec_type == "audio", "未找到对应音轨")
    }
    if secs + ERROR < expected {
        return Ok(None);
    }
    ensure!(
        (secs - expected).abs() <= ERROR,
        "素材时长与选段不一致，已保留"
    );
    Ok(Some(secs))
}
pub fn verify(
    root: &Path,
    c: &Clip,
    ffprobe: &Path,
    idle: impl Fn() -> Result<bool>,
) -> Result<()> {
    verify_with(
        root,
        c,
        |p| probe(ffprobe, p),
        || thread::sleep(STABLE),
        idle,
    )
}
fn verify_with(
    root: &Path,
    c: &Clip,
    probe: impl Fn(&Path) -> Result<Probe>,
    wait: impl FnOnce(),
    idle: impl Fn() -> Result<bool>,
) -> Result<()> {
    let confirmed_idle = || {
        if idle().unwrap_or(false) {
            Ok(())
        } else {
            Err(anyhow::Error::new(Busy))
        }
    };
    confirmed_idle()?;
    let (_guard, files) = inspect(root, c)?;
    let expected = c
        .duration
        .filter(|s| s.is_finite() && *s > 0.)
        .context("未记录选段时长")?;
    let stable = || -> Result<()> {
        confirmed_idle()?;
        if inspect(root, c)?.1 != files {
            return Err(Busy.into());
        }
        Ok(())
    };
    wait();
    stable()?;
    let mut durations = vec![];
    let mut incomplete = vec![];
    for entry in &files {
        if entry.stamp.bytes == 0 {
            incomplete.push(entry);
            continue;
        }
        if let Some(d) = assess(entry, probe(&entry.path)?, expected)? {
            durations.push(d)
        } else {
            incomplete.push(entry)
        }
    }
    stable()?;
    if !incomplete.is_empty() {
        ensure!(
            c.attempt.as_ref().is_some_and(|s| !s.is_empty()),
            "没有对应的录制尝试，已保留"
        );
        let mut handles = vec![];
        for entry in incomplete {
            ensure!(
                c.files.get(entry.name) == Some(&entry.stamp.id),
                "未能证明文件属于本次录制，已保留"
            );
            let f = handle(&entry.path, false, true)?;
            ensure!(stamp(&f, false)? == entry.stamp, "文件已被替换，已保留");
            handles.push(f)
        }
        confirmed_idle()?;
        for file in handles {
            // SAFETY: the handle (not a re-resolved path) pins the file whose
            // identity, link count, length and timestamps were rechecked above.
            let disposition = FILE_DISPOSITION_INFO { DeleteFile: true };
            if unsafe {
                SetFileInformationByHandle(
                    file.as_raw_handle(),
                    FileDispositionInfo,
                    (&disposition as *const FILE_DISPOSITION_INFO).cast(),
                    std::mem::size_of_val(&disposition) as u32,
                )
            } == 0
            {
                return Err(std::io::Error::last_os_error().into());
            }
        }
        bail!("已移除确认残缺的素材，请检查录制配置")
    }
    ensure!(
        durations.len() == 2 && (durations[0] - durations[1]).abs() <= 0.100000001,
        "请检查视频和音频是否齐全且时长一致"
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn setup() -> Result<(tempfile::TempDir, Clip)> {
        // Hosted runners may give TEMP as an 8.3 alias. Use the canonical
        // parent so this exercises exactly the production path checks.
        let tmp = tempfile::tempdir_in(std::env::temp_dir().canonicalize()?)?;
        let root = tmp.path();
        let dir = root.join("take0000");
        let before = snapshot(root)?;
        fs::create_dir(&dir)?;
        let mut c = Clip {
            attempt: Some("test".into()),
            duration: Some(3.875),
            ..Default::default()
        };
        bind(root, &mut c, dir.to_str().unwrap(), &before)?;
        for name in [VIDEO, AUDIO] {
            fs::write(dir.join(name), b"synthetic")?
        }
        assert!(remember(root, &mut c)?);
        assert!(!remember(root, &mut c)?);
        Ok((tmp, c))
    }
    #[test]
    fn legacy_take_and_file_identities_survive_migration() -> Result<()> {
        let (_d, c) = setup()?;
        let dir = c.take.as_ref().unwrap();
        let legacy = |p: &Path| -> Result<String> {
            // The previous desktop app used Node's bigint lstat, including
            // the NTFS creation time in nanoseconds. Node is only used in CI.
            let out=Command::new("node")
                .arg("-e")
                .arg("const s=require('node:fs').lstatSync(process.argv[1],{bigint:true});process.stdout.write([s.dev,s.ino,s.birthtimeNs].join('-'))")
                .arg(p).output()?;
            ensure!(
                out.status.success(),
                "Node failed to read the temporary material fixture"
            );
            Ok(String::from_utf8(out.stdout)?)
        };
        assert_eq!(c.directory_id.as_deref(), Some(legacy(dir)?.as_str()));
        for file in [VIDEO, AUDIO] {
            assert_eq!(c.files.get(file), Some(&legacy(&dir.join(file))?))
        }
        Ok(())
    }
    fn specimen(p: &Path, seconds: f64, fps: &str) -> Result<Probe> {
        let video = p.ends_with(VIDEO);
        Ok(Probe::Stream(Stream {
            codec_type: if video { "video" } else { "audio" }.into(),
            codec_name: "hevc".into(),
            duration: seconds.to_string(),
            avg_frame_rate: fps.into(),
        }))
    }
    fn good(p: &Path) -> Result<Probe> {
        specimen(p, 3.875, "600/1")
    }
    #[test]
    fn keep_changed_or_uncertain_files() -> Result<()> {
        let (d, c) = setup()?;
        let dir = c.take.as_ref().unwrap();
        let root = d.path();
        let v = dir.join(VIDEO);
        verify_with(root, &c, good, || {}, || Ok(true))?;
        let check = |p: fn(&Path) -> Result<Probe>| verify_with(root, &c, p, || {}, || Ok(true));
        assert!(check(|p| specimen(p, 3.875, "60002/100")).is_err());
        assert!(check(|p| specimen(p, 3.875, "60001/100")).is_ok());
        assert!(check(|p| specimen(p, 4.1, "600/1")).is_err());
        assert!(
            check(|p| specimen(p, if p.ends_with(AUDIO) { 3.79 } else { 3.96 }, "600/1")).is_err()
        );
        assert!(check(|_| bail!("bad probe")).is_err());
        assert!(temporary(
            &verify_with(root, &c, good, || {}, || Ok(false)).unwrap_err()
        ));
        assert!(temporary(
            &verify_with(
                root,
                &c,
                good,
                || fs::write(&v, b"new frame chunk").unwrap(),
                || Ok(true)
            )
            .unwrap_err()
        ));
        let link = dir.join("linked");
        fs::hard_link(&v, &link)?;
        assert!(check(good).is_err());
        fs::remove_file(link)?;
        fs::rename(&v, dir.join("elsewhere"))?;
        fs::write(&v, b"")?;
        assert!(check(good).is_err());
        assert!(v.exists());
        Ok(())
    }
    #[test]
    fn delete_only_proven_incomplete() -> Result<()> {
        for reason in 0..3 {
            let (d, mut c) = setup()?;
            let dir = c.take.as_ref().unwrap();
            let v = dir.join(VIDEO);
            if reason == 0 {
                fs::write(&v, b"")?
            }
            let inspect = |p: &Path| {
                if p.ends_with(VIDEO) {
                    if reason == 1 {
                        specimen(p, 0.25, "600/1")
                    } else {
                        parse_probe(true, false, &[], b"moov atom not found")
                    }
                } else {
                    good(p)
                }
            };
            let saved = c.files.remove(VIDEO).unwrap();
            assert!(verify_with(d.path(), &c, inspect, || {}, || Ok(true)).is_err());
            assert!(v.exists());
            c.files.insert(VIDEO.into(), saved);
            let err = verify_with(d.path(), &c, inspect, || {}, || Ok(true)).unwrap_err();
            assert!(!v.exists(), "{err:#}");
            assert!(dir.join(AUDIO).exists());
        }
        Ok(())
    }
    #[test]
    fn never_reuse_a_take() -> Result<()> {
        let (d, c) = setup()?;
        let before = snapshot(d.path())?;
        let mut next = Clip {
            attempt: Some("new".into()),
            ..Default::default()
        };
        assert!(
            bind(
                d.path(),
                &mut next,
                c.take.unwrap().to_str().unwrap(),
                &before
            )
            .is_err()
        );
        for invalid in ["take1", "take0001x", "test0001"] {
            let path = d.path().join(invalid);
            fs::create_dir(&path)?;
            assert!(bind(d.path(), &mut next, path.to_str().unwrap(), &before).is_err())
        }
        Ok(())
    }
}
