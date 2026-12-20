//! Durable project state is independent of every regenerated replay index.
//! A migration becomes visible by a single same-volume directory rename.
use crate::{
    analyzer::{self, valid_key},
    library::{self, Demo, Folder},
    model::{Tick, Timeline, valid_id},
};
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    #[default]
    Pending,
    Recording,
    Checking,
    Done,
    Interrupted,
}
impl Status {
    pub fn text(self) -> &'static str {
        match self {
            Self::Pending => "待录制",
            Self::Recording => "录制中",
            Self::Checking => "核验中",
            Self::Done => "已完成",
            Self::Interrupted => "已中断",
        }
    }
}
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Clip {
    pub id: String,
    pub start: Tick,
    pub end: Tick,
    pub player: String,
    pub status: Status,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub take: Option<PathBuf>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attempt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory_id: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub files: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub needs_inspection: bool,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}
impl Clip {
    pub fn unsettled(&self) -> bool {
        self.needs_inspection || matches!(self.status, Status::Recording | Status::Checking)
    }
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Project {
    pub key: String,
    pub player: String,
    pub revision: u64,
    pub clips: Vec<Clip>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}
impl Project {
    pub fn validate(&self, key: &str) -> Result<()> {
        ensure!(
            valid_key(key) && self.key == key && valid_id(&self.player),
            "旧项目文件身份不符"
        );
        let mut ids = BTreeSet::new();
        for c in &self.clips {
            ensure!(
                !c.id.is_empty()
                    && ids.insert(c.id.as_str())
                    && valid_id(&c.player)
                    && c.start >= 0
                    && c.end > c.start,
                "项目含损坏或重复的片段"
            )
        }
        Ok(())
    }
    pub fn next(&self) -> Option<usize> {
        if self.clips.iter().any(Clip::unsettled) {
            return None;
        }
        self.clips
            .iter()
            .position(|c| c.status != Status::Done)
            .filter(|&i| self.clips[i].status == Status::Pending && !self.clips[i].needs_inspection)
    }
    pub fn save_cut(
        &mut self,
        tl: &Timeline,
        edit: Option<&str>,
        a: Tick,
        b: Tick,
        player: &str,
    ) -> Result<()> {
        ensure!(tl.valid_cut(a, b, player), "选段范围或玩家无效");
        if let Some(id) = edit {
            let row = self
                .clips
                .iter_mut()
                .find(|c| c.id == id && c.status == Status::Pending && !c.needs_inspection)
                .context("只能编辑待录片段")?;
            row.start = a;
            row.end = b;
            row.player = player.to_owned()
        } else {
            self.clips.push(Clip {
                id: Uuid::new_v4().to_string(),
                start: a,
                end: b,
                player: player.into(),
                ..Default::default()
            })
        }
        Ok(())
    }
    pub fn change_clip(&mut self, id: &str, retry: bool) -> Result<()> {
        let idx = self
            .clips
            .iter()
            .position(|c| c.id == id)
            .context("片段已变更")?;
        let c = &mut self.clips[idx];
        ensure!(
            !c.unsettled() && c.status != Status::Done,
            "该片段已完成或仍在核验"
        );
        if retry {
            ensure!(c.status == Status::Interrupted, "只能重试已中断的片段");
            c.status = Status::Pending;
            c.take = None;
            c.error = None;
            c.attempt = None;
            c.duration = None;
            c.directory_id = None;
            c.files.clear();
            c.needs_inspection = false;
        } else {
            self.clips.remove(idx);
        }
        Ok(())
    }
}

#[derive(Clone, Default, Debug, PartialEq, Serialize, Deserialize)]
pub struct Settings {
    #[serde(default)]
    pub folders: Vec<Folder>,
    #[serde(default)]
    pub ui: Value,
    #[serde(default)]
    pub demos: Value,
    #[serde(default, rename = "pinnedPlayerSteamId")]
    pub pinned: Value,
    #[serde(default, rename = "viewer2D")]
    pub viewer: Value,
    #[serde(default)]
    pub analyze: Value,
    #[serde(default)]
    pub playback: Value,
    #[serde(default)]
    pub video: Value,
    #[serde(default)]
    pub order: usize,
    #[serde(default)]
    pub list_view: bool,
}
pub fn read<T: DeserializeOwned>(p: &Path) -> Result<T> {
    library::regular(p, false)?;
    let raw = fs::read(p)?;
    Ok(serde_json::from_slice(
        raw.strip_prefix(&[239, 187, 191]).unwrap_or(&raw),
    )?)
}
pub(crate) fn write<T: Serialize>(path: &Path, value: &T) -> Result<()> {
    let parent = path.parent().context("缺少保存路径")?;
    library::regular(parent, true)?;
    if path.try_exists()? {
        library::regular(path, false)?;
    }
    let mut file = tempfile::Builder::new()
        .prefix(".writing-")
        .tempfile_in(parent)?;
    file.write_all(&serde_json::to_vec(value)?)?;
    file.as_file().sync_all()?;
    file.persist(path)?;
    Ok(())
}
pub fn project_files(folder: &Path) -> Result<Vec<PathBuf>> {
    let mut paths = vec![];
    if !folder.try_exists()? {
        return Ok(paths);
    }
    library::regular(folder, true)?;
    for entry in fs::read_dir(folder)? {
        let p = entry?.path();
        if p.extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("json"))
        {
            ensure!(
                p.file_stem()
                    .and_then(|v| v.to_str())
                    .is_some_and(valid_key),
                "无法识别的项目记录 · {}",
                p.display()
            );
            library::regular(&p, false)?;
            paths.push(p)
        }
    }
    paths.sort();
    Ok(paths)
}
pub fn load_project(path: &Path) -> Result<Project> {
    let key = path
        .file_stem()
        .and_then(|s| s.to_str())
        .context("项目文件名无效")?;
    let p: Project = read(path)?;
    p.validate(key)?;
    Ok(p)
}
fn create_dir(dir: &Path) -> Result<()> {
    fs::create_dir_all(dir)?;
    library::regular(dir, true)?;
    Ok(())
}
fn migration(legacy: &Path, target: &Path) -> Result<()> {
    if target.try_exists()? {
        library::regular(target, true)?;
        return Ok(());
    }
    let parent = target.parent().context("迁移路径异常")?;
    let dir = tempfile::Builder::new()
        .prefix("import-")
        .tempdir_in(parent)?;
    let base = dir.path();
    let dest = base.join("projects");
    create_dir(&dest)?;
    let config = legacy.join("settings.json");
    if legacy.try_exists()? {
        library::regular(legacy, true)?;
    }
    let settings: Settings = if config.try_exists()? {
        read(&config).context("现有设置读取失败，原数据已保留")?
    } else {
        Default::default()
    };
    write(&base.join("settings.json"), &settings)?;
    let mut originals = BTreeMap::new();
    let format = legacy.join("format.json");
    let from = if format.try_exists()? {
        ensure!(
            read::<u32>(&format)? == 1 && config.try_exists()?,
            "旧数据版本不受支持或设置缺失"
        );
        let projects = legacy.join("projects");
        library::regular(&projects, true)?;
        projects
    } else {
        legacy.join("pov")
    };
    for path in project_files(&from)? {
        let original = load_project(&path).context("旧选段记录损坏，原数据已保留")?;
        let copy = dest.join(format!("{}.json", original.key));
        write(&copy, &original)?;
        ensure!(load_project(&copy)? == original, "选段核对失败");
        originals.insert(path, original);
    }
    let current: Settings = if config.try_exists()? {
        read(&config)?
    } else {
        Default::default()
    };
    ensure!(
        current == settings && read::<Settings>(&base.join("settings.json"))? == settings,
        "迁移期间设置发生变化"
    );
    ensure!(
        project_files(&from)?.len() == originals.len()
            && project_files(&dest)?.len() == originals.len(),
        "项目数量已变更"
    );
    for (path, src) in &originals {
        ensure!(&load_project(path)? == src, "迁移期间项目已更新")
    }
    write(&base.join("format.json"), &1u32)?;
    fs::rename(base, target).context("迁移未完成，已保留旧版数据")?;
    Ok(())
}

pub struct Store {
    pub root: PathBuf,
    _lock: File,
}
impl Store {
    /// The executable owns its data location, regardless of the working directory
    /// supplied by a shortcut. Previous installations are read only on first use.
    pub fn portable() -> Result<Self> {
        let exe = std::env::current_exe()?;
        let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
        let profile = std::env::var_os("USERPROFILE").map(PathBuf::from);
        Self::beside(&exe, local.as_deref(), profile.as_deref())
    }
    fn beside(exe: &Path, local: Option<&Path>, profile: Option<&Path>) -> Result<Self> {
        let home = exe.parent().context("无法定位 TAKE.exe")?.join("data");
        let root = home.join("library");
        let open = || -> Result<Self> {
            if home.try_exists()? {
                library::regular(&home, true)?;
                if root.try_exists()? {
                    library::regular(&root, true)?;
                    ensure!(root.join("format.json").try_exists()?, "此目录已有其他数据");
                    return Self::existing(&home);
                }
                for item in fs::read_dir(&home)? {
                    let name = item?.file_name();
                    ensure!(
                        name == "app.lock" || name.to_string_lossy().starts_with("import-"),
                        "此目录已有其他数据"
                    );
                }
            }
            if let Some(local) = local.filter(|p| p.is_absolute()) {
                let older = local.join("TAKE/library");
                if older.try_exists()? {
                    library::regular(&local.join("TAKE"), true)?;
                    library::regular(&older, true)?;
                    ensure!(
                        older.join("format.json").try_exists()?,
                        "旧版数据格式不完整"
                    );
                    return Self::open(&home, &older);
                }
            }
            let legacy = profile
                .filter(|p| p.is_absolute())
                .map(|p| p.join(".csdm-pov"));
            Self::open(&home, legacy.as_deref().unwrap_or(&root))
        };
        open().with_context(|| {
            format!(
                "无法打开数据目录 {}，请确认程序所在目录可写",
                home.display()
            )
        })
    }
    pub fn open(home: &Path, legacy: &Path) -> Result<Self> {
        Self::acquire(home, Some(legacy))
    }
    pub fn existing(home: &Path) -> Result<Self> {
        Self::acquire(home, None)
    }
    fn acquire(home: &Path, legacy: Option<&Path>) -> Result<Self> {
        if legacy.is_some() {
            create_dir(home)?
        } else {
            library::regular(home, true)?;
        }
        let lock_path = home.join("app.lock");
        if lock_path.try_exists()? {
            library::regular(&lock_path, false)?;
        }
        let handle = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(lock_path)?;
        fs2::FileExt::try_lock_exclusive(&handle).context("TAKE 已在运行")?;
        let root = home.join("library");
        if let Some(from) = legacy {
            migration(from, &root)?
        } else {
            library::regular(&root, true)?;
        }
        ensure!(
            read::<u32>(&root.join("format.json"))? == 1,
            "无法识别此版本的项目数据"
        );
        for name in ["projects", "cache", "jobs"] {
            create_dir(&root.join(name))?;
        }
        analyzer::cleanup_jobs(&root.join("jobs"))?;
        crate::archive::cleanup_jobs(&root.join("jobs"))?;
        Ok(Self {
            root,
            _lock: handle,
        })
    }
    pub fn load_settings(&self) -> Result<Settings> {
        read(&self.root.join("settings.json"))
    }
    pub fn update_settings(&self, s: &Settings) -> Result<()> {
        write(&self.root.join("settings.json"), s)
    }
    pub fn path(&self, key: &str) -> Result<PathBuf> {
        ensure!(valid_key(key), "项目编号无效");
        Ok(self.root.join("projects").join(format!("{key}.json")))
    }
    pub fn load(&self, key: &str, default: &str) -> Result<Project> {
        let p = self.path(key)?;
        if p.try_exists()? {
            load_project(&p)
        } else {
            Ok(Project {
                key: key.into(),
                player: default.into(),
                ..Default::default()
            })
        }
    }
    pub fn persist(&self, p: &mut Project) -> Result<()> {
        let path = self.path(&p.key)?;
        p.validate(&p.key)?;
        if path.try_exists()? {
            let current = load_project(&path)?;
            ensure!(
                current.revision == p.revision,
                "选段已更新，请重新打开这份录像"
            );
        } else {
            ensure!(p.revision == 0, "项目已清除，请重新打开录像");
        }
        let mut saved = p.clone();
        saved.revision = saved.revision.checked_add(1).context("版本号异常")?;
        write(&path, &saved)?;
        *p = saved;
        Ok(())
    }
    pub fn change(
        &self,
        p: &mut Project,
        edit: impl FnOnce(&mut Project) -> Result<()>,
    ) -> Result<()> {
        let mut staged = p.clone();
        edit(&mut staged)?;
        self.persist(&mut staged)?;
        *p = staged;
        Ok(())
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum DeleteMode {
    Clear,
    All,
    Erase,
}
#[derive(PartialEq, Eq, PartialOrd, Ord)]
struct FileSeal {
    path: PathBuf,
    identity: String,
    hash: String,
}
impl FileSeal {
    fn read(path: &Path) -> Result<Self> {
        let identity = library::identity(path)?;
        let hash = library::key_of(path)?;
        ensure!(
            library::identity(path)? == identity,
            "文件已变化 · {}",
            path.display()
        );
        Ok(Self {
            path: path.to_owned(),
            identity,
            hash,
        })
    }
    /// Pin a regular file, excluding concurrent writes, renames and deletes.
    /// Every candidate is opened before removing the first file.
    fn pin(&self, delete: bool) -> Result<Pinned> {
        use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
        use windows_sys::Win32::{Foundation::GENERIC_READ, Storage::FileSystem::*};
        let path = &self.path;
        library::regular(path, false)?;
        let file = OpenOptions::new()
            .access_mode(GENERIC_READ | if delete { DELETE } else { 0 })
            .share_mode(FILE_SHARE_READ)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(path)
            .with_context(|| format!("无法锁定文件 · {}", path.display()))?;
        ensure!(
            library::identity_of(&file)? == self.identity,
            "文件已被替换 · {}",
            path.display()
        );
        if delete {
            let mut info = BY_HANDLE_FILE_INFORMATION::default();
            // SAFETY: the handle stays open and info is writable for this call.
            if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
                return Err(std::io::Error::last_os_error().into());
            }
            ensure!(
                info.nNumberOfLinks == 1 && info.dwFileAttributes & FILE_ATTRIBUTE_READONLY == 0,
                "文件为只读或有多个硬链接 · {}",
                path.display()
            );
        }
        ensure!(
            library::hash_stream(&file, || false)? == self.hash,
            "确认后文件内容发生变化 · {}",
            path.display()
        );
        Ok(Pinned {
            file,
            path: path.clone(),
            delete,
        })
    }
}
struct Pinned {
    file: File,
    path: PathBuf,
    delete: bool,
}
impl Pinned {
    fn remove(self) -> Result<()> {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Storage::FileSystem::*;
        ensure!(self.delete, "拒绝删除仅供校验的文件");
        let info = FILE_DISPOSITION_INFO { DeleteFile: true };
        // SAFETY: delete by verified handle, never by a second name lookup.
        if unsafe {
            SetFileInformationByHandle(
                self.file.as_raw_handle(),
                FileDispositionInfo,
                (&info as *const FILE_DISPOSITION_INFO).cast(),
                std::mem::size_of_val(&info) as u32,
            )
        } == 0
        {
            return Err(std::io::Error::last_os_error())
                .with_context(|| format!("未能删除 · {}", self.path.display()));
        }
        Ok(())
    }
}
#[derive(PartialEq, Eq)]
struct Target {
    demo: FileSeal,
    companions: Vec<FileSeal>,
    // (display path, hash of the uncompressed Demo). The FileSeal still
    // authenticates the whole archive when a clear operation is confirmed.
    member: Option<(String, String)>,
}
impl Target {
    fn key(&self) -> &str {
        self.member.as_ref().map_or(&self.demo.hash, |(_, key)| key)
    }
    fn companions(path: &Path) -> Result<Vec<FileSeal>> {
        let mut companions = vec![];
        for suffix in ["info", "vdm"] {
            let p = path.with_added_extension(suffix);
            match fs::symlink_metadata(&p) {
                Ok(_) => companions.push(FileSeal::read(&p)?),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
                Err(e) => return Err(e.into()),
            }
        }
        Ok(companions)
    }
    fn inspect(path: &Path, folders: &[Folder]) -> Result<Self> {
        library::require_demo(path, folders)?;
        Ok(Self {
            demo: FileSeal::read(path)?,
            companions: Self::companions(path)?,
            member: None,
        })
    }
}
pub struct Review {
    pub mode: DeleteMode,
    started: Instant,
    targets: Vec<Target>,
    count: usize,
    derived: Vec<FileSeal>,
    folders: Vec<Folder>,
}
impl Review {
    pub fn count(&self) -> usize {
        self.count
    }
    pub fn archive_member(&self) -> bool {
        self.targets.first().is_some_and(|t| t.member.is_some())
    }
    pub fn sidecars(&self) -> usize {
        self.targets.iter().map(|d| d.companions.len()).sum()
    }
    pub fn label(&self) -> String {
        self.targets.first().map_or(String::new(), |t| {
            t.member.as_ref().map_or_else(
                || t.demo.path.to_string_lossy().into_owned(),
                |(name, _)| name.clone(),
            )
        })
    }
    pub fn affects(&self, key: &str) -> bool {
        self.mode == DeleteMode::All || self.targets.iter().any(|t| t.key() == key)
    }
    fn files(root: &Path, targets: &[Target], all: bool) -> Result<Vec<FileSeal>> {
        let mut files = vec![];
        for (dir, extension) in [("projects", "json"), ("cache", "sqlite")] {
            // Archive previews share the exact same content key as their replay.
            let folder = root.join(dir);
            library::regular(&folder, true)?;
            for entry in fs::read_dir(&folder)? {
                let p = entry?.path();
                if p.extension()
                    .is_none_or(|e| e != extension && !(dir == "cache" && e == "preview"))
                {
                    continue;
                }
                let Some(id) = p
                    .file_stem()
                    .and_then(|v| v.to_str())
                    .filter(|v| valid_key(v))
                else {
                    continue;
                };
                if !all && !targets.iter().any(|t| t.key() == id) {
                    continue;
                }
                let seal = FileSeal::read(&p)?;
                if dir == "projects"
                    && let Ok(project) = load_project(&p)
                {
                    ensure!(
                        !project.clips.iter().any(Clip::unsettled),
                        "请先等待录制和素材核验结束"
                    );
                }
                files.push(seal);
            }
        }
        files.sort();
        Ok(files)
    }
    pub fn create(store: &Store, mode: DeleteMode, demos: &[Demo]) -> Result<Self> {
        ensure!(
            mode == DeleteMode::All || demos.len() == 1,
            "请选择一份录像"
        );
        let folders = store.load_settings()?.folders;
        let mut targets = vec![];
        let mut seen = BTreeSet::new();
        for demo in demos {
            if demo.member.is_some() {
                ensure!(mode != DeleteMode::Erase, "不会删除压缩包或修改包内文件");
                if mode == DeleteMode::All {
                    continue;
                }
                demo.require_source(&folders)?;
                let file = FileSeal::read(&demo.path)?;
                ensure!(demo.identity == file.identity, "压缩包已变更");
                let key = crate::archive::content_key(demo)?;
                targets.push(Target {
                    demo: file,
                    companions: Vec::new(),
                    member: Some((demo.location(), key)),
                });
                continue;
            }
            if !seen.insert(library::normal(&demo.path)) {
                continue;
            }
            let target = Target::inspect(&demo.path, &folders)?;
            ensure!(
                target.demo.identity == demo.identity,
                "Demo 已变更，请刷新列表"
            );
            targets.push(target)
        }
        let derived = Self::files(&store.root, &targets, mode == DeleteMode::All)?;
        Ok(Self {
            mode,
            count: demos.len(),
            targets,
            derived,
            folders,
            started: Instant::now(),
        })
    }
    /// Consuming this value makes a confirmation single-use. The source is
    /// removed last, so a partial failure still leaves a visible retry target.
    pub fn confirm(self, store: &Store) -> Result<()> {
        ensure!(
            self.started.elapsed() <= Duration::from_secs(300),
            "确认已过期，请重新选择"
        );
        let folders = store.load_settings()?.folders;
        ensure!(self.folders == folders, "扫描目录已变化，请重新确认");
        let erase = self.mode == DeleteMode::Erase;
        let mut sources = vec![];
        let mut companions = vec![];
        for t in &self.targets {
            if t.member.is_some() {
                ensure!(
                    !erase && crate::archive::kind(&t.demo.path).is_some(),
                    "压缩包只可读取"
                );
                library::require_in_folders(&t.demo.path, &folders)?;
            } else {
                library::require_demo(&t.demo.path, &folders)?;
            }
            sources.push(t.demo.pin(erase)?);
            for file in &t.companions {
                companions.push(file.pin(true)?)
            }
        }
        let mut derived = vec![];
        for file in &self.derived {
            derived.push(file.pin(true)?)
        }
        ensure!(
            self.derived == Self::files(&store.root, &self.targets, self.mode == DeleteMode::All)?,
            "项目已变化，请重新确认"
        );
        for t in &self.targets {
            ensure!(
                t.member.is_some() || Target::companions(&t.demo.path)? == t.companions,
                "附属文件已变化，请重新确认"
            );
        }
        for file in derived.into_iter().chain(companions) {
            file.remove()?
        }
        if erase {
            for file in sources {
                file.remove()?
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn portable_location_survives_move_and_never_overwrites_other_data() -> Result<()> {
        let (tmp, old, new, _, original) = fixture();
        let local = tmp.path().join("local");
        let legacy = local.join("TAKE");
        let previous = Store::open(&legacy, &old)?;
        let settings = previous.load_settings()?;
        drop(previous);
        let exe = new.join("TAKE.exe");
        let portable = Store::beside(&exe, Some(&local), None)?;
        assert_eq!(portable.root, new.join("data/library"));
        assert_eq!(portable.load_settings()?, settings);
        assert_eq!(portable.load(&original.key, &original.player)?, original);
        drop(portable);
        let moved = tmp.path().join("移动 位置");
        fs::rename(&new, &moved)?;
        let again = Store::beside(&moved.join("TAKE.exe"), None, None)?;
        assert_eq!(again.load(&original.key, &original.player)?, original);
        fs::create_dir_all(new.join("data"))?;
        fs::write(new.join("data/user.txt"), b"keep")?;
        assert!(Store::beside(&exe, None, None).is_err());
        assert!(!new.join("data/app.lock").exists());
        Ok(())
    }
    fn fixture() -> (tempfile::TempDir, PathBuf, PathBuf, Demo, Project) {
        let tmp = tempfile::tempdir().unwrap();
        let old = tmp.path().join("legacy");
        let new = tmp.path().join("TAKE");
        let src = tmp.path().join("demos");
        create_dir(&src).unwrap();
        create_dir(&old.join("pov")).unwrap();
        let path = src.join("x.dem");
        fs::write(&path, b"sample").unwrap();
        fs::write(path.with_added_extension("info"), "first").unwrap();
        fs::write(path.with_added_extension("vdm"), "test").unwrap();
        let settings = Settings {
            folders: vec![Folder {
                path: src,
                include_sub_folders: false,
            }],
            ..Default::default()
        };
        write(&old.join("settings.json"), &settings).unwrap();
        let demo = Demo {
            identity: library::identity(&path).unwrap(),
            path: path.clone(),
            ..Default::default()
        };
        let mut p = Project {
            key: library::key_of(&path).unwrap(),
            player: "123".into(),
            revision: 4,
            ..Default::default()
        };
        for (i, status) in [Status::Done, Status::Pending].into_iter().enumerate() {
            p.clips.push(Clip {
                id: i.to_string(),
                player: (123 + i).to_string(),
                status,
                start: 100,
                end: 200,
                take: (i == 0).then(|| PathBuf::from("take0000")),
                ..Default::default()
            })
        }
        write(&old.join("pov").join(format!("{}.json", p.key)), &p).unwrap();
        (tmp, old, new, demo, p)
    }
    #[test]
    fn import_once_and_forget_after_reset() {
        let (_tmp, old, new, d, p) = fixture();
        let store = Store::open(&new, &old).unwrap();
        let q = store.load(&p.key, "321").unwrap();
        assert_eq!(p, q);
        assert_eq!(q.next(), Some(1));
        let review = Review::create(&store, DeleteMode::Clear, std::slice::from_ref(&d)).unwrap();
        assert_eq!(review.sidecars(), 2);
        review.confirm(&store).unwrap();
        assert!(
            d.path.exists()
                && !d.path.with_added_extension("info").exists()
                && !d.path.with_added_extension("vdm").exists()
        );
        drop(store);
        let st = Store::open(&new, &old).unwrap();
        assert!(st.load(&p.key, "321").unwrap().clips.is_empty());
        assert_eq!(project_files(&old.join("pov")).unwrap().len(), 1);
    }
    #[test]
    fn no_stale_writes_or_skipping() {
        let (_tmp, old, new, _, mut p) = fixture();
        let store = Store::open(&new, &old).unwrap();
        let mut stale = p.clone();
        p.clips[1].status = Status::Interrupted;
        p.clips[1].error = Some("test".into());
        p.clips.push(Clip {
            id: "3".into(),
            player: "123".into(),
            start: 30,
            end: 100,
            ..Default::default()
        });
        store.persist(&mut p).unwrap();
        assert!(store.persist(&mut stale).is_err());
        assert!(p.next().is_none());
        assert!(p.change_clip("0", false).is_err());
        p.change_clip("1", true).unwrap();
        assert_eq!(p.next(), Some(1));
        assert!(p.clips[1].error.is_none());
    }
    #[test]
    fn changed_companion_blocks_deletion() {
        let (_tmp, old, new, d, p) = fixture();
        let store = Store::open(&new, &old).unwrap();
        let scope = Review::create(&store, DeleteMode::Erase, std::slice::from_ref(&d)).unwrap();
        fs::write(d.path.with_added_extension("info"), "different file").unwrap();
        assert!(scope.confirm(&store).is_err());
        assert!(d.path.exists());
        assert_eq!(p, store.load(&p.key, "123").unwrap());
    }
    #[test]
    fn erase_exact_file_only() {
        let (_tmp, old, new, d, _) = fixture();
        let store = Store::open(&new, &old).unwrap();
        let other = d.path.with_file_name("xx.dem");
        fs::copy(&d.path, &other).unwrap();
        let kept = other.with_added_extension("info");
        fs::write(&kept, "keep").unwrap();
        Review::create(&store, DeleteMode::Erase, std::slice::from_ref(&d))
            .unwrap()
            .confirm(&store)
            .unwrap();
        assert!(!d.path.exists() && other.exists() && kept.exists());
    }
    #[test]
    fn guard_replacement_expiry_and_busy_project() -> Result<()> {
        let (_tmp, old, new, d, mut p) = fixture();
        let store = Store::open(&new, &old)?;
        let preview = || Review::create(&store, DeleteMode::Erase, std::slice::from_ref(&d));
        let mut expired = preview()?;
        expired.started -= Duration::from_secs(301);
        assert!(expired.confirm(&store).is_err());
        let ticket = preview()?;
        let vdm = d.path.with_added_extension("vdm");
        let original_time = fs::metadata(&vdm)?.modified()?;
        fs::write(&vdm, "TEST")?;
        File::options()
            .write(true)
            .open(&vdm)?
            .set_modified(original_time)?;
        assert!(ticket.confirm(&store).is_err());
        let ticket = preview()?;
        let other = d.path.with_file_name("other.vdm");
        fs::hard_link(&vdm, &other)?;
        assert!(ticket.confirm(&store).is_err());
        fs::remove_file(&other)?;
        let ticket = preview()?;
        store.change(&mut p, |p| {
            p.clips[1].status = Status::Checking;
            Ok(())
        })?;
        assert!(ticket.confirm(&store).is_err());
        assert!(preview().is_err());
        assert!(d.path.exists() && vdm.exists());
        assert_eq!(store.load(&p.key, "")?, p);
        Ok(())
    }
    #[test]
    fn readonly_companion_cannot_destroy_the_project() -> Result<()> {
        let (_tmp, old, new, d, p) = fixture();
        let store = Store::open(&new, &old)?;
        let ticket = Review::create(&store, DeleteMode::Erase, std::slice::from_ref(&d))?;
        let vdm = d.path.with_added_extension("vdm");
        let saved = fs::metadata(&vdm)?.permissions();
        let mut permissions = saved.clone();
        permissions.set_readonly(true);
        fs::set_permissions(&vdm, permissions)?;
        let denied = ticket.confirm(&store);
        fs::set_permissions(&vdm, saved)?;
        assert!(denied.is_err());
        assert_eq!(store.load(&p.key, "")?, p);
        assert!(vdm.exists() && d.path.exists() && d.path.with_added_extension("info").exists());
        Ok(())
    }
    #[test]
    fn all_includes_unlisted_projects_but_not_material() -> Result<()> {
        let (_tmp, old, new, d, p) = fixture();
        let store = Store::open(&new, &old)?;
        let mut missing = p.clone();
        missing.key = "1".repeat(64);
        missing.revision = 0;
        store.persist(&mut missing)?;
        let cache = store.root.join(format!("cache/{}.sqlite", missing.key));
        fs::write(&cache, "cache")?;
        let unrelated = d.path.with_file_name("x.dem.old.info");
        fs::write(&unrelated, "unrelated")?;
        let video = d.path.with_file_name("screen.mp4");
        fs::write(&video, "keep")?;
        Review::create(&store, DeleteMode::All, std::slice::from_ref(&d))?.confirm(&store)?;
        assert!(project_files(&store.root.join("projects"))?.is_empty());
        assert!(!cache.exists() && d.path.exists() && unrelated.exists() && video.exists());
        assert!(!d.path.with_added_extension("vdm").exists());
        assert_eq!(store.load_settings()?.folders.len(), 1);
        Ok(())
    }
    #[test]
    fn migrate_every_status_and_material_link_without_resuming() -> Result<()> {
        let (_tmp, old, new, d, mut p) = fixture();
        for (i, status) in [Status::Recording, Status::Checking, Status::Interrupted]
            .into_iter()
            .enumerate()
        {
            let id = format!("job-{i}");
            p.clips.push(Clip {
                id: id.clone(),
                start: 900,
                end: 1540,
                player: "987654".into(),
                status,
                error: Some("等待复核".into()),
                attempt: Some(format!("attempt-{i}")),
                duration: Some(10.),
                take: Some(PathBuf::from(format!(r"D:\Videos\CS\take{i:04}"))),
                directory_id: Some("71-88-99".into()),
                files: BTreeMap::from([
                    ("screen.mp4".into(), "1-2-3".into()),
                    ("audio.wav".into(), "4-5-6".into()),
                ]),
                needs_inspection: i == 2,
                extra: BTreeMap::from([("source".into(), Value::String("existing".into()))]),
            });
        }
        let source = old.join("pov").join(format!("{}.json", p.key));
        write(&source, &p)?;
        fs::remove_file(&d.path)?;
        let first = Store::open(&new, &old)?;
        let saved = first.load(&p.key, "")?;
        assert_eq!(saved, p);
        assert_eq!(saved.next(), None);
        drop(first);
        fs::remove_file(&source)?;
        let again = Store::existing(&new)?;
        assert_eq!(again.load(&p.key, "")?, p);
        assert!(Store::existing(&new).is_err());
        Ok(())
    }
    #[test]
    fn stale_or_linked_project_never_erases_a_source() -> Result<()> {
        let (_tmp, old, new, d, p) = fixture();
        let store = Store::open(&new, &old)?;
        let review = Review::create(&store, DeleteMode::Erase, std::slice::from_ref(&d))?;
        let project = store.path(&p.key)?;
        let other = d.path.with_file_name("another-file.txt");
        fs::hard_link(&project, &other)?;
        assert!(review.confirm(&store).is_err());
        assert_eq!(fs::read(other)?, fs::read(project)?);
        assert!(d.path.exists() && d.path.with_added_extension("info").exists());
        Ok(())
    }
    #[test]
    fn bad_input_has_no_partial_takeover() {
        let (_tmp, old, new, _, p) = fixture();
        fs::write(old.join("pov").join(format!("{}.json", p.key)), b"broken").unwrap();
        assert!(Store::open(&new, &old).is_err());
        assert!(!new.join("library").exists());
    }
}
