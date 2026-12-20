//! Exercise the shipping window and its normal asynchronous scan, parser,
//! round loader and renderer. All writes go to a new diagnostics directory.
use super::*;
use anyhow::{bail, ensure};
use serde_json::{Value, json};

enum Phase {
    Library,
    Opening,
    Visiting,
    Return,
    Reopen,
}

pub async fn check(
    window: AnyWindowHandle,
    take: Entity<Take>,
    cx: &mut AsyncApp,
    source: PathBuf,
) -> Result<Value> {
    let file = library::inspect(source.canonicalize()?)?;
    let folder = file.path.parent().context("缺少测试目录")?.to_owned();
    window.update(cx, |_, w, cx| {
        take.update(cx, |s, cx| -> Result<()> {
            ensure!(
                s.offline && s.settings.folders.is_empty() && !s.active(),
                "诊断环境必须独立"
            );
            let mut settings = s.settings.clone();
            settings.folders.push(Folder {
                path: folder,
                include_sub_folders: false,
            });
            ensure!(s.save_settings(settings), "测试设置无法写入");
            s.refresh();
            Take::drive(w, cx);
            Ok(())
        })
    })??;
    let mut phase = Phase::Library;
    let mut remaining = VecDeque::new();
    let mut visited = 0;
    let mut clock = 0;
    let started = Instant::now();
    loop {
        ensure!(started.elapsed() < Duration::from_secs(300), "启动检查超时");
        cx.background_executor()
            .timer(Duration::from_millis(45))
            .await;
        let done = window.update(cx, |_, w, cx| -> Result<_> {
            w.draw(cx).clear(cx);
            take.update(cx, |s, cx| -> Result<_> {
                ensure!(s.offline && !s.active(), "检测到意外录制");
                if let Some(n) = s.notice.as_ref().filter(|v| v.failed) {
                    bail!("{}", n.label)
                }
                let open = |s: &mut Take, w: &mut Window, cx: &mut Context<Take>| -> Result<()> {
                    let i = s
                        .catalog
                        .demos
                        .iter()
                        .position(|d| d.identity == file.identity)
                        .context("扫描未找到指定的录像")?;
                    s.trigger(Act::Open(i), Box2::default(), w, cx);
                    ensure!(s.opening.is_some(), "未开始解析");
                    Ok(())
                };
                if matches!(phase, Phase::Library | Phase::Return) {
                    if s.catalog.scanning || s.stage.is_some() {
                        return Ok(None);
                    }
                    open(s, w, cx)?;
                    phase = if matches!(phase, Phase::Library) {
                        Phase::Opening
                    } else {
                        Phase::Reopen
                    };
                    return Ok(None);
                }
                let Some(r) = &mut s.replay else {
                    return Ok(None);
                };
                if let Some((_, error)) = &r.failed {
                    bail!("{error}")
                }
                if r.rows().is_none() {
                    return Ok(None);
                }
                ensure!(!r.playing && r.rounds.len() <= 3, "意外播放或缓存范围错误");
                if matches!(phase, Phase::Reopen) {
                    ensure!(
                        r.data.cached && r.tick == clock,
                        "重开时未命中缓存或首帧不正确"
                    );
                    return Ok(Some(
                        json!({"version":env!("CARGO_PKG_VERSION"),"scanned":true,
                          "rounds":r.tl().rounds.len(),"seeks":visited,"initialTick":clock,
                          "cacheReopened":true,"recording":false}),
                    ));
                }
                if matches!(phase, Phase::Opening) {
                    ensure!(
                        !r.data.cached && r.tick == r.tl().first_tick(),
                        "首次载入时刻错误"
                    );
                    clock = r.tick;
                    // Jump across the half, then walk the entire match backwards.
                    for round in r.tl().rounds.iter().rev() {
                        let t = r
                            .tl()
                            .events
                            .iter()
                            .find(|e| e.round == round.n)
                            .map_or(round.start, |e| e.tick);
                        remaining.push_back(t);
                    }
                    phase = Phase::Visiting;
                } else {
                    ensure!(
                        remaining.pop_front() == Some(r.tick),
                        "回合切换改变了目标 Tick"
                    );
                    visited += 1;
                }
                if let Some(&tick) = remaining.front() {
                    r.seek(tick);
                    s.request_rounds();
                    cx.notify()
                } else {
                    s.trigger(Act::Home, Box2::default(), w, cx);
                    ensure!(s.replay.is_none(), "无法返回录像库");
                    phase = Phase::Return;
                }
                Ok(None)
            })
        })??;
        if let Some(report) = done {
            return Ok(report);
        }
    }
}
