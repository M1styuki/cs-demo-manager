use super::*;
#[cfg(feature = "ui-check")]
pub(super) mod checks;
mod controls;
mod deck;
mod effects;
mod feed;
mod menus;
mod radar;
mod recording;
mod roster;
mod ruler;
pub(super) mod startup;
const SPEEDS: [f64; 6] = [0.25, 0.5, 1., 2., 4., 8.];
#[derive(Clone)]
pub(super) struct Draft {
    pub key: String,
    revision: u64,
    start: Tick,
    end: Tick,
    player: String,
    edit: Option<String>,
}
#[derive(Clone, Copy)]
pub(super) enum Gesture {
    Select { origin: f32, at: Tick, active: bool },
    Handle(Tick),
    Seek,
    Pan { at: f32, bounds: Span },
}
struct Zoom {
    start: Instant,
    from: Span,
    to: Span,
    duration: f32,
}
pub(super) struct Session {
    capture: Option<recording::Capture>,
    pub demo: Demo,
    pub data: Opened,
    pub project: Project,
    cut: Draft,
    rounds: VecDeque<(u32, Arc<RoundData>)>,
    pub pending: Vec<u32>,
    failed: Option<(u32, String)>,
    pub tick: Tick,
    time: f64,
    last: Instant,
    playing: bool,
    until: Option<Tick>,
    speed: usize,
    pub hide: bool,
    names: bool,
    big: bool,
    all: bool,
    feed: take::feed::Motion,
    view: Span,
    zoom: Option<Zoom>,
    step: f64,
    ruler: Box2,
    output_info: bool,
    detail: Option<String>,
    ticks: bool,
    dirty: [bool; 5],
    pub(super) pick: bool,
    pick_round: Option<u32>,
    chosen: [Option<usize>; 2],
    padding: [String; 2],
}
impl Session {
    pub fn new(demo: Demo, data: Opened, p: Project, draft: Option<Draft>) -> Self {
        let tick = data.timeline.first_tick();
        let view = Span::full(&data.timeline);
        let cut = draft
            .filter(|d| d.key == p.key && d.revision == p.revision)
            .unwrap_or_else(|| Draft {
                key: p.key.clone(),
                revision: p.revision,
                start: 0,
                end: 0,
                player: p.player.clone(),
                edit: None,
            });
        let tick = if data.timeline.valid_cut(cut.start, cut.end, &cut.player) {
            cut.start
        } else {
            tick
        };
        Self {
            capture: None,
            demo,
            data,
            project: p,
            cut,
            tick,
            time: tick as f64,
            last: Instant::now(),
            playing: false,
            until: None,
            speed: 2,
            rounds: VecDeque::new(),
            pending: vec![],
            failed: None,
            hide: false,
            names: false,
            big: false,
            all: false,
            feed: Default::default(),
            view,
            zoom: None,
            step: 1.,
            ruler: Box2::default(),
            output_info: false,
            detail: None,
            ticks: false,
            dirty: [false; 5],
            pick: false,
            pick_round: None,
            chosen: [None, None],
            padding: Default::default(),
        }
    }
    fn tl(&self) -> &Timeline {
        &self.data.timeline
    }
    fn idx(&self) -> usize {
        self.tl().round_index(self.tick)
    }
    fn round(&self) -> &Round {
        &self.tl().rounds[self.idx()]
    }
    fn rows(&self) -> Option<&RoundData> {
        let n = self.round().n;
        self.rounds.iter().find(|e| e.0 == n).map(|e| e.1.as_ref())
    }
    pub fn received(&mut self, n: u32, rows: Result<RoundData>) {
        self.pending.retain(|&j| j != n);
        let i = self.idx();
        if !self
            .tl()
            .rounds
            .iter()
            .enumerate()
            .any(|(j, r)| r.n == n && j.abs_diff(i) <= 1)
        {
            return;
        }
        match rows {
            Ok(rd) => {
                if n == self.round().n {
                    self.last = Instant::now();
                    self.failed = None;
                }
                self.rounds.retain(|(k, _)| *k != n);
                self.rounds.push_back((n, Arc::new(rd)));
                if self.rounds.len() > 3 {
                    self.rounds.pop_front();
                }
            }
            Err(e) => {
                if n == self.round().n {
                    self.failed = Some((n, format!("{e:#}")));
                    self.pause()
                }
            }
        }
    }
    fn pause(&mut self) {
        self.playing = false;
        self.until = None
    }
    pub(super) fn seek(&mut self, tick: Tick) {
        self.pause();
        self.tick = tick.clamp(0, self.tl().ticks);
        self.time = self.tick as f64;
        if !self.view.contains(self.tick) {
            self.zoom = None;
            self.view = Span::frame(self.tl(), self.time, self.view.span())
        }
    }
    fn play(&mut self, end: Option<Tick>) {
        if self.tick >= self.tl().ticks {
            self.seek(0)
        }
        self.time = self.tick as f64;
        self.last = Instant::now();
        self.playing = true;
        self.until = end;
    }
    fn destination(&self) -> Span {
        self.zoom.as_ref().map_or(self.view, |z| z.to)
    }
    fn frame(&mut self, to: Span, seconds: f32) {
        if seconds == 0. {
            self.view = to;
            self.zoom = None
        } else {
            self.zoom = Some(Zoom {
                start: Instant::now(),
                from: self.view,
                to,
                duration: seconds,
            })
        }
    }
    fn fit(&mut self, to: Span) {
        self.step = ((to.scale(self.tl()) - 1.) / 6.).max(1.);
        self.frame(to, 0.205);
    }
    fn zoom_by(&mut self, steps: f64, fraction: Option<f64>, anchor: Option<Tick>) {
        let base = self.destination();
        let frac = fraction.unwrap_or_else(|| {
            if base.contains(self.tick) {
                (self.tick as f64 - base.lo) / base.span()
            } else {
                0.5
            }
        });
        let to = base.zoom(self.tl(), steps * self.step, frac, anchor);
        if to.scale(self.tl()) <= 1. {
            self.step = 1.
        }
        self.frame(to, if steps.abs() < 0.5 { 0. } else { 0.116 })
    }
    fn advance(&mut self) -> bool {
        let now = Instant::now();
        if self.playing {
            if self.rows().is_some() {
                let end = self.until.unwrap_or(self.tl().ticks).min(self.tl().ticks);
                self.time = (self.time
                    + now.duration_since(self.last).as_secs_f64().min(0.25)
                        * self.tl().rate
                        * SPEEDS[self.speed])
                    .min(end as f64);
                self.tick = self.time.round() as Tick;
                if self.tick >= end {
                    self.pause()
                }
                if self.zoom.is_none() && !self.view.contains(self.tick) {
                    self.view = Span::frame(self.tl(), self.time, self.view.span())
                }
            }
            self.last = now;
        }
        if let Some(z) = &self.zoom {
            let t = (z.start.elapsed().as_secs_f32() / z.duration).min(1.) as f64;
            if t >= 1. {
                self.view = z.to;
                self.zoom = None
            } else {
                let t = 1. - (1. - t).powi(3);
                let a = z.from.span();
                let b = z.to.span();
                let span = a * (b / a).powf(t);
                let mix = if (a - b).abs() < 0.001 {
                    t
                } else {
                    (span - a) / (b - a)
                };
                let lo = z.from.lo + (z.to.lo - z.from.lo) * mix;
                self.view = Span { lo, hi: lo + span }
            }
        }
        let round = self.round().n;
        let live = self.tl().live_range(round, self.tick);
        let moving = self.feed.update(now, round, self.tick, live, self.playing);
        self.playing || self.zoom.is_some() || moving
    }
    fn valid(&self) -> bool {
        self.tl()
            .valid_cut(self.cut.start, self.cut.end, &self.cut.player)
    }
    fn value(&self, i: usize) -> String {
        if i > 2 {
            return self.padding[i - 3].clone();
        }
        let v = if i == 1 { self.cut.start } else { self.cut.end };
        if self.ticks {
            v.to_string()
        } else {
            self.tl().tick_time(v)
        }
    }
    fn options(&self) -> Vec<usize> {
        self.tl()
            .events
            .iter()
            .enumerate()
            .filter(|(_, e)| {
                self.pick_round.is_none_or(|n| e.round == n)
                    && (self.all || e.selectable(&self.cut.player))
            })
            .map(|a| a.0)
            .collect()
    }
    fn event_range(&self) -> Option<(Tick, Tick)> {
        let a = self.tl().events.get(self.chosen[0]?)?;
        let b = self.tl().events.get(self.chosen[1]?)?;
        if !self.all && (!a.selectable(&self.cut.player) || !b.selectable(&self.cut.player)) {
            return None;
        }
        event_range(
            a.tick,
            b.tick,
            &self.padding[0],
            &self.padding[1],
            self.tl().rate,
            self.tl().ticks,
        )
    }
    fn go_round(&mut self, i: usize, toggle: bool) {
        let bounds = Span::round(self.tl(), i);
        if toggle && i == self.idx() && self.destination() == bounds {
            self.fit(Span::full(self.tl()));
            return;
        }
        let round = &self.tl().rounds[i];
        let t = if i == self.idx() && self.view.contains(self.tick) {
            self.tick
        } else if round.freeze > round.start && round.freeze < round.end {
            round.freeze
        } else {
            round.start
        };
        self.pause();
        self.tick = t;
        self.time = t as f64;
        self.fit(bounds)
    }
    fn reset(&mut self) {
        self.cut.start = 0;
        self.cut.end = 0;
        self.cut.edit = None;
        self.cut.player = self.project.player.clone();
    }
}
impl Take {
    pub(super) fn request_rounds(&mut self) {
        let Some(r) = &mut self.replay else { return };
        let i = r.idx();
        let nearby = r
            .tl()
            .rounds
            .iter()
            .enumerate()
            .filter(|(j, _)| i.abs_diff(*j) <= 1)
            .map(|(_, v)| v.n)
            .collect::<Vec<_>>();
        r.rounds.retain(|(n, _)| nearby.contains(n));
        let n = r.round().n;
        if r.failed.as_ref().is_some_and(|(j, _)| *j != n) {
            r.failed = None
        }
        for j in [i, i + 1, i.saturating_sub(1)] {
            let Some(round) = r.tl().rounds.get(j) else {
                continue;
            };
            let n = round.n;
            if r.pending.len() >= 3
                || r.pending.contains(&n)
                || r.rounds.iter().any(|a| a.0 == n)
                || r.failed.as_ref().is_some_and(|a| a.0 == n)
            {
                continue;
            }
            r.pending.push(n);
            let key = r.data.key.clone();
            let path = r.data.path.clone();
            let tx = self.tx.clone();
            std::thread::spawn(move || {
                let _ = tx.send(Msg::Round(key, n, analyzer::round(&path, n)));
            });
            if i == j {
                break;
            }
        }
    }
    pub(super) fn pause(&mut self) {
        if let Some(r) = &mut self.replay {
            r.pause()
        }
    }
    pub(super) fn sync_fields(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        for i in 1..=4 {
            if let Some(r) = self.replay.as_mut() {
                r.dirty[i] = false;
                let value = r.value(i);
                self.set(i, &value, w, cx)
            }
        }
    }
    pub(super) fn change_field(
        &mut self,
        i: usize,
        text: String,
        _: &mut Window,
        _: &mut Context<Self>,
    ) {
        if let Some(r) = self.replay.as_mut() {
            r.dirty[i] = text != r.value(i);
            if i >= 3 {
                r.padding[i - 3] = text
            }
        }
    }
    pub(super) fn apply_field(
        &mut self,
        i: usize,
        enter: bool,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(r) = &mut self.replay else { return };
        if enter {
            self.editing = None;
            w.focus(&self.root, cx)
        }
        if i > 2 {
            if enter && r.pick {
                self.replay_action(Act::UseRange, Box2::default(), w, cx)
            }
            return;
        }
        if !enter && !r.dirty[i] {
            return;
        }
        let s = self.fields[i].read(cx).value().to_string();
        let val = s.trim();
        let v = if r.ticks {
            if val.bytes().all(|b| b.is_ascii_digit()) {
                val.parse::<Tick>().ok()
            } else {
                None
            }
        } else {
            parse_time(val, r.tl().rate)
        };
        r.dirty[i] = false;
        if let Some(t) = v.filter(|t| *t >= 0 && *t <= r.tl().ticks) {
            if i == 1 {
                r.cut.start = t
            } else {
                r.cut.end = t
            }
            r.seek(t)
        } else {
            self.warn("请输入录像范围内的时间或整数 Tick")
        }
        self.revert_field(i, w, cx)
    }
    pub(super) fn revert_field(&mut self, i: usize, w: &mut Window, cx: &mut Context<Self>) {
        if let Some(r) = &mut self.replay {
            r.dirty[i] = false;
            let value = r.value(i);
            self.set(i, &value, w, cx)
        }
    }
    pub(super) fn shortcut(
        &mut self,
        k: &str,
        shift: bool,
        repeat: bool,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(r) = &mut self.replay else { return };
        let jump = if shift {
            1
        } else {
            (r.tl().rate * 5.).round() as Tick
        };
        let a = match k {
            "space" if !repeat => Act::Play,
            "h" if !repeat => {
                r.hide = true;
                Act::None
            }
            "left" => {
                r.seek(r.tick - jump);
                Act::None
            }
            "right" => {
                r.seek(r.tick.saturating_add(jump));
                Act::None
            }
            "i" => Act::Mark(true),
            "o" => Act::Mark(false),
            "=" | "+" => Act::Zoom(1),
            "-" => Act::Zoom(-1),
            "0" => Act::Full,
            _ => return,
        };
        self.replay_action(a, Box2::default(), w, cx);
        cx.notify()
    }
    pub(super) fn escape(&mut self, _: &mut Window, _: &mut Context<Self>) {
        if let Some(r) = &mut self.replay {
            if r.pick {
                r.pick = false
            } else {
                r.big = false
            }
        }
    }
    pub(super) fn roll(
        &mut self,
        dx: f32,
        dy: f32,
        shift: bool,
        _: &mut Window,
        _: &mut Context<Self>,
    ) {
        if let Some(r) = &mut self.replay
            && r.ruler.hit(self.mouse)
        {
            if dx.abs() > dy.abs() || shift {
                let d = if dx.abs() > dy.abs() { dx } else { dy };
                r.frame(
                    r.view.pan(r.tl(), -(d / r.ruler.w) as f64 * r.view.span()),
                    0.,
                );
            } else {
                let frac = ((self.mouse.0 - r.ruler.x) / r.ruler.w) as f64;
                let anchor = match &self.hover {
                    Some(Act::Marker(ids)) => ids.first().map(|&i| r.tl().events[i].tick),
                    _ => None,
                };
                r.zoom_by(dy as f64 / 78., Some(frac), anchor)
            }
        }
    }
    pub(super) fn begin_gesture(
        &mut self,
        e: &MouseDownEvent,
        a: &Act,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> bool {
        let Some(r) = &mut self.replay else {
            return false;
        };
        if !r.ruler.hit(self.mouse) {
            return false;
        }
        let x = self.mouse.0;
        let t = r.view.tick(x - r.ruler.x, r.ruler.w);
        self.gesture = if e.button == MouseButton::Middle {
            Some(Gesture::Pan {
                at: x,
                bounds: r.view,
            })
        } else {
            match a {
                Act::Ruler => Some(Gesture::Select {
                    origin: x,
                    at: t,
                    active: false,
                }),
                Act::Head => Some(Gesture::Seek),
                Act::Handle(left) => {
                    Some(Gesture::Handle(if *left { r.cut.end } else { r.cut.start }))
                }
                _ => None,
            }
        };
        if self.gesture.is_some() {
            r.zoom = None;
            if e.button != MouseButton::Middle {
                r.pause()
            }
            true
        } else {
            false
        }
    }
    pub(super) fn drag(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let (Some(g), Some(r)) = (self.gesture, &mut self.replay) else {
            return;
        };
        let x = self.mouse.0;
        let t = r.view.tick(x - r.ruler.x, r.ruler.w);
        match g {
            Gesture::Seek => r.seek(t),
            Gesture::Pan { at, bounds } => {
                r.view = bounds.pan(r.tl(), ((at - x) / r.ruler.w) as f64 * bounds.span())
            }
            Gesture::Select { origin, at, active } => {
                if !active && (x - origin).abs() <= 3. {
                    return;
                }
                self.gesture = Some(Gesture::Select {
                    origin,
                    at,
                    active: true,
                });
                r.cut.start = at.min(t);
                r.cut.end = at.max(t);
                self.sync_fields(w, cx)
            }
            Gesture::Handle(at) => {
                r.cut.start = at.min(t);
                r.cut.end = at.max(t);
                self.sync_fields(w, cx)
            }
        }
    }
    pub(super) fn finish_gesture(
        &mut self,
        _: &MouseUpEvent,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.drag(w, cx);
        if let Some(Gesture::Select {
            at, active: false, ..
        }) = self.gesture
            && let Some(r) = &mut self.replay
        {
            r.seek(at)
        }
        self.gesture = None
    }
    pub(super) fn right_click(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if self.gesture.is_none()
            && self
                .replay
                .as_ref()
                .is_some_and(|r| r.ruler.hit(self.mouse))
        {
            self.replay_action(Act::ClearRange, Box2::default(), w, cx)
        }
    }
    pub(super) fn replay_action(
        &mut self,
        a: Act,
        at: Box2,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(r) = &mut self.replay else { return };
        if r.capture.is_some()
            && matches!(
                a,
                Act::Home
                    | Act::Save
                    | Act::Record
                    | Act::RetryRecovery
                    | Act::Retry(_)
                    | Act::Remove(_)
                    | Act::Edit(_)
                    | Act::Locate(_)
                    | Act::SetDefault(_)
            )
        {
            if a == Act::Home {
                self.warn("请先等待本段录制和核验结束")
            }
            return;
        }
        if let Act::Details(i) = a {
            if let Some(c) = r.project.clips.get(i) {
                r.detail = (r.detail.as_deref() != Some(c.id.as_str())).then(|| c.id.clone());
            }
            return;
        }
        let dialog_round = self.popup.as_ref().is_some_and(|p| p.menu == Menu::Rounds);
        self.popup = None;
        match a {
            Act::Home => {
                r.cut.revision = r.project.revision;
                self.draft = Some(r.cut.clone());
                self.replay = None;
                self.tab = None;
                self.notice = None;
                return;
            }
            Act::BigMap => r.big = !r.big,
            Act::Names => r.names = !r.names,
            Act::Symbols => return self.menu(Menu::Symbols, at),
            Act::ReloadRound => r.failed = None,
            Act::Play => {
                if r.playing {
                    r.pause()
                } else {
                    r.play(None)
                }
            }
            Act::Preview if r.valid() => {
                r.seek(r.cut.start);
                r.play(Some(r.cut.end))
            }
            Act::Rate(n) => r.speed = n.min(5),
            Act::Speed => return self.menu(Menu::Speed, at),
            Act::Scope => return self.menu(Menu::Unit, at),
            Act::Zoom(steps) => r.zoom_by(steps as f64, None, None),
            Act::Full => r.fit(Span::full(r.tl())),
            Act::Center => r.frame(Span::frame(r.tl(), r.tick as f64, r.view.span()), 0.),
            Act::Fit if r.valid() => r.fit(Span::selection(r.tl(), r.cut.start, r.cut.end)),
            Act::BackRound | Act::NextRound => {
                let i = if a == Act::NextRound {
                    (r.idx() + 1).min(r.tl().rounds.len() - 1)
                } else {
                    r.idx().saturating_sub(1)
                };
                r.go_round(i, false)
            }
            Act::Round(i) if i < r.tl().rounds.len() => r.go_round(i, !dialog_round),
            Act::Rounds => {
                r.pause();
                return self.menu(Menu::Rounds, at);
            }
            Act::Help => {
                r.pause();
                return self.menu(Menu::Help, at);
            }
            Act::Queue => {
                r.pause();
                return self.menu(Menu::Queue, at);
            }
            Act::Record => return self.begin_record(),
            Act::Pause => {
                if let Some(job) = &r.capture {
                    job.pause.store(true, Ordering::Release)
                }
                return self.menu(Menu::Queue, at);
            }
            Act::RetryRecovery => {
                self.recheck();
                return;
            }
            Act::Lineup => return self.menu(Menu::Default, at),
            Act::Players => return self.menu(Menu::Players, at),
            Act::SetDefault(i) | Act::Focus(i) | Act::Roster(i) => {
                let Some(p) = r.tl().players.get(i) else {
                    return;
                };
                let id = p.id.clone();
                if matches!(a, Act::SetDefault(_)) {
                    if let Err(e) = self.store.change(&mut r.project, |p| {
                        p.player = id.clone();
                        Ok(())
                    }) {
                        self.warn(e.to_string());
                        return;
                    }
                    if r.cut.edit.is_none() {
                        r.cut.player = id
                    }
                } else {
                    r.cut.player = id
                }
            }
            Act::Event(i) => {
                if let Some(e) = r.tl().events.get(i) {
                    r.seek(e.tick)
                }
            }
            Act::Marker(ids) if ids.len() > 1 => {
                let bounds = Span::cluster(r.tl(), &ids, r.ruler.w);
                r.seek(r.tl().events[ids[0]].tick);
                r.fit(bounds);
                return self.menu(Menu::Markers(ids), at);
            }
            Act::Marker(ids) => {
                if let Some(i) = ids.first() {
                    r.seek(r.tl().events[*i].tick)
                }
            }
            Act::Events => {
                r.pause();
                r.pick = true;
                let events = r.tl().events_in(r.round().n, None);
                let options = events
                    .into_iter()
                    .filter(|&i| r.all || r.tl().events[i].selectable(&r.cut.player))
                    .collect::<Vec<_>>();
                let first = options
                    .iter()
                    .copied()
                    .rev()
                    .find(|&i| r.tl().events[i].tick <= r.tick)
                    .or_else(|| options.first().copied());
                r.chosen = [first, first];
                r.pick_round = first.map(|i| r.tl().events[i].round);
                return self.menu(Menu::EventForm, at);
            }
            Act::Output => {
                r.output_info = !r.output_info;
                return self.menu(Menu::Queue, at);
            }
            Act::PickRound => return self.menu(Menu::PickRound, at),
            Act::PickSide => return self.menu(Menu::PickSide, at),
            Act::SetPickRound(n) => {
                r.pick_round = n;
                r.chosen = [None, None];
                return self.menu(Menu::EventForm, at);
            }
            Act::ClearEvent(first) => {
                if first {
                    r.chosen = [None, None]
                } else {
                    r.chosen[1] = None
                }
                return self.menu(Menu::EventForm, at);
            }
            Act::ChooseEvent(first) => return self.menu(Menu::Events(first), at),
            Act::ApplyEvent(first, i) => {
                if r.options().contains(&i) {
                    r.chosen[usize::from(!first)] = Some(i);
                    if first && r.chosen[1].is_none_or(|idx| idx < i) {
                        r.chosen[1] = Some(i)
                    }
                }
                return self.menu(Menu::EventForm, at);
            }
            Act::UseRange => {
                if let Some((start, end)) = r.event_range() {
                    r.cut.start = start;
                    r.cut.end = end;
                    r.seek(start);
                    r.pick = false;
                } else {
                    let hint = if r.chosen.contains(&None) || r.padding.iter().any(String::is_empty)
                    {
                        "请选择起止事件并填写前后秒数。"
                    } else {
                        "时间必须在 Demo 范围内，结束时间应晚于开始时间。"
                    };
                    self.warn(hint);
                    return self.menu(Menu::EventForm, at);
                }
            }
            Act::Filter(mode) => {
                r.all = mode;
                r.chosen = [None, None];
                if r.pick {
                    return self.menu(Menu::EventForm, at);
                }
            }
            Act::Reveal(i) => {
                if let Some(path) = r.project.clips.get(i).and_then(|c| c.take.as_ref())
                    && path.is_absolute()
                    && library::regular(path, true).is_ok()
                {
                    let _ = std::process::Command::new("explorer.exe").arg(path).spawn();
                }
                return self.menu(Menu::Queue, at);
            }
            Act::Unit(i) => r.ticks = i == 1,
            Act::Mark(start) => {
                r.pause();
                if start {
                    r.cut.start = r.tick
                } else {
                    r.cut.end = r.tick
                }
            }
            Act::ClearRange => {
                r.cut.start = 0;
                r.cut.end = 0;
                if r.until.is_some() {
                    r.pause()
                }
            }
            Act::AbortEdit => r.reset(),
            Act::Locate(i) | Act::Edit(i) => {
                if let Some(c) = r.project.clips.get(i).cloned() {
                    r.cut.edit = (c.status == Status::Pending).then_some(c.id);
                    r.cut.player = c.player;
                    r.cut.start = c.start;
                    r.cut.end = c.end;
                    r.seek(c.start)
                }
            }
            Act::Save if r.valid() => {
                let cut = &r.cut;
                let editing = cut.edit.is_some();
                if let Err(e) = self.store.change(&mut r.project, |p| {
                    p.save_cut(
                        &r.data.timeline,
                        cut.edit.as_deref(),
                        cut.start,
                        cut.end,
                        &cut.player,
                    )
                }) {
                    self.warn(e.to_string());
                    return;
                }
                r.reset();
                self.tip(if editing {
                    "片段已更新"
                } else {
                    "片段已加入队列"
                })
            }
            Act::Remove(i) | Act::Retry(i) => {
                let Some(c) = r.project.clips.get(i) else {
                    return;
                };
                let id = c.id.clone();
                if let Err(e) = self.store.change(&mut r.project, |p| {
                    p.change_clip(&id, matches!(a, Act::Retry(_)))
                }) {
                    self.warn(e.to_string());
                    return;
                }
                if r.cut.edit.as_ref() == Some(&id) {
                    r.reset()
                }
                self.menu(Menu::Queue, at)
            }
            _ => {}
        }
        self.sync_fields(w, cx);
    }
    pub(super) fn workspace(&mut self, b: &mut Board, w: &mut Window, _: &mut Context<Self>) {
        if self.replay.as_mut().unwrap().advance() {
            w.request_animation_frame()
        }
        self.request_rounds();
        let r = self.replay.as_mut().unwrap();
        let layout = deck::Layout::new(r, b.w, b.h);
        r.ruler = layout.ruler;
        if !r.big {
            b.tint(
                rect(0., layout.nav.y, b.w, b.h - layout.nav.y),
                if b.mica { 0xbfcce806 } else { op(PANEL, 255) },
                0.,
            );
        }
        layout.scene(b, r);
        layout.timeline(b, r);
        layout.transport(b, r);
        layout.cuts(b, r, &self.fields, self.editing);
    }
    pub(super) fn replay_popup(&mut self, b: &mut Board) {
        if let (Some(r), Some(p)) = (&self.replay, &mut self.popup) {
            menus::show(b, r, p, &self.fields, self.editing)
        }
    }
    pub(super) fn custom_hint(&self, b: &mut Board, a: &Act, target: Box2) -> bool {
        if self.popup.is_none()
            && let (Some(r), Act::Round(i)) = (&self.replay, a)
        {
            ruler::peek(r, b, *i, target);
            return true;
        }
        matches!(a, Act::Ruler)
    }
}
