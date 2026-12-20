//! Read the two small uncompressed demo metadata records when browsing.
//! No replay parsing and no database lookup on a folder refresh.
use anyhow::{Context, Result, bail, ensure};
use chrono::{DateTime, Local};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::os::windows::{fs::MetadataExt, io::AsRawHandle};
use std::{
    cmp::Ordering,
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    time::SystemTime,
};
use windows_sys::Win32::Storage::FileSystem::{
    BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_REPARSE_POINT, GetFileInformationByHandle,
};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub path: PathBuf,
    #[serde(default)]
    pub include_sub_folders: bool,
}

pub fn normal(path: &Path) -> String {
    path.to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_lowercase()
}
pub fn regular(path: &Path, directory: bool) -> Result<fs::Metadata> {
    let meta = fs::symlink_metadata(path)?;
    ensure!(
        meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0
            && if directory {
                meta.is_dir()
            } else {
                meta.is_file()
            },
        "此路径指向链接或文件类型不符"
    );
    Ok(meta)
}
pub fn require_demo(path: &Path, folders: &[Folder]) -> Result<()> {
    ensure!(
        path.is_absolute()
            && path
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("dem")),
        "只支持 .dem 文件"
    );
    require_in_folders(path, folders)
}
pub(crate) fn require_in_folders(path: &Path, folders: &[Folder]) -> Result<()> {
    ensure!(path.is_absolute(), "录像路径无效");
    let meta = regular(path, false)?;
    ensure!(meta.len() > 0, "文件为空");
    let real = path.canonicalize()?;
    for root in folders {
        if regular(&root.path, true).is_err() {
            continue;
        }
        let Ok(real_root) = root.path.canonicalize() else {
            continue;
        };
        let inside = |file: &Path, folder: &Path| {
            let dir = normal(folder);
            let name = normal(file);
            name.strip_prefix(&dir)
                .and_then(|v| v.strip_prefix('\\'))
                .is_some_and(|suffix| {
                    !suffix.is_empty()
                        && (root.include_sub_folders || !suffix.contains('\\'))
                        && !suffix
                            .split('\\')
                            .any(|part| matches!(part, "." | ".." | ""))
                })
        };
        if inside(path, &root.path) && inside(&real, &real_root) {
            let mut parent = path.parent();
            while let Some(dir) = parent {
                regular(dir, true)?;
                if normal(dir) == normal(&root.path) {
                    return Ok(());
                }
                parent = dir.parent()
            }
        }
    }
    bail!("文件不在扫描目录中，请刷新列表")
}

pub fn file_identity(file: &File) -> Result<String> {
    let mut raw = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: The borrowed file stays open and the output struct lives for the call.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut raw) } == 0 {
        return Err(std::io::Error::last_os_error().into());
    }
    let id = ((raw.nFileIndexHigh as u64) << 32) + raw.nFileIndexLow as u64;
    let created = ((raw.ftCreationTime.dwHighDateTime as u64) << 32)
        + raw.ftCreationTime.dwLowDateTime as u64;
    ensure!(id != 0, "文件身份不可用");
    Ok(format!("{}-{id}-{created}", raw.dwVolumeSerialNumber))
}

pub fn identity(path: &Path) -> Result<String> {
    regular(path, false)?;
    identity_of(&File::open(path)?)
}
pub fn identity_of(f: &File) -> Result<String> {
    let meta = f.metadata()?;
    ensure!(
        meta.is_file() && meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0,
        "文件为链接或类型不符"
    );
    Ok(format!(
        "{}-{}-{}",
        file_identity(f)?,
        meta.len(),
        meta.last_write_time()
    ))
}
pub fn hash_file(path: &Path, stop: impl Fn() -> bool) -> Result<String> {
    hash_stream(File::open(path)?, stop)
}
pub fn hash_stream(mut input: impl Read, stop: impl Fn() -> bool) -> Result<String> {
    let mut buf = vec![0; 512 * 1024];
    let mut hash = Sha256::new();
    loop {
        if stop() {
            bail!("已取消解析")
        }
        let amount = input.read(&mut buf)?;
        if amount == 0 {
            break;
        }
        hash.update(&buf[..amount]);
    }
    Ok(hex::encode(hash.finalize()))
}
pub fn key_of(path: &Path) -> Result<String> {
    hash_file(path, || false)
}

#[derive(Clone, Default, Debug)]
pub struct Demo {
    pub path: PathBuf,
    pub file: String,
    pub map: String,
    pub stamp: String,
    pub seconds: f64,
    pub date: i64,
    pub source: Option<&'static str>,
    pub identity: String,
    pub member: Option<crate::archive::Member>,
}
impl Demo {
    pub fn require_source(&self, folders: &[Folder]) -> Result<()> {
        if self.member.is_some() {
            ensure!(crate::archive::kind(&self.path).is_some(), "压缩包格式无效");
            require_in_folders(&self.path, folders)?;
        } else {
            require_demo(&self.path, folders)?;
        }
        ensure!(
            identity(&self.path)? == self.identity,
            "录像已变更，请刷新列表"
        );
        Ok(())
    }
    pub fn matches(&self, other: &Self) -> bool {
        self.path == other.path && self.identity == other.identity && self.member == other.member
    }
    pub fn location(&self) -> String {
        match &self.member {
            Some(item) => format!("{}  ›  {}", self.path.display(), item.name),
            None => self.path.display().to_string(),
        }
    }
    pub fn label(&self) -> String {
        if self.member.is_some() {
            format!(
                "{}  ·  {}",
                self.file,
                self.path.file_name().unwrap_or_default().to_string_lossy()
            )
        } else {
            self.file.clone()
        }
    }
}

pub fn title(map: &str) -> String {
    if map.is_empty() {
        return "压缩录像".into();
    }
    let Some(name) = ["de_", "cs_", "ar_"]
        .iter()
        .find_map(|pre| map.strip_prefix(pre))
    else {
        return map.into();
    };
    if name.is_empty() || !name.bytes().all(|c| c.is_ascii_alphanumeric()) {
        return map.into();
    }
    let mut t = name.to_ascii_lowercase();
    t[0..1].make_ascii_uppercase();
    let at = t.trim_end_matches(|c: char| c.is_ascii_digit()).len();
    if at > 0 && at < t.len() {
        t.insert(at, ' ')
    }
    t
}

#[derive(Clone, Copy)]
struct Proto<'a>(&'a [u8]);
impl<'a> Proto<'a> {
    fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let (start, end) = self.0.split_at_checked(n)?;
        self.0 = end;
        Some(start)
    }
    fn var(&mut self) -> Option<u64> {
        let mut v = 0u64;
        for k in 0..10 {
            let b = self.take(1)?[0];
            v |= ((b & 127) as u64) << (7 * k);
            if b < 128 {
                return Some(v);
            }
        }
        None
    }
    fn len(&mut self) -> Option<&'a [u8]> {
        let sz = self.var()?;
        self.take(sz.try_into().ok()?)
    }
    fn msg(mut self, expected: u64) -> Option<Self> {
        if self.var()? != expected {
            return None;
        }
        self.var()?;
        Some(Proto(self.len()?))
    }
    fn field(mut self, tag: u64) -> Option<&'a [u8]> {
        while !self.0.is_empty() {
            let key = self.var()?;
            let v = match key & 7 {
                0 => {
                    let old = self.0;
                    self.var()?;
                    &old[..old.len() - self.0.len()]
                }
                1 => self.take(8)?,
                2 => self.len()?,
                5 => self.take(4)?,
                _ => return None,
            };
            if key >> 3 == tag {
                return Some(v);
            }
        }
        None
    }
    fn text(self, key: u64) -> Option<String> {
        Some(String::from_utf8_lossy(self.field(key)?).replace(['\u{fffd}', '\0'], ""))
    }
}
fn source(server: &str, file: &str) -> Option<&'static str> {
    let s = server.to_lowercase();
    let f = file.to_lowercase();
    for (token, value) in [
        ("faceit", "faceit"),
        ("blast", "faceit"),
        ("challengermode", "challengermode"),
        ("pgl major cs2", "challengermode"),
        ("esl", "esl"),
        ("ebot", "ebot"),
        ("esea", "esea"),
        ("popflash", "popflash"),
        ("esportal", "esportal"),
        ("fastcup", "fastcup"),
        ("gamersclub", "gamersclub"),
        ("renown", "renown"),
        ("matchzy", "matchzy"),
        ("valve", "valve"),
        ("完美世界", "perfectworld"),
        ("xplay", "xplay"),
        ("esplay", "esplay"),
        ("pracc.com", "pracc"),
    ] {
        if s.contains(token) || matches!(token, "esea" | "renown") && f.contains(token) {
            return Some(value);
        }
    }
    if f.contains("_team") && f.contains("-team") && f.contains("_de_") {
        return Some("faceit");
    }
    if f.starts_with('g') && f.as_bytes().get(1).is_some_and(u8::is_ascii_digit) && f.contains('-')
    {
        return Some("5eplay");
    }
    if s.starts_with('[') && s.contains("] ") && s.contains(" vs. ") {
        return Some("esportligaen");
    }
    None
}
pub fn inspect(path: PathBuf) -> Result<Demo> {
    inspect_as(path, "")
}
pub(crate) fn inspect_as(path: PathBuf, source_name: &str) -> Result<Demo> {
    let meta = regular(&path, false)?;
    let mut file = File::open(&path)?;
    let mut h = [0u8; 4096];
    let read = file.read(&mut h)?;
    ensure!(
        read > 18 && &h[..8] == b"PBDEMS2\0",
        "这不是有效的 CS2 Demo"
    );
    let msg = Proto(&h[16..read]).msg(1).context("文件头损坏")?;
    let server = msg.text(3).unwrap_or_default();
    let map = msg
        .text(5)
        .filter(|v| !v.is_empty())
        .context("缺少地图信息")?
        .rsplit('/')
        .next()
        .unwrap_or_default()
        .to_lowercase();
    let ptr = u32::from_le_bytes(h[8..12].try_into()?) as u64;
    let mut seconds = 0.;
    if ptr > 16 && ptr < meta.len() {
        file.seek(SeekFrom::Start(ptr))?;
        let mut buf = vec![0u8; 65536];
        let got = file.read(&mut buf)?;
        if let Some(v) = Proto(&buf[..got])
            .msg(2)
            .and_then(|m| m.field(1))
            .and_then(|b| b.try_into().ok())
        {
            let duration = f32::from_le_bytes(v);
            if duration.is_finite() && duration > 0. {
                seconds = duration as f64
            }
        }
    }
    let mut date: DateTime<Local> = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH).into();
    let info = path.with_added_extension("info");
    if regular(&info, false).is_ok_and(|m| m.len() < 8_388_608)
        && let Ok(buf) = fs::read(&info)
        && let Some(time) = Proto(&buf).field(2).and_then(|v| Proto(v).var())
        && let Some(d) = DateTime::from_timestamp(time as i64, 0)
        && time > 1_000_000_000
    {
        date = d.with_timezone(&Local)
    }
    let name = path
        .file_name()
        .context("缺少文件名")?
        .to_string_lossy()
        .into_owned();
    Ok(Demo {
        member: None,
        identity: identity(&path)?,
        source: source(
            &server,
            if source_name.is_empty() {
                &name
            } else {
                source_name
            },
        ),
        path,
        file: name,
        map,
        seconds,
        stamp: date.format("%Y-%m-%d %H:%M").to_string(),
        date: date.timestamp(),
    })
}
pub fn scan(folders: &[Folder], root: &Path, previous: Vec<Demo>) -> (Vec<Demo>, Vec<String>) {
    let mut known: HashMap<PathBuf, Vec<Demo>> = HashMap::new();
    for demo in previous {
        if demo.member.is_some() {
            known.entry(demo.path.clone()).or_default().push(demo);
        }
    }
    let mut out = Vec::new();
    let mut new_members = false;
    let managed = normal(root);
    let beneath = format!("{managed}\\");
    let mut seen = HashSet::new();
    let mut errs = Vec::new();
    for folder in folders {
        let mut stack = vec![folder.path.clone()];
        while let Some(dir) = stack.pop() {
            let here = normal(&dir);
            if here == managed || here.starts_with(&beneath) {
                continue;
            }
            if regular(&dir, true).is_err() {
                errs.push(dir.display().to_string());
                continue;
            }
            let Ok(items) = fs::read_dir(&dir) else {
                errs.push(dir.display().to_string());
                continue;
            };
            for entry in items.flatten() {
                let p = entry.path();
                let Ok(ty) = entry.file_type() else { continue };
                if ty.is_dir() && folder.include_sub_folders {
                    stack.push(p)
                } else if ty.is_file() {
                    if p.extension().is_some_and(|v| v.eq_ignore_ascii_case("dem")) {
                        if seen.insert(normal(&p))
                            && let Ok(d) = inspect(p)
                        {
                            out.push(d)
                        }
                    } else if crate::archive::kind(&p).is_some() && seen.insert(normal(&p)) {
                        if let Some(mut rows) = known.remove(&p)
                            && rows
                                .first()
                                .is_some_and(|d| identity(&p).is_ok_and(|id| id == d.identity))
                        {
                            out.append(&mut rows);
                            continue;
                        }
                        match crate::archive::list(&p) {
                            Ok(mut rows) => {
                                new_members |= !rows.is_empty();
                                out.append(&mut rows)
                            }
                            Err(e) => errs.push(format!(
                                "{} · {e}",
                                p.file_name().unwrap_or_default().to_string_lossy()
                            )),
                        }
                    }
                }
            }
        }
    }
    if new_members {
        crate::archive::restore_previews(root, &mut out)
    }
    (out, errs)
}

pub fn file_compare(a: &str, b: &str) -> Ordering {
    #[link(name = "shlwapi")]
    unsafe extern "system" {
        fn StrCmpLogicalW(a: *const u16, b: *const u16) -> i32;
    }
    let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<_>>();
    let a = wide(a);
    let b = wide(b);
    // SAFETY: both vectors contain live, null-terminated UTF-16 strings.
    unsafe { StrCmpLogicalW(a.as_ptr(), b.as_ptr()) }.cmp(&0)
}
pub fn filtered(
    list: &[Demo],
    search: &str,
    map: Option<&str>,
    folder: Option<&Path>,
    order: usize,
) -> Vec<usize> {
    let q = search.to_lowercase();
    let words: Vec<_> = q.split_whitespace().collect();
    let prefix = folder.map(|p| format!("{}\\", normal(p)));
    let mut ids: Vec<_> = list
        .iter()
        .enumerate()
        .filter(|(_, d)| {
            if map.is_some_and(|m| {
                if m.is_empty() {
                    d.member.is_none()
                } else {
                    m != d.map
                }
            }) || prefix
                .as_ref()
                .is_some_and(|p| !normal(&d.path).starts_with(p))
            {
                return false;
            }
            let text = format!("{} {} {}", d.label(), d.map, title(&d.map)).to_lowercase();
            words
                .iter()
                .all(|word| text.contains(word) || d.stamp.contains(&word.replace(['.', '/'], "-")))
        })
        .map(|(i, _)| i)
        .collect();
    ids.sort_by(|&i, &j| {
        let a = &list[i];
        let b = &list[j];
        let by_time = || {
            if order == 1 {
                a.date.cmp(&b.date)
            } else {
                b.date.cmp(&a.date)
            }
        };
        match order {
            2 => b.seconds.total_cmp(&a.seconds).then_with(by_time),
            3 => Ordering::Equal,
            _ => by_time(),
        }
        .then_with(|| file_compare(&a.file, &b.file))
    });
    ids
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn folder_filter_and_search() {
        let list: Vec<_> = ["d10.dem", "d2.dem"]
            .into_iter()
            .map(|name| Demo {
                file: name.into(),
                path: PathBuf::from(r"D:\GO").join(name),
                map: "de_dust2".into(),
                stamp: "2026-10-11 00:28".into(),
                ..Default::default()
            })
            .collect();
        assert_eq!(
            filtered(&list, "Dust 2026/10/11", None, Some(Path::new("D:/go")), 3),
            [1, 0]
        );
        assert!(filtered(&list, "", None, Some(Path::new("D:/g")), 1).is_empty());
        assert_eq!(title("de_dust2"), "Dust 2");
    }
    #[test]
    fn scan_recovers_and_deduplicates_paths_not_content() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let base = tmp.path().join("中文 录像");
        let nested = base.join("决赛");
        let mut settings = vec![Folder {
            path: base.clone(),
            include_sub_folders: false,
        }];
        assert_eq!(
            scan(&settings, &tmp.path().join("managed"), Vec::new())
                .1
                .len(),
            1
        );
        fs::create_dir_all(&nested)?;
        assert!(
            scan(&settings, &tmp.path().join("managed"), Vec::new())
                .0
                .is_empty()
        );
        // Synthetic CS2 file header with just the map field.
        let bytes = b"PBDEMS2\0\0\0\0\0\0\0\0\0\x01\x00\x0a\x2a\x08de_dust2";
        let a = base.join("选手 1.dem");
        let b = nested.join("选手 1.dem");
        fs::write(&a, bytes)?;
        fs::write(&b, bytes)?;
        fs::write(base.join("缺头.dem"), b"PBDEMS2")?;
        fs::write(base.join("ignore.dem.tmp"), bytes)?;
        let (flat, warnings) = scan(&settings, &tmp.path().join("managed"), Vec::new());
        assert!(warnings.is_empty());
        assert_eq!(flat.len(), 1);
        assert_eq!(flat[0].map, "de_dust2");
        assert_eq!(flat[0].path, a);
        assert!(require_demo(&b, &settings).is_err());
        settings[0].include_sub_folders = true;
        require_demo(&b, &settings)?;
        settings.push(Folder {
            path: nested.clone(),
            include_sub_folders: false,
        });
        let (both, warnings) = scan(&settings, &tmp.path().join("managed"), Vec::new());
        assert!(warnings.is_empty());
        assert_eq!(both.len(), 2);
        assert_eq!(
            filtered(&both, "选手 Dust", None, Some(&nested), 0).len(),
            1
        );
        assert_eq!(key_of(&a)?, key_of(&b)?);
        let mut other = bytes.to_vec();
        other.extend([1u8; 4096]);
        fs::write(&b, other)?;
        assert_ne!(key_of(&a)?, key_of(&b)?);
        Ok(())
    }
    #[test]
    fn truncated_protobuf_is_rejected() {
        assert!(Proto(&[1, 0, 50, 2]).msg(1).is_none());
        assert_eq!(Proto(&[42, 3, 97, 98, 99]).text(5).as_deref(), Some("abc"));
    }
}
