//! Internal GPUI event-path checks on a hidden, isolated application window.
//! No OS input or desktop capture. This module is not in production builds.
use super::super::snapshot::draw;
use super::*;
use anyhow::ensure;
use std::io::Write;

struct Flow<'a> {
    h: AnyWindowHandle,
    entity: Entity<Take>,
    cx: &'a mut AsyncApp,
    dir: &'a Path,
}
impl Flow<'_> {
    fn note(&self, label: &str) -> Result<()> {
        let mut f = std::fs::OpenOptions::new()
            .append(true)
            .create(true)
            .open(self.dir.join("flow.txt"))?;
        writeln!(f, "{label}")?;
        Ok(())
    }
    fn update<R>(
        &mut self,
        f: impl FnOnce(&mut Take, &mut Window, &mut Context<Take>) -> R,
    ) -> Result<R> {
        self.h.update(self.cx, |_, w, cx| {
            self.entity.update(cx, |s, cx| f(s, w, cx))
        })
    }
    fn read<R>(&mut self, f: impl FnOnce(&Session) -> R) -> Result<R> {
        self.update(|s, _, _| s.replay.as_ref().map(f))?
            .context("missing session")
    }
    async fn checkpoint(&mut self, name: &str) -> Result<()> {
        draw(self.h, self.cx, self.dir, name).await?;
        self.note(name)
    }
    fn paint(&mut self) -> Result<()> {
        self.update(|s, w, cx| s.poll(w, cx))?;
        self.h.update(self.cx, |_, w, cx| w.draw(cx).clear(cx))?;
        Ok(())
    }
    fn input(&mut self, event: PlatformInput) -> Result<()> {
        self.h.update(self.cx, |_, w, cx| {
            w.dispatch_event(event, cx);
        })?;
        Ok(())
    }
    fn click(&mut self, act: Act) -> Result<()> {
        self.paint()?;
        let (target, top) = self.update(|s, _, _| {
            let h = s.hits.iter().find(|h| h.act == act).map(|h| h.r);
            (
                h,
                h.and_then(|v| s.locate((v.cx(), v.cy())))
                    .map(|h| h.act.clone()),
            )
        })?;
        let target = target.with_context(|| format!("missing {act:?}"))?;
        ensure!(top == Some(act.clone()), "{act:?} occluded by {top:?}");
        let pos = point(px(target.cx()), px(target.cy()));
        self.input(PlatformInput::MouseDown(MouseDownEvent {
            position: pos,
            button: MouseButton::Left,
            click_count: 1,
            ..Default::default()
        }))?;
        self.input(PlatformInput::MouseUp(MouseUpEvent {
            position: pos,
            button: MouseButton::Left,
            click_count: 1,
            ..Default::default()
        }))?;
        self.paint()
    }
    fn key(&mut self, name: &'static str, repeat: bool) -> Result<()> {
        self.input(PlatformInput::KeyDown(KeyDownEvent {
            keystroke: Keystroke::parse(name).unwrap(),
            is_held: repeat,
            prefer_character_input: false,
        }))?;
        self.paint()
    }
    fn replace(&mut self, i: usize, value: &str) -> Result<()> {
        self.update(|s, w, cx| {
            s.fields[i].update(cx, |field, cx| {
                field.select_all(w, cx);
                gpui_kit::EntityInputHandler::replace_text_in_range(field, None, value, w, cx)
            })
        })?;
        self.paint()
    }
    fn set_field(&mut self, i: usize, value: &str) -> Result<()> {
        self.click(Act::Field(i))?;
        let editing = self.update(|s, _, _| s.editing)?;
        ensure!(
            editing == Some(i),
            "field {i} did not take focus: {editing:?}"
        );
        self.replace(i, value)?;
        self.key("enter", false)?;
        Ok(())
    }
    async fn settled(&mut self) -> Result<()> {
        let start = Instant::now();
        loop {
            self.cx
                .background_executor()
                .timer(Duration::from_millis(45))
                .await;
            self.paint()?;
            if self
                .read(|r| r.rows().is_some() && r.pending.is_empty() && r.zoom.is_none())
                .unwrap_or_default()
            {
                return Ok(());
            }
            ensure!(
                start.elapsed().as_secs() < 20,
                "waiting for replay: {:?}",
                self.update(|s, _, _| s.notice.as_ref().map(|v| v.label.clone()))?
            )
        }
    }
}
pub(in crate::view) async fn verify(
    h: AnyWindowHandle,
    entity: Entity<Take>,
    cx: &mut AsyncApp,
    dir: &Path,
) -> Result<()> {
    let mut q = Flow { h, entity, cx, dir };
    q.update(|s, w, cx| {
        s.popup = None;
        s.dismiss();
        let r = s.replay.as_mut().unwrap();
        r.hide = false;
        r.seek(r.tl().first_tick());
        s.sync_fields(w, cx);
        w.focus(&s.root, cx);
        s.store.update_settings(&s.settings)
    })??;
    q.settled().await?;
    ensure!(
        q.read(|r| !r.playing && r.tick == r.tl().first_tick())?,
        "freeze"
    );
    q.update(|s, w, _| radar::check_layers(s.replay.as_mut().unwrap(), w))??;
    q.note("layered maps, stacked players, defuse symbol, missing-map fallback")?;
    let index = q
        .read(|r| r.tl().events.iter().position(|e| e.pin(&r.cut.player)))?
        .context("no visible events")?;
    let start_tick = q.read(|r| r.tl().events[index].tick)?;
    let marker = q
        .update(|s, _, _| {
            s.hits.iter().find_map(|h| match &h.act {
                Act::Marker(ids) if ids.first() == Some(&index) => Some(h.act.clone()),
                _ => None,
            })
        })?
        .context("no visible marker")?;
    q.click(marker)?;
    q.settled().await?;
    ensure!(q.read(|r| r.tick)? == start_tick, "marker tick");
    if q.update(|s, _, _| s.popup.is_some())? {
        q.key("escape", false)?
    }
    q.key("0", false)?;
    q.settled().await?;
    q.update(|s, _, _| s.tab = s.hits.iter().position(|h| matches!(h.act, Act::Round(0))))?;
    q.key("down", false)?;
    ensure!(
        q.update(|s, _, _| s
            .tab
            .and_then(|i| s.hits.get(i))
            .is_some_and(|h| h.act == Act::Round(1)))?,
        "round keyboard focus"
    );
    q.key("home", false)?;
    ensure!(
        q.update(|s, _, _| s
            .tab
            .and_then(|i| s.hits.get(i))
            .is_some_and(|h| h.act == Act::Round(0)))?,
        "round home key"
    );
    q.update(|s, _, _| {
        s.tab = None;
        let r = s.replay.as_mut().unwrap();
        r.seek(r.tl().first_tick())
    })?;
    q.settled().await?;
    q.note("marker tick and keyboard focus")?;
    q.click(Act::Play)?;
    ensure!(q.read(|r| r.playing)?, "play button");
    q.key("space", true)?;
    ensure!(q.read(|r| r.playing)?, "repeat");
    q.key("space", false)?;
    ensure!(!q.read(|r| r.playing)?, "pause");
    q.key("h", false)?;
    ensure!(q.read(|r| r.hide)?, "hold H");
    q.input(PlatformInput::KeyUp(KeyUpEvent {
        keystroke: Keystroke::parse("h").unwrap(),
    }))?;
    ensure!(!q.read(|r| r.hide)?, "release H");
    let at = q.read(|r| r.tick)?;
    q.key("shift-right", false)?;
    ensure!(q.read(|r| r.tick)? == at + 1, "step");
    q.key("left", false)?;
    ensure!(
        q.read(|r| r.tick)? == at + 1 - q.read(|r| (r.tl().rate * 5.).round() as i32)?,
        "seek"
    );
    for i in 0..6 {
        q.click(Act::Speed)?;
        q.click(Act::Rate(i))?;
        ensure!(q.read(|r| r.speed)? == i, "speed");
    }
    q.note("clock, repeat, H, frame, seek and speeds")?;
    q.set_field(1, "00:15.375")?;
    q.set_field(2, "00:19.250")?;
    let rate = q.read(|r| r.tl().rate)?;
    let (a, z) = (
        (15.375 * rate).round() as i32,
        (19.250 * rate).round() as i32,
    );
    ensure!(
        q.read(|r| (r.cut.start, r.cut.end, r.tick))? == (a, z, z),
        "clock range: {:?}",
        q.read(|r| (r.cut.start, r.cut.end, r.tick))?
    );
    q.click(Act::Field(1))?;
    q.key("tab", false)?;
    ensure!(
        q.read(|r| (r.cut.start, r.cut.end, r.tick))? == (a, z, z),
        "Tab must leave an unchanged time alone"
    );
    q.click(Act::Field(1))?;
    q.replace(1, "00:12.000")?;
    q.key("escape", false)?;
    ensure!(
        q.read(|r| (r.cut.start, r.cut.end, r.tick))? == (a, z, z),
        "escape must revert the input without seeking"
    );
    q.click(Act::Field(1))?;
    q.key("tab", false)?;
    ensure!(q.read(|r| r.tick)? == z, "tab must not seek");
    q.click(Act::Scope)?;
    q.click(Act::Unit(1))?;
    q.set_field(1, "-2")?;
    q.set_field(2, "1.1")?;
    ensure!(
        q.read(|r| (r.cut.start, r.cut.end))? == (a, z),
        "invalid edit"
    );
    q.set_field(1, &(a + 2).to_string())?;
    q.set_field(2, &(z + 3).to_string())?;
    ensure!(
        q.read(|r| (r.cut.start, r.cut.end))? == (a + 2, z + 3),
        "ticks"
    );
    q.click(Act::Preview)?;
    for _ in 0..60 {
        q.cx.background_executor()
            .timer(Duration::from_millis(35))
            .await;
        q.paint()?;
        if !q.read(|r| r.playing)? {
            break;
        }
    }
    ensure!(q.read(|r| !r.playing && r.tick == z + 3)?, "preview end");
    q.checkpoint("selected").await?;
    q.click(Act::Save)?;
    ensure!(q.read(|r| r.project.clips.len() == 1)?, "save");
    q.click(Act::Queue)?;
    q.checkpoint("queued").await?;
    q.click(Act::Edit(0))?;
    let old = q.read(|r| {
        (
            r.tick,
            r.cut.player.clone(),
            r.cut.edit.clone(),
            r.project.clone(),
        )
    })?;
    let pos = q.read(|r| point(px(r.ruler.cx()), px(r.ruler.cy())))?;
    q.input(PlatformInput::MouseDown(MouseDownEvent {
        position: pos,
        button: MouseButton::Right,
        click_count: 1,
        ..Default::default()
    }))?;
    ensure!(
        q.read(|r| r.cut.start == 0
            && r.cut.end == 0
            && (
                r.tick,
                r.cut.player.clone(),
                r.cut.edit.clone(),
                r.project.clone()
            ) == old)?,
        "right click"
    );
    q.click(Act::AbortEdit)?;
    q.note("queue, edit, cancel and right click")?;
    q.click(Act::Events)?;
    q.checkpoint("event-form").await?;
    q.click(Act::PickSide)?;
    q.click(Act::Filter(true))?;
    q.click(Act::ChooseEvent(true))?;
    q.click(Act::ClearEvent(true))?;
    ensure!(q.read(|r| r.chosen == [None, None])?, "clear event");
    q.click(Act::ChooseEvent(false))?;
    q.key("escape", false)?;
    ensure!(
        q.update(|s, _, _| s.popup.as_ref().is_some_and(|p| p.menu == Menu::EventForm))?,
        "nested escape"
    );
    let first = q
        .read(|r| r.options().first().copied())?
        .context("no events")?;
    q.click(Act::ChooseEvent(true))?;
    q.click(Act::ApplyEvent(true, first))?;
    ensure!(
        q.read(|r| r.chosen == [Some(first), Some(first)])?,
        "same-tick pick"
    );
    q.click(Act::Field(3))?;
    q.replace(3, "-1")?;
    q.click(Act::Field(4))?;
    q.replace(4, "2.25")?;
    ensure!(
        q.read(|r| r.event_range())?.is_none(),
        "negative lead accepted"
    );
    q.click(Act::Field(3))?;
    q.replace(3, "1.5")?;
    let (candidate, chosen, padding) =
        q.read(|r| (r.event_range(), r.chosen, r.padding.clone()))?;
    let times = candidate.with_context(|| format!("event range: {chosen:?}/{padding:?}"))?;
    q.click(Act::UseRange)?;
    ensure!(
        q.read(|r| (r.cut.start, r.cut.end))? == times,
        "event apply"
    );
    q.note("event range")?;
    let home = q.read(|r| r.home_side())?;
    let away = q
        .read(|r| {
            r.tl()
                .players
                .iter()
                .position(|p| opposing(home, r.round().side(&p.id)))
        })?
        .context("no opponent")?;
    q.click(Act::Roster(away))?;
    ensure!(
        q.read(|r| r.home_side() == home && r.cut.player == r.tl().players[away].id)?,
        "POV swap"
    );
    q.click(Act::Names)?;
    q.click(Act::BigMap)?;
    q.checkpoint("map").await?;
    q.key("escape", false)?;
    ensure!(q.read(|r| !r.big)?, "map size");
    q.click(Act::Round(1))?;
    q.settled().await?;
    ensure!(
        q.read(|r| r.idx() == 1 && r.view.scale(r.tl()) > 1.)?,
        "zoom in"
    );
    q.checkpoint("round").await?;
    q.click(Act::Round(1))?;
    q.settled().await?;
    ensure!(q.read(|r| r.view == Span::full(r.tl()))?, "zoom out");
    let ruler = q.read(|r| r.ruler)?;
    q.update(|s, w, cx| {
        s.mouse = (ruler.x + 0.68 * ruler.w, ruler.cy());
        s.hover = None;
        s.roll(0., 10., false, w, cx);
        s.roll(0., -10., false, w, cx);
    })?;
    ensure!(
        q.read(|r| (r.view.scale(r.tl()) - 1.).abs() < 1e-7)?,
        "wheel anchor"
    );
    q.update(|s, w, cx| {
        let m = MouseDownEvent {
            button: MouseButton::Left,
            click_count: 1,
            ..Default::default()
        };
        s.begin_gesture(&m, &Act::Ruler, w, cx);
        s.mouse.0 -= 2.8;
        s.drag(w, cx);
    })?;
    ensure!(
        q.read(|r| (r.cut.start, r.cut.end))? == times,
        "drag threshold"
    );
    q.update(|s, w, cx| {
        s.mouse.0 = ruler.x + 0.34 * ruler.w;
        s.drag(w, cx);
        s.finish_gesture(&MouseUpEvent::default(), w, cx);
    })?;
    ensure!(
        q.read(|r| r.valid() && r.cut.start < r.cut.end && (r.cut.start, r.cut.end) != times)?,
        "reverse drag"
    );
    let pending = q.read(|r| {
        (
            r.cut.start,
            r.cut.end,
            r.cut.player.clone(),
            r.project.clone(),
        )
    })?;
    q.note("view, zoom, anchor, drag and map")?;
    q.click(Act::Home)?;
    ensure!(
        q.update(|s, _, _| s.replay.is_none() && s.draft.is_some())?,
        "home"
    );
    q.key("ctrl-f", false)?;
    ensure!(q.update(|s, _, _| s.editing == Some(0))?, "search focus");
    q.update(|s, w, cx| {
        s.fields[0].update(cx, |field, cx| {
            gpui_kit::EntityInputHandler::replace_and_mark_text_in_range(
                field,
                None,
                "地图",
                Some(0..2),
                w,
                cx,
            )
        })
    })?;
    q.paint()?;
    q.update(|s, w, cx| -> Result<()> {
        ensure!(s.fields[0].read(cx).is_composing(), "composition setup");
        for name in ["escape", "tab", "ctrl-f", "left", "enter"] {
            s.key(
                &KeyDownEvent {
                    keystroke: Keystroke::parse(name).unwrap(),
                    is_held: false,
                    prefer_character_input: false,
                },
                w,
                cx,
            );
        }
        ensure!(
            s.editing == Some(0) && s.fields[0].read(cx).is_composing(),
            "composition lost focus"
        );
        s.fields[0].update(cx, |field, cx| {
            gpui_kit::EntityInputHandler::replace_text_in_range(field, None, "地图", w, cx)
        });
        Ok(())
    })??;
    q.paint()?;
    ensure!(
        q.update(|s, _, _| s.catalog.query == "地图")?,
        "Chinese text input"
    );
    q.note("IME composition and Chinese input")?;
    let search = q.update(|s, _, _| {
        let demo = &s.catalog.demos[0];
        format!(
            "{} {}",
            library::title(&demo.map),
            demo.stamp.split_whitespace().next().unwrap_or_default()
        )
    })?;
    q.replace(0, &search)?;
    ensure!(
        q.update(|s, _, _| s.hits.iter().any(|h| h.act == Act::Open(0)))?,
        "map and date search"
    );
    q.checkpoint("search").await?;
    q.key("escape", false)?;
    q.replace(0, "")?;
    q.click(Act::Open(0))?;
    q.settled().await?;
    ensure!(
        q.read(|r| (
            r.cut.start,
            r.cut.end,
            r.cut.player.clone(),
            r.project.clone()
        ) == pending
            && r.data.cached)?,
        "draft or cached project"
    );
    q.click(Act::Save)?;
    q.click(Act::Queue)?;
    q.update(|s, _, _| -> Result<()> {
        let r = s.replay.as_mut().unwrap();
        let c = &r.project.clips;
        ensure!(
            c.len() == 2 && c[0].player != c[1].player,
            "independent players"
        );
        ensure!(s.store.load(&r.data.key, "")? == r.project, "persistence");
        // Synthetic status only. No controller or recorder can run in this window.
        r.capture = Some(recording::Capture {
            pause: Arc::new(AtomicBool::new(false)),
            progress: 0.42,
            checking: false,
        });
        r.project.clips[0].status = Status::Recording;
        Ok(())
    })??;
    q.checkpoint("progress").await?;
    q.click(Act::Pause)?;
    ensure!(
        q.read(|r| r.capture.as_ref().unwrap().pause.load(Ordering::Acquire))?,
        "pause"
    );
    q.update(|s, _, _| {
        let r = s.replay.as_mut().unwrap();
        r.capture = None;
        r.project.clips[0].status = Status::Done;
        r.project.clips[1].status = Status::Interrupted;
        r.project.clips[1].needs_inspection = true;
        r.project.clips[1].error = Some("编码器仍在运行，请稍后重新检查素材。".into());
    })?;
    q.checkpoint("recovery").await?;
    q.click(Act::Details(1))?;
    ensure!(q.read(|r| r.detail.is_some())?, "recovery details");
    q.click(Act::Output)?;
    q.checkpoint("output").await?;
    q.note("home, cache, persistence, independent POV, pause, recovery: ok")
}
