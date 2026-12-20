use anyhow::{Result, ensure};
use serde_json::{Value, json};
use std::{fs, path::PathBuf, sync::atomic::AtomicBool};
use take::{analyzer, library, model::Kind};

/// Explicit, non-recording diagnostics. Reports are only created in a new
/// directory. They contain counts and checksums, never names or credentials.
pub fn run_if_requested() -> bool {
    let mut args = std::env::args_os().skip(1);
    let Some(command) = args.next() else {
        return false;
    };
    let (operation, source, dest) = match command.to_str() {
        Some("--verify-demo") => (0, args.next(), args.next()),
        Some("--migrate-data") => (1, None, args.next()),
        Some("--audit-data") => {
            let out = args.next();
            (2, args.next(), out)
        }
        Some("--verify-profile") => (3, None, args.next()),
        Some("--licenses") => (5, None, args.next()),
        #[cfg(feature = "ui-check")]
        Some("--verify-pair") => (4, args.next(), args.next()),
        _ => return false,
    };
    if operation == 0 && source.is_none() || args.next().is_some() {
        std::process::exit(2)
    }
    let Some(dir) = dest.map(PathBuf::from) else {
        std::process::exit(2)
    };
    if fs::create_dir(&dir).is_err() {
        std::process::exit(2)
    }
    let result = match operation {
        0 => verify(source.unwrap().into(), dir.clone()),
        3 => profile(),
        5 => notices(&dir),
        #[cfg(feature = "ui-check")]
        4 => verify_pair(source.map(PathBuf::from), dir.clone()),
        _ => audit(operation == 1, source.map(PathBuf::from)),
    };
    let ok = result.is_ok();
    let value = result.unwrap_or_else(|e| json!({"error":format!("{e:#}")}));
    if fs::write(
        dir.join("report.json"),
        serde_json::to_vec_pretty(&value).unwrap(),
    )
    .is_err()
        || !ok
    {
        std::process::exit(1)
    }
    true
}

fn audit(import: bool, sample: Option<PathBuf>) -> Result<Value> {
    use sha2::{Digest, Sha256};
    use std::path::Path;
    use take::projects::{self, Settings, Status, Store};
    let home = crate::env_path("LOCALAPPDATA")?.join("TAKE");
    let records = |path: &Path| {
        projects::project_files(path)?
            .iter()
            .map(|file| projects::load_project(file))
            .collect::<Result<Vec<_>>>()
    };
    let original = if import {
        let old = crate::env_path("USERPROFILE")?.join(".csdm-pov");
        library::regular(&old, true)?;
        let settings = projects::read::<Settings>(&old.join("settings.json"))?;
        let projects = records(&old.join("pov"))?;
        let store = Store::open(&home, &old)?;
        ensure!(
            settings == store.load_settings()?
                && projects == records(&store.root.join("projects"))?,
            "现有设置或项目与源数据存在差异，已停止切换"
        );
        ensure!(
            settings == projects::read::<Settings>(&old.join("settings.json"))?
                && projects == records(&old.join("pov"))?,
            "迁移期间源数据有更新"
        );
        Some((settings, projects))
    } else {
        None
    };
    // The import handle has been dropped. Reopen the destination without
    // the legacy path and compare the complete typed records including extras.
    let store = Store::existing(&home)?;
    let settings = store.load_settings()?;
    let projects = records(&store.root.join("projects"))?;
    if let Some((s, p)) = original {
        ensure!(s == settings && p == projects, "独立读回验证失败")
    }
    let digest = hex::encode(Sha256::digest(serde_json::to_vec(&(&settings, &projects))?));
    let clips: Vec<_> = projects.iter().flat_map(|p| p.clips.iter()).collect();
    let count = |s| clips.iter().filter(|c| c.status == s).count();
    let mut report = json!({"version":env!("CARGO_PKG_VERSION"),"folders":settings.folders.len(),"projects":projects.len(),
        "clips":clips.len(),"pending":count(Status::Pending),"recording":count(Status::Recording),"checking":count(Status::Checking),
        "done":count(Status::Done),"interrupted":count(Status::Interrupted),"review":clips.iter().filter(|c|c.unsettled()).count(),
        "sha256":digest,"comparedWithLegacy":import});
    if let Some(source) = sample {
        let demo = library::inspect(source.canonicalize()?)?;
        let key = library::key_of(&demo.path)?;
        let record = projects
            .iter()
            .find(|p| p.key == key)
            .ok_or_else(|| anyhow::anyhow!("没有匹配的迁移项目"))?;
        let cancel = AtomicBool::new(false);
        let first = analyzer::open(&store.root, &demo, &cancel, |_| {})?;
        let next = analyzer::open(&store.root, &demo, &cancel, |_| {})?;
        ensure!(
            first.key == key && next.key == key && next.cached && first.timeline == next.timeline,
            "项目缓存读回失败"
        );
        let tl = &next.timeline;
        ensure!(
            tl.player(&record.player).is_some()
                && record
                    .clips
                    .iter()
                    .all(|c| tl.valid_cut(c.start, c.end, &c.player)),
            "保存的视角或选段与录像不匹配"
        );
        for round in &tl.rounds {
            analyzer::round(&next.path, round.n)?;
        }
        ensure!(
            store.load(&key, "")? == *record && store.load_settings()? == settings,
            "读回改变了项目数据"
        );
        report["replay"] = json!({"cachedAtStart":first.cached,"rounds":tl.rounds.len(),"players":tl.players.len(),"events":tl.events.len(),"reopened":true});
    }
    Ok(report)
}
fn notices(dir: &std::path::Path) -> Result<Value> {
    let compressed = include_bytes!(concat!(env!("OUT_DIR"), "/notices.deflate"));
    let text = miniz_oxide::inflate::decompress_to_vec_with_limit(compressed, 64 * 1024 * 1024)
        .map_err(|_| anyhow::anyhow!("许可文件损坏"))?;
    fs::write(dir.join("NOTICES.txt"), &text)?;
    Ok(json!({"bytes":text.len(),"version":env!("CARGO_PKG_VERSION")}))
}

fn profile() -> Result<Value> {
    let home = crate::env_path("LOCALAPPDATA")?.join("TAKE/library/settings.json");
    let settings = if home.try_exists()? {
        take::projects::read(&home)?
    } else {
        take::projects::Settings::default()
    };
    let (commands, digest) = take::capture::check_profile(&settings)?;
    Ok(json!({"commands":commands,"sha256":digest,"started":false}))
}
#[cfg(feature = "ui-check")]
fn verify_pair(source: Option<PathBuf>, dir: PathBuf) -> Result<Value> {
    use take::{capture::HLAE, material, projects::Clip};
    let src = source.ok_or_else(|| anyhow::anyhow!("Missing test pair"))?;
    let root = dir.canonicalize()?.join("isolated-media");
    let before = material::snapshot(&root)?;
    let folder = root.join("take0000");
    fs::create_dir(&folder)?;
    let mut c = Clip {
        duration: Some(1.),
        attempt: Some("test-only".into()),
        ..Default::default()
    };
    material::bind(&root, &mut c, folder.to_str().unwrap(), &before)?;
    for file in ["screen.mp4", "audio.wav"] {
        let input = src.join(file);
        ensure!(
            library::regular(&input, false)?.len() <= 2_000_000,
            "Expected a tiny synthetic fixture"
        );
        fs::write(folder.join(file), fs::read(&input)?)?;
    }
    ensure!(
        material::remember(&root, &mut c)? && c.files.len() == 2,
        "Missing fixture"
    );
    let probe = std::path::Path::new(HLAE).join(r"ffmpeg\bin\ffprobe.exe");
    let verify = || material::verify(&root, &c, &probe, || Ok(true));
    verify()?;
    // Truncate just the simulated WAV. The playable video must survive.
    fs::write(folder.join("audio.wav"), [])?;
    ensure!(
        verify().is_err()
            && folder.join("screen.mp4").exists()
            && !folder.join("audio.wav").try_exists()?,
        "Partial file handling failed"
    );
    Ok(
        json!({"format":"HEVC","fps":600,"duration":1,"audio":"WAV","synthetic":true,"onlyTruncatedRemoved":true}),
    )
}
fn verify(source: PathBuf, dir: PathBuf) -> Result<Value> {
    let demo = library::inspect(source.canonicalize()?)?;
    let stop = AtomicBool::new(false);
    let first = analyzer::open(&dir, &demo, &stop, |_| {})?;
    let next = analyzer::open(&dir, &demo, &stop, |_| {})?;
    ensure!(
        !first.cached && next.cached && first.timeline == next.timeline,
        "缓存命中验收失败"
    );
    let t = &next.timeline;
    let mut tracks = 0;
    let mut samples = 0;
    let mut hits = 0;
    let mut util = 0;
    let mut fire = 0;
    let mut state = vec![];
    let first_kill = t.events.iter().find(|e| e.kind == Kind::Kill);
    for r in &t.rounds {
        let a = analyzer::round(&next.path, r.n)?;
        tracks += a.tracks.len();
        samples += a.tracks.iter().map(|tr| tr.points.len()).sum::<usize>();
        hits += a.shots.iter().filter(|q| !q.victims.is_empty()).count();
        util += a.blasts.len();
        fire += a.fires.len();
        if let Some(e) = first_kill.filter(|k| k.round == r.n) {
            if let Some(tr) = a.tracks.iter().find(|p| p.id == e.victim) {
                for tick in e.tick - 1..=e.tick + 1 {
                    let s = tr.state(tick);
                    let movement = tr.at(tick, t.rate);
                    state.push(json!({"tick":tick,"hp":s.map(|s|s.hp),"alive":s.map(|v|v.alive),
                         "deaths":a.score(&tr.id,tick).deaths,"killerScore":a.score(&e.player,tick).kills,
                         "pos":movement.map(|m|m.pos),"lost":a.trail(&tr.id,tick,t.rate)}));
                }
            }
        }
    }
    #[cfg(feature = "ui-check")]
    {
        // This path belongs to the freshly created diagnostics directory.
        let n = t.rounds.last().unwrap().n;
        let db = rusqlite::Connection::open(&next.path)?;
        ensure!(
            db.execute(
                "UPDATE round SET payload=zeroblob(length(payload)) WHERE n=?1",
                [n]
            )? == 1,
            "测试回合写入失败"
        );
        drop(db);
        ensure!(analyzer::round(&next.path, n).is_err(), "损坏缓存未识别");
        let rebuilt = analyzer::open(&dir, &demo, &stop, |_| {})?;
        ensure!(!rebuilt.cached, "未重新生成损坏的缓存");
        ensure!(rebuilt.timeline == *t, "缓存重建前后的时间轴不一致");
        analyzer::round(&rebuilt.path, n)?;
        let cancelled = AtomicBool::new(true);
        ensure!(
            analyzer::open(&dir, &demo, &cancelled, |_| {}).is_err(),
            "取消请求被忽略"
        );
    }
    Ok(
        json!({"map":t.map,"duration":demo.seconds,"rate":t.rate,"ticks":t.ticks,"rounds":t.rounds.len(),
      "players":t.players.len(),"events":t.events.len(),"tracks":tracks,"samples":samples,"shotsHit":hits,
      "objectives":t.events.iter().filter(|e|e.kind!=Kind::Kill).count(),"utility":util,"fires":fire,
      "firstKill":state,"cacheMatch":true,"corruptionAndCancelTest":cfg!(feature="ui-check"),"jobClean":fs::read_dir(dir.join("jobs"))?.next().is_none()}),
    )
}
