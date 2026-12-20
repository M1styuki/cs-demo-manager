//! Browse archive directories without extracting them. Only the selected
//! member is streamed to an application-owned file with a fixed name.
//! The original archive stays the identity used by the library and review UI.
use crate::{
    analyzer,
    library::{self, Demo, Folder},
    projects,
};
use anyhow::{Context, Result, bail, ensure};
use chrono::{DateTime, Local};
use sevenz_rust2::{Archive, BlockDecoder, Password};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::{self, File, OpenOptions},
    io::{self, BufReader, BufWriter, Read, Write},
    os::windows::fs::OpenOptionsExt,
    path::Path,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::SystemTime,
};
use windows_sys::Win32::Storage::FileSystem::{FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ};

const MAX_ENTRIES: usize = 65_536;
const MAX_DEMOS: usize = 2_048;
const MAX_DEMO: u64 = 4 << 30;
const MAX_SOLID: u64 = 8 << 30;
const MEMORY_KIB: usize = 256 * 1024;
const OWNER: &str = "TAKE/unpack/v1/";
const CHANGED: &str = "压缩包已变更，请刷新录像库";
const INVALID: &str = "压缩包损坏、加密或格式不受支持";

pub fn kind(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?;
    ["ZIP", "7Z", "RAR"]
        .into_iter()
        .find(|k| ext.eq_ignore_ascii_case(k))
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Member {
    pub name: String,
    pub size: u64,
    pub encrypted: bool,
    index: usize,
    crc: Option<u32>,
}
impl Member {
    fn new(index: usize, name: &str, size: u64, encrypted: bool, crc: Option<u32>) -> Option<Self> {
        // Names are labels only. Never join a member name to a filesystem path.
        if name.len() > 2048
            || !name.to_ascii_lowercase().ends_with(".dem")
            || name.contains(':')
            || name.chars().any(|c| {
                c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
            })
        {
            return None;
        }
        let name = name.replace('\\', "/");
        let name = name.trim_start_matches("./");
        if name
            .split('/')
            .any(|s| s.is_empty() || s == ".." || s == ".")
        {
            return None;
        }
        Some(Member {
            index,
            name: name.to_string(),
            size,
            encrypted,
            crc,
        })
    }
    fn readable(&self) -> Result<()> {
        ensure!(!self.encrypted, "这份录像已加密，请先在本机解压");
        ensure!(self.size >= 19, "压缩包中的录像不完整");
        ensure!(self.size <= MAX_DEMO, "单份录像超过 4 GiB，请先在本机解压");
        Ok(())
    }
}

// Some Windows tools store raw Chinese code-page bytes without a UTF-8 flag.
// Honor valid UTF-8 first and only accept a lossless fallback for legacy names.
fn zip_name<'a>(raw: &'a [u8], fallback: std::borrow::Cow<'a, str>) -> std::borrow::Cow<'a, str> {
    if let Ok(name) = std::str::from_utf8(raw) {
        return name.into();
    }
    encoding_rs::GBK
        .decode_without_bom_handling_and_without_replacement(raw)
        .unwrap_or(fallback)
}

type Input = BufReader<File>;
enum Decoder {
    Zip(zip::ZipArchive<Input>),
    Seven(Box<Archive>, Input),
    Rar(Box<rar_rs::ArchiveReader>),
}
struct Package {
    decoder: Decoder,
    members: Vec<Member>,
    identity: String,
    // Hold write/delete exclusion through extraction, including RAR's path-based reader.
    _pin: File,
}
impl Package {
    fn open(path: &Path) -> Result<Self> {
        library::regular(path, false)?;
        let pin = OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(path)
            .context("压缩包正在写入或无法打开")?;
        let identity = library::identity_of(&pin)?;
        let mut entries = vec![];
        let too_many = "压缩包中的文件过多，请先在本机解压";
        let mut push = |item: Option<Member>| -> Result<()> {
            if let Some(item) = item {
                ensure!(entries.len() < MAX_DEMOS, "{too_many}");
                entries.push(item);
            }
            Ok(())
        };
        let input =
            || -> io::Result<Input> { Ok(BufReader::with_capacity(128 * 1024, pin.try_clone()?)) };
        let decoder = match kind(path) {
            Some("ZIP") => {
                let zip = zip::ZipArchive::new(input()?).context(INVALID)?;
                ensure!(zip.len() <= MAX_ENTRIES, "{too_many}");
                for i in 0..zip.len() {
                    let file = zip.by_index_data(i).context(INVALID)?;
                    if file.is_file()
                        && !file.is_symlink()
                        && let Ok(name) = file.name()
                    {
                        let name = zip_name(file.name_raw(), name);
                        push(Member::new(
                            i,
                            &name,
                            file.size(),
                            file.encrypted(),
                            Some(file.crc32()),
                        ))?;
                    }
                }
                Decoder::Zip(zip)
            }
            Some("7Z") => {
                let mut file = input()?;
                let header =
                    Archive::read_with_memory_limit(&mut file, &Password::empty(), MEMORY_KIB)
                        .context(INVALID)?;
                ensure!(header.files.len() <= MAX_ENTRIES, "{too_many}");
                for (i, f) in header.files.iter().enumerate() {
                    let attrs = f.windows_attributes;
                    if !f.is_directory
                        && !f.is_anti_item
                        && f.has_stream
                        && attrs & 0x400 == 0
                        && (attrs >> 16) & 0xf000 != 0xa000
                    {
                        push(Member::new(
                            i,
                            &f.name,
                            f.size,
                            header.is_file_encrypted(i),
                            f.has_crc.then_some(f.crc as u32),
                        ))?;
                    }
                }
                Decoder::Seven(Box::new(header), file)
            }
            Some("RAR") => {
                let rar = rar_rs::ArchiveReader::open(path).context(INVALID)?;
                ensure!(!rar.is_volume_set(), "暂不支持分卷 RAR，请先完整解压");
                for (i, file) in rar.entries().enumerate() {
                    ensure!(i < MAX_ENTRIES, "{too_many}");
                    if matches!(file.kind(), rar_rs::EntryKind::File) {
                        push(Member::new(
                            i,
                            file.name(),
                            file.unpacked_size(),
                            file.is_encrypted(),
                            None,
                        ))?;
                    }
                }
                Decoder::Rar(Box::new(rar))
            }
            _ => bail!("不支持此压缩格式"),
        };
        ensure!(library::identity(path)? == identity, "{CHANGED}");
        Ok(Self {
            decoder,
            members: entries,
            identity,
            _pin: pin,
        })
    }
}
pub fn list(path: &Path) -> Result<Vec<Demo>> {
    let package = std::panic::catch_unwind(|| Package::open(path))
        .map_err(|_| anyhow::anyhow!(INVALID))??;
    let date: DateTime<Local> = package
        ._pin
        .metadata()?
        .modified()
        .unwrap_or(SystemTime::UNIX_EPOCH)
        .into();
    let stamp = date.format("%Y-%m-%d %H:%M").to_string();
    Ok(package
        .members
        .into_iter()
        .map(|m| Demo {
            path: path.to_path_buf(),
            file: m.name.clone(),
            stamp: stamp.clone(),
            date: date.timestamp(),
            identity: package.identity.clone(),
            member: Some(m),
            ..Demo::default()
        })
        .collect())
}

struct Output<'a> {
    writer: &'a mut dyn Write,
    stop: &'a Arc<AtomicBool>,
    progress: &'a dyn Fn(&str),
    count: u64,
    total: u64,
    crc: crc32fast::Hasher,
    sha: Sha256,
}
impl Write for Output<'_> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if self.stop.load(Ordering::Relaxed) {
            return Err(io::Error::other("已取消解压"));
        }
        if bytes.len() as u64 > self.total - self.count {
            return Err(io::Error::other("解压内容超过声明大小"));
        }
        let last = self.count * 100 / self.total;
        self.writer.write_all(bytes)?;
        self.sha.update(bytes);
        self.crc.update(bytes);
        self.count += bytes.len() as u64;
        let pct = self.count * 100 / self.total;
        if pct / 2 != last / 2 {
            (self.progress)(&format!("正在解压录像 · {pct}%"))
        }
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        self.writer.flush()
    }
}

// A solid block may need preceding bytes. Decode only that block, discard
// earlier entries in bounded chunks, then stop at the selected ordinal.
fn seven(header: &Archive, input: &mut Input, member: &Member, out: &mut Output<'_>) -> Result<()> {
    let i = member.index;
    let block = header
        .stream_map
        .file_block_index
        .get(i)
        .copied()
        .flatten()
        .context(INVALID)?;
    let start = *header
        .stream_map
        .block_first_file_index
        .get(block)
        .context(INVALID)?;
    let entries = header.files.get(start..=i).context(INVALID)?;
    let size = entries
        .iter()
        .fold(0_u64, |sum, f| sum.saturating_add(f.size));
    ensure!(size <= MAX_SOLID, "固实压缩块过大，请先在本机解压");
    let target = &header.files[i];
    let pw = Password::empty();
    let decoder = BlockDecoder::new_with_memory_limit(1, MEMORY_KIB, block, header, &pw, input);
    let mut buf = vec![0u8; 128 * 1024];
    decoder.for_each_entries(
        &mut |entry: &sevenz_rust2::ArchiveEntry, read: &mut dyn Read| {
            let selected = std::ptr::eq(entry, target);
            loop {
                if out.stop.load(Ordering::Relaxed) {
                    return Err(io::Error::other("已取消解压").into());
                }
                let n = read.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                if selected {
                    out.write_all(&buf[..n])?;
                }
            }
            Ok(!selected)
        },
    )?;
    Ok(())
}
fn stream(
    demo: &Demo,
    writer: &mut dyn Write,
    stop: &Arc<AtomicBool>,
    progress: &dyn Fn(&str),
) -> Result<String> {
    let member = demo.member.as_ref().context("未选择压缩包中的录像")?;
    member.readable()?;
    ensure!(!stop.load(Ordering::Relaxed), "已取消解压");
    let mut pkg = Package::open(&demo.path)?;
    ensure!(
        pkg.identity == demo.identity && pkg.members.contains(member),
        "{CHANGED}"
    );
    let mut out = Output {
        writer,
        stop,
        progress,
        total: member.size,
        count: 0,
        crc: crc32fast::Hasher::new(),
        sha: Sha256::new(),
    };
    match &mut pkg.decoder {
        Decoder::Zip(zip) => {
            let mut file = zip
                .by_index(member.index)
                .context("ZIP 压缩方式不受支持或文件已损坏")?;
            io::copy(&mut file, &mut out)?;
        }
        Decoder::Seven(header, file) => seven(header, file, member, &mut out)?,
        Decoder::Rar(rar) => {
            let id = rar.entries().nth(member.index).context(CHANGED)?.id();
            let options = rar_rs::ReadOptions::new()
                .max_unpacked_bytes(Some(MAX_DEMO))
                .max_total_unpacked_bytes(Some(MAX_SOLID))
                .max_dict_size(Some((MEMORY_KIB as u64) * 1024))
                .with_cancel(stop.clone());
            rar.copy_entry_to_with(id, &mut out, options)?;
        }
    }
    out.flush()?;
    ensure!(!stop.load(Ordering::Relaxed), "已取消解压");
    ensure!(
        out.count == member.size && member.crc.is_none_or(|c| c == out.crc.finalize()),
        "压缩包中的录像校验失败"
    );
    ensure!(library::identity(&demo.path)? == demo.identity, "{CHANGED}");
    Ok(hex::encode(out.sha.finalize()))
}

fn decode(
    demo: &Demo,
    writer: &mut dyn Write,
    stop: &Arc<AtomicBool>,
    progress: &dyn Fn(&str),
) -> Result<String> {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        stream(demo, writer, stop, progress)
    }))
    .map_err(|_| anyhow::anyhow!(INVALID))?
}
pub(crate) fn content_key(demo: &Demo) -> Result<String> {
    decode(
        demo,
        &mut io::sink(),
        &Arc::new(AtomicBool::new(false)),
        &|_| {},
    )
}

/// This handle lives through replay and through the last recording job.
/// Neither the catalog nor the saved project ever stores a temporary path.
pub struct Playable {
    pub entry: Demo,
    extracted: Option<(Demo, tempfile::TempDir)>,
}
impl Playable {
    pub fn prepare(
        mut entry: Demo,
        root: &Path,
        folders: &[Folder],
        stop: &Arc<AtomicBool>,
        progress: impl Fn(&str),
    ) -> Result<Self> {
        entry.require_source(folders)?;
        let Some(member) = &entry.member else {
            return Ok(Self {
                entry,
                extracted: None,
            });
        };
        member.readable()?;
        progress("正在解压录像");
        let jobs = root.join("jobs");
        library::regular(&jobs, true)?;
        ensure!(
            fs2::available_space(&jobs)? >= member.size + (64 << 20),
            "数据目录所在磁盘空间不足"
        );
        let job = tempfile::Builder::new()
            .prefix("unpack-")
            .tempdir_in(&jobs)?;
        let dest = job.path().join("replay.dem");
        let file = File::create_new(&dest)?;
        fs::write(
            job.path().join("owner"),
            format!("{OWNER}{}", library::file_identity(&file)?),
        )?;
        let mut output = BufWriter::with_capacity(256 * 1024, file);
        decode(&entry, &mut output, stop, &progress).context("解压录像失败")?;
        drop(output);
        let local =
            library::inspect_as(dest, &member.name).context("压缩包中没有有效的 CS2 录像数据")?;
        entry.map = local.map.clone();
        entry.seconds = local.seconds;
        entry.source = local.source;
        Ok(Self {
            entry,
            extracted: Some((local, job)),
        })
    }
    pub fn disk(&self) -> &Demo {
        self.extracted
            .as_ref()
            .map_or(&self.entry, |(local, _)| local)
    }
    pub fn verify(&self, folders: &[Folder]) -> Result<()> {
        self.entry.require_source(folders)?;
        if let Some((local, job)) = &self.extracted {
            library::regular(job.path(), true)?;
            ensure!(
                local.path == job.path().join("replay.dem")
                    && library::identity(&local.path)? == local.identity,
                "解压文件已变更，请重新打开录像"
            );
        }
        Ok(())
    }
}

// Only for browsing. A preview must never choose the project or authorize
// a deletion. Opening a member still checks the complete uncompressed hash.
#[derive(serde::Serialize, serde::Deserialize)]
struct Preview {
    locations: Vec<String>,
    map: String,
    seconds: f64,
}
fn location_id(demo: &Demo) -> Option<String> {
    let item = demo.member.as_ref()?;
    let mut h = Sha256::new();
    h.update(demo.identity.as_bytes());
    h.update((item.index as u64).to_le_bytes());
    h.update(item.size.to_le_bytes());
    h.update(item.name.as_bytes());
    Some(hex::encode(h.finalize()))
}
fn preview(file: &Path) -> Option<Preview> {
    if library::regular(file, false).ok()?.len() > 16384 {
        return None;
    }
    let row: Preview = projects::read(file).ok()?;
    (row.locations.len() <= 64
        && row.locations.iter().all(|id| analyzer::valid_key(id))
        && !row.map.is_empty()
        && row.map.len() <= 200
        && !row.map.contains(['\\', '/', ':', '\0'])
        && row.seconds.is_finite()
        && row.seconds > 0.)
        .then_some(row)
}
pub fn remember(demo: &Demo, opened: &analyzer::Opened) -> Result<()> {
    let Some(id) = location_id(demo) else {
        return Ok(());
    };
    let file = opened.path.with_extension("preview");
    let map = opened.timeline.map.clone();
    let seconds = opened.timeline.ticks as f64 / opened.timeline.rate;
    let mut row = preview(&file)
        .filter(|row| row.map == map && row.seconds == seconds)
        .unwrap_or_else(|| Preview {
            locations: vec![],
            map,
            seconds,
        });
    if !row.locations.contains(&id) {
        row.locations.insert(0, id);
        row.locations.truncate(64);
        projects::write(&file, &row)?;
    }
    Ok(())
}
pub(crate) fn restore_previews(root: &Path, demos: &mut [Demo]) {
    let mut pending: HashMap<_, _> = demos
        .iter_mut()
        .filter(|d| d.map.is_empty())
        .filter_map(|d| Some((location_id(d)?, d)))
        .collect();
    if pending.is_empty() {
        return;
    }
    let cache = root.join("cache");
    if library::regular(&cache, true).is_err() {
        return;
    }
    let Ok(files) = fs::read_dir(cache) else {
        return;
    };
    for f in files.flatten() {
        let path = f.path();
        if path.extension().is_some_and(|e| e == "preview")
            && path
                .file_stem()
                .and_then(|s| s.to_str())
                .is_some_and(analyzer::valid_key)
            && library::regular(&path.with_extension("sqlite"), false).is_ok()
            && let Some(hint) = preview(&path)
        {
            for loc in hint.locations {
                if let Some(d) = pending.remove(&loc) {
                    d.map = hint.map.clone();
                    d.seconds = hint.seconds;
                }
            }
            if pending.is_empty() {
                break;
            }
        }
    }
}

pub(crate) fn cleanup_jobs(jobs: &Path) -> Result<()> {
    // Never recursively delete a stale directory. The marker must refer to
    // this exact regular file and every unrelated name is left untouched.
    library::regular(jobs, true)?;
    for entry in fs::read_dir(jobs)?.flatten() {
        let dir = entry.path();
        if !entry.file_name().to_string_lossy().starts_with("unpack-")
            || library::regular(&dir, true).is_err()
        {
            continue;
        }
        let owner = dir.join("owner");
        let file = dir.join("replay.dem");
        if library::regular(&owner, false).is_ok_and(|m| m.len() < 128)
            && let Ok(text) = fs::read_to_string(&owner)
            && let Some(id) = text.strip_prefix(OWNER)
            && library::regular(&file, false).is_ok()
            && File::open(&file)
                .and_then(|f| library::file_identity(&f).map_err(io::Error::other))
                .is_ok_and(|current| id == current)
            && fs::remove_file(&file).is_ok()
        {
            let _ = fs::remove_file(owner);
            let _ = fs::remove_dir(dir);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::projects::{DeleteMode, Review, Store};

    #[test]
    fn archive_members_have_distinct_names_and_are_read_only() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let library = tmp.path().join("录像");
        fs::create_dir(&library)?;
        let path = library.join("比赛.ZIP");
        let mut writer = zip::ZipWriter::new(File::create_new(&path)?);
        let bytes = b"PBDEMS2\0\0\0\0\0\0\0\0\0\x01\x00\x0a\x2a\x08de_dust2";
        for name in ["a/1.dem", "b/1.DEM", "other.txt"] {
            writer.start_file(
                name,
                zip::write::SimpleFileOptions::default()
                    .compression_method(zip::CompressionMethod::Deflated),
            )?;
            writer.write_all(bytes)?;
        }
        drop(writer.finish()?);
        let before = library::key_of(&path)?;
        let store = Store::open(&tmp.path().join("data"), &tmp.path().join("none"))?;
        let mut settings = store.load_settings()?;
        settings.folders.push(Folder {
            path: library,
            include_sub_folders: false,
        });
        store.update_settings(&settings)?;
        let (rows, warnings) = library::scan(&settings.folders, &store.root, vec![]);
        assert!(warnings.is_empty());
        assert_eq!(rows.len(), 2);
        assert!(!rows[0].matches(&rows[1]));
        assert_eq!(library::filtered(&rows, "比赛 b/1", None, None, 0), [1]);
        let stop = Arc::new(AtomicBool::new(false));
        let demo = Playable::prepare(
            rows[1].clone(),
            &store.root,
            &settings.folders,
            &stop,
            |_| {},
        )?;
        assert_eq!(demo.entry.map, "de_dust2");
        assert_eq!(fs::read(&demo.disk().path)?, bytes);
        assert!(demo.disk().path.starts_with(store.root.join("jobs")));
        drop(demo);
        assert!(fs::read_dir(store.root.join("jobs"))?.next().is_none());
        let key = content_key(&rows[1])?;
        let cache = store.root.join("cache").join(format!("{key}.sqlite"));
        fs::write(&cache, "test")?;
        assert!(Review::create(&store, DeleteMode::Erase, &rows[1..]).is_err());
        Review::create(&store, DeleteMode::Clear, &rows[1..])?.confirm(&store)?;
        assert!(!cache.exists());
        assert_eq!(library::key_of(&path)?, before);
        Ok(())
    }

    #[test]
    fn reject_unsafe_or_unsupported_members() {
        assert_eq!(
            zip_name(b"\xd1\xa1\xca\xd6.dem", "wrong.dem".into()),
            "选手.dem"
        );
        assert_eq!(
            zip_name("赛场/1.dem".as_bytes(), "wrong.dem".into()),
            "赛场/1.dem"
        );
        for name in [
            "../x.dem",
            r"C:\x.dem",
            r"\\host\x.dem",
            "dir/../x.dem",
            "x.dem.exe",
            "hidden\n.dem",
        ] {
            assert!(Member::new(0, name, 1024, false, None).is_none());
        }
        for (size, locked) in [(1, false), (1024, true), (MAX_DEMO + 1, false)] {
            assert!(
                Member::new(0, "a.dem", size, locked, None)
                    .unwrap()
                    .readable()
                    .is_err()
            );
        }
    }
}
