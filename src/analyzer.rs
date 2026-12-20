use crate::{
    csv_import::{self, Csv},
    library::{self, Demo},
    model::{RoundData, Timeline},
};
use anyhow::{Context, Result, bail, ensure};
use miniz_oxide::{deflate::compress_to_vec, inflate::decompress_to_vec_with_limit};
use rusqlite::{Connection, OpenFlags, params};
use sha2::{Digest, Sha256};
use std::{
    ffi::OsStr,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};
mod process;

const ENGINE: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/csda.deflate"));
const SHA: &str = "13215e6b1a2113012980b3a28c8db0ef1c8a77ddc5c29d015f3a550cb9ff8ccd";
const VERSION: &str = "csda-1.16.0/csdm/positions/3";
const OWNER: &str = "TAKE/incomplete-analysis/v1";
pub struct Opened {
    pub timeline: Timeline,
    pub path: PathBuf,
    pub key: String,
    pub cached: bool,
}
pub fn decode<T: serde::de::DeserializeOwned>(buf: &[u8]) -> Result<T> {
    let json = decompress_to_vec_with_limit(buf, 128 * 1024 * 1024)
        .map_err(|_| anyhow::anyhow!("缓存损坏"))?;
    Ok(serde_json::from_slice(&json)?)
}
fn encode<T: serde::Serialize>(v: &T) -> Result<Vec<u8>> {
    Ok(compress_to_vec(&serde_json::to_vec(v)?, 2))
}
fn read_only(p: &Path) -> Result<Connection> {
    library::regular(p, false)?;
    let conn = Connection::open_with_flags(p, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    conn.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;")?;
    Ok(conn)
}
fn checksum(n: u32, blob: &[u8]) -> Vec<u8> {
    Sha256::new()
        .chain_update(n.to_le_bytes())
        .chain_update(blob)
        .finalize()
        .to_vec()
}
pub fn round(path: &Path, n: u32) -> Result<RoundData> {
    let c = read_only(path)?;
    let (blob, stored): (Vec<u8>, Vec<u8>) = c.query_row(
        "SELECT payload,checksum FROM round WHERE n=?1",
        [n],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    ensure!(checksum(n, &blob) == stored, "回合缓存损坏，请重新打开录像");
    decode(&blob)
}
fn hit(path: &Path, key: &str, source: &str) -> Result<Timeline> {
    let conn = read_only(path)?;
    let (blob, stored): (Vec<u8>, Vec<u8>) = conn.query_row(
        "SELECT payload,checksum FROM timeline WHERE demo=?1 AND schema_id=?2 AND source=?3",
        params![key, VERSION, source],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    ensure!(checksum(0, &blob) == stored, "时间轴缓存损坏");
    let tl: Timeline = decode(&blob)?;
    let count: usize = conn.query_row("SELECT count(*) FROM round", [], |r| r.get(0))?;
    ensure!(
        count == tl.rounds.len()
            && count > 0
            && tl.rate > 0.
            && tl.ticks > 0
            && !tl.players.is_empty(),
        "缓存不完整"
    );
    // Check compressed records without expanding every map or player track.
    // A corrupt late round must invalidate the cache on open, not hours later.
    let mut list = conn.prepare("SELECT n,payload,checksum FROM round ORDER BY n")?;
    let mut rows = list.query([])?;
    let mut expected = tl.rounds.iter().map(|r| r.n).collect::<Vec<_>>();
    expected.sort_unstable();
    for n in expected {
        let row = rows.next()?.context("缺少回合数据")?;
        let payload = row.get_ref(1)?.as_blob()?;
        ensure!(
            row.get::<_, u32>(0)? == n && row.get_ref(2)?.as_blob()? == checksum(n, payload),
            "回合数据损坏"
        );
    }
    Ok(tl)
}
pub fn valid_key(key: &str) -> bool {
    key.len() == 64
        && key
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}
fn disposable_output(path: &Path) -> bool {
    if path
        .extension()
        .is_some_and(|e| e == "csv" || e == "sqlite" || e == "sqlite-journal")
    {
        return true;
    }
    path.file_name()
        .and_then(OsStr::to_str)
        .and_then(|name| name.strip_prefix("cs-demo-analyzer-"))
        .and_then(|rest| rest.strip_suffix(".positions"))
        .is_some_and(|id| !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn interrupted_parse_only_cleans_identified_spools() -> Result<()> {
        let root = tempfile::tempdir()?;
        let jobs = root.path();
        let folder = jobs.join("parse-incomplete");
        fs::create_dir(&folder)?;
        let spool = folder.join("cs-demo-analyzer-0012345678.positions");
        let unrelated = folder.join("notes.positions");
        let unknown = folder.join("cs-demo-analyzer-saved.positions");
        let outside = jobs.join("cs-demo-analyzer-42.positions");
        for file in [&spool, &unrelated, &unknown, &outside] {
            fs::write(file, b"sample")?;
        }
        cleanup_jobs(jobs)?;
        assert!(spool.exists());
        fs::write(folder.join("owner"), OWNER)?;
        cleanup_jobs(jobs)?;
        assert!(!spool.exists());
        for file in [&unrelated, &unknown, &outside] {
            assert_eq!(fs::read(file)?, b"sample");
        }
        fs::remove_file(unrelated)?;
        fs::remove_file(unknown)?;
        cleanup_jobs(jobs)?;
        assert!(!folder.exists() && outside.exists());
        Ok(())
    }
}

pub fn cleanup_jobs(jobs: &Path) -> Result<()> {
    // Only called while owning the exclusive TAKE instance lock.
    library::regular(jobs, true)?;
    for entry in fs::read_dir(jobs)?.flatten() {
        let folder = entry.path();
        if !entry.file_name().to_string_lossy().starts_with("parse-")
            || library::regular(&folder, true).is_err()
        {
            continue;
        }
        let owner = folder.join("owner");
        if library::regular(&owner, false).is_err()
            || fs::read_to_string(&owner).ok().as_deref() != Some(OWNER)
        {
            continue;
        }
        let exe = folder.join("csda.exe");
        if exe.exists()
            && (library::regular(&exe, false).is_err()
                || library::key_of(&exe)? != SHA
                || fs::remove_file(&exe).is_err())
        {
            continue;
        }
        let mut safe = true;
        for child in fs::read_dir(&folder)? {
            let p = child?.path();
            if p == owner {
                continue;
            }
            if library::regular(&p, false).is_ok() && disposable_output(&p) {
                if fs::remove_file(&p).is_err() {
                    safe = false
                }
            } else {
                safe = false
            }
        }
        if safe {
            fs::remove_file(owner)?;
            let _ = fs::remove_dir(&folder);
        }
    }
    Ok(())
}
fn parse(folder: &Path, demo: &Demo, stop: &AtomicBool) -> Result<()> {
    let exe = folder.join("csda.exe");
    let bytes = decompress_to_vec_with_limit(ENGINE, 20 << 20)
        .map_err(|_| anyhow::anyhow!("内嵌解析器解压失败"))?;
    ensure!(hex::encode(Sha256::digest(&bytes)) == SHA, "解析器校验失败");
    let mut file = fs::File::create_new(&exe)?;
    file.write_all(&bytes)?;
    file.sync_all()?;
    drop(file);
    drop(bytes);
    ensure!(library::key_of(&exe)? == SHA, "解析器文件已被替换");
    process::run(&exe, folder, demo, stop)
}
pub fn open(
    root: &Path,
    demo: &Demo,
    stop: &AtomicBool,
    progress: impl Fn(&str),
) -> Result<Opened> {
    let cancelled = || stop.load(Ordering::Relaxed);
    let cache = root.join("cache");
    let jobs = root.join("jobs");
    for p in [&cache, &jobs] {
        fs::create_dir_all(p)?;
        library::regular(p, true)?;
    }
    ensure!(
        demo.identity == library::identity(&demo.path)?,
        "文件已变更，请刷新录像库"
    );
    progress("正在识别 Demo");
    let key = library::hash_file(&demo.path, cancelled)?;
    let path = cache.join(format!("{key}.sqlite"));
    let source = demo.source.unwrap_or("");
    if path.exists() {
        library::regular(&path, false)?;
        if let Ok(timeline) = hit(&path, &key, source) {
            ensure!(!cancelled(), "已取消解析");
            ensure!(
                demo.identity == library::identity(&demo.path)?,
                "Demo 已变更"
            );
            return Ok(Opened {
                timeline,
                key,
                path,
                cached: true,
            });
        }
    }
    let task = tempfile::Builder::new()
        .prefix("parse-")
        .tempdir_in(&jobs)?;
    fs::write(task.path().join("owner"), OWNER)?;
    progress("正在解析 Demo");
    parse(task.path(), demo, stop)?;
    let name = demo
        .path
        .file_stem()
        .and_then(|s| s.to_str())
        .context("Demo 文件名无效")?;
    let csv = Csv {
        dir: task.path(),
        name,
    };
    progress("正在整理回放数据");
    let mut temp = tempfile::Builder::new()
        .suffix(".sqlite")
        .tempfile_in(task.path())?;
    let mut db = Connection::open(temp.path())?;
    db.execute_batch("PRAGMA journal_mode=DELETE; CREATE TABLE timeline(demo TEXT, schema_id TEXT, source TEXT,payload BLOB NOT NULL,checksum BLOB NOT NULL);
        CREATE TABLE round(n INTEGER PRIMARY KEY,payload BLOB NOT NULL,checksum BLOB NOT NULL);")?;
    let tx = db.transaction()?;
    let timeline = csv_import::import(csv, cancelled, |n, rows| {
        let buf = encode(rows)?;
        tx.execute(
            "INSERT INTO round VALUES (?1,?2,?3)",
            params![n, buf, checksum(n, &buf)],
        )?;
        Ok(())
    })?;
    let buf = encode(&timeline)?;
    tx.execute(
        "INSERT INTO timeline VALUES (?1,?2,?3,?4,?5)",
        params![key, VERSION, source, buf, checksum(0, &buf)],
    )?;
    tx.commit()?;
    drop(db);
    progress("正在载入回放");
    ensure!(
        !cancelled()
            && library::hash_file(&demo.path, cancelled)? == key
            && library::identity(&demo.path)? == demo.identity,
        "解析期间 Demo 已变更"
    );
    temp.flush()?;
    temp.as_file().sync_all()?;
    ensure!(
        hit(temp.path(), &key, source)? == timeline,
        "缓存写入校验失败"
    );
    temp.persist(&path)?;
    task.close()?;
    Ok(Opened {
        timeline,
        key,
        path,
        cached: false,
    })
}
