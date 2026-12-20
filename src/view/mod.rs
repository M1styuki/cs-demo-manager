pub mod art;
mod draw;
mod emoji;
mod frost;
mod home;
mod motion;
mod replay;
mod texture;

use anyhow::{Context as _, Result};
use draw::*;
use gpui_kit::base::input::{InputEvent as EditEvent, InputState};
use gpui_kit::*;
use replay::{Draft, Gesture, Session};
use std::{
    collections::{BTreeMap, VecDeque},
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, Sender},
    },
    time::{Duration, Instant},
};
use take::{
    analyzer::{self, Opened},
    archive::Playable,
    library::{self, Demo, Folder},
    model::*,
    projects::{DeleteMode, Project, Review, Settings, Status, Store},
    rail::{self, View as Span},
};

#[derive(Clone, Debug, PartialEq, Default)]
enum Act {
    #[default]
    None,
    Move,
    Minimize,
    Maximize,
    Close,
    Dismiss,
    Swallow,
    Confirm,
    CancelOpen,
    Field(usize),
    ClearFilter,
    All,
    ByMap(String),
    ByFolder(usize),
    RemoveFolder(usize),
    AddFolder,
    Sort,
    Order(usize),
    Grid(bool),
    Refresh,
    Open(usize),
    Manage(usize),
    Wipe(DeleteMode, usize),
    Home,
    Help,
    Lineup,
    Players,
    Symbols,
    Names,
    Fit,
    Center,
    ReloadRound,
    SetDefault(usize),
    Focus(usize),
    Roster(usize),
    BigMap,
    BackRound,
    NextRound,
    Rounds,
    Round(usize),
    Full,
    Zoom(i8),
    Play,
    Speed,
    Rate(usize),
    Event(usize),
    Events,
    Filter(bool),
    Marker(Vec<usize>),
    Ruler,
    Handle(bool),
    Head,
    Mark(bool),
    Preview,
    Scope,
    Unit(usize),
    ChooseEvent(bool),
    ClearEvent(bool),
    Output,
    Details(usize),
    PickRound,
    PickSide,
    SetPickRound(Option<u32>),
    UseRange,
    ApplyEvent(bool, usize),
    Save,
    Queue,
    Locate(usize),
    Retry(usize),
    Remove(usize),
    Edit(usize),
    AbortEdit,
    Record,
    Pause,
    RetryRecovery,
    Reveal(usize),
    ClearRange,
}
#[derive(Debug, Clone, PartialEq)]
enum Menu {
    Sort,
    Demo(usize),
    Help,
    Players,
    Default,
    Rounds,
    Speed,
    Unit,
    EventForm,
    PickRound,
    PickSide,
    Events(bool),
    Queue,
    Symbols,
    Markers(Vec<usize>),
}
struct Popup {
    menu: Menu,
    at: Box2,
    scroll: f32,
    max: f32,
}
enum Msg {
    Capture(take::capture::Update),
    Recorded(Result<usize>),
    Checked(Result<usize>),
    Scan(Vec<Demo>, Vec<String>),
    Folder(Option<PathBuf>),
    Loading(String),
    Loaded(Result<(Arc<Playable>, Opened, Project)>),
    Safety(Result<Review>),
    Cleaned(Result<DeleteMode>, bool),
    Round(String, u32, Result<RoundData>),
}
struct Notice {
    label: String,
    when: Instant,
    failed: bool,
}
#[derive(Default)]
struct Catalog {
    demos: Vec<Demo>,
    covers: Vec<(Demo, motion::Zoom)>,
    map: Option<String>,
    folder: Option<usize>,
    query: String,
    offset: f32,
    nav: f32,
    max: f32,
    nav_max: f32,
    nav_width: f32,
    scanning: bool,
    elapsed: Option<Instant>,
    warnings: Vec<String>,
}
pub struct Take {
    store: Arc<Store>,
    settings: Settings,
    root: FocusHandle,
    fields: Vec<Entity<InputState>>,
    editing: Option<usize>,
    tx: Sender<Msg>,
    rx: Receiver<Msg>,
    stop: Arc<AtomicBool>,
    catalog: Catalog,
    notice: Option<Notice>,
    stage: Option<String>,
    opening: Option<String>,
    review: Option<Review>,
    replay: Option<Session>,
    draft: Option<Draft>,
    gesture: Option<Gesture>,
    popup: Option<Popup>,
    mouse: (f32, f32),
    hover: Option<Act>,
    hover_since: Instant,
    pressed: Option<Act>,
    hits: Vec<Hit>,
    tab: Option<usize>,
    closing: bool,
    mica: bool,
    launch: Instant,
    frost: Option<frost::Frost>,
}
impl Drop for Take {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed)
    }
}
impl Take {
    pub fn new(
        store: Store,
        settings: Settings,
        window: &mut Window,
        cx: &mut Context<Self>,
        mica: bool,
    ) -> Self {
        let root = cx.focus_handle();
        window.focus(&root, cx);
        let mut fields = vec![];
        for (i, placeholder) in ["", "00:00.000", "00:00.000", "", ""]
            .into_iter()
            .enumerate()
        {
            let field = cx.new(|cx| InputState::new(window, cx).placeholder(placeholder));
            cx.subscribe_in(&field, window, move |s, src, event: &EditEvent, w, cx| {
                let text = src.read(cx).value().to_string();
                match event {
                    EditEvent::Focus => {
                        s.editing = Some(i);
                        s.tab = None;
                        if i < 3 {
                            s.popup = None
                        }
                        if i > 0 {
                            s.pause();
                        }
                    }
                    EditEvent::Change => {
                        if i == 0 {
                            s.catalog.query = text;
                            s.catalog.offset = 0.
                        } else {
                            s.change_field(i, text, w, cx)
                        }
                    }
                    EditEvent::PressEnter { .. } => {
                        if i > 0 {
                            s.apply_field(i, true, w, cx)
                        } else {
                            w.focus(&s.root, cx)
                        }
                    }
                    EditEvent::Blur => {
                        if s.editing == Some(i) {
                            s.editing = None;
                        }
                        if i > 0 {
                            s.apply_field(i, false, w, cx)
                        }
                    }
                }
                cx.notify();
            })
            .detach();
            fields.push(field);
        }
        let (tx, rx) = mpsc::channel();
        let mut s = Self {
            store: Arc::new(store),
            settings,
            root,
            fields,
            editing: None,
            tx,
            rx,
            stop: Arc::new(AtomicBool::new(false)),
            catalog: Default::default(),
            notice: None,
            stage: None,
            opening: None,
            review: None,
            replay: None,
            draft: None,
            gesture: None,
            popup: None,
            mouse: (-1., -1.),
            hover: None,
            hover_since: Instant::now(),
            pressed: None,
            hits: vec![],
            tab: None,

            closing: false,
            mica,
            launch: Instant::now(),
            frost: None,
        };
        cx.observe_window_activation(window, |s, w, cx| {
            if !w.is_window_active() {
                s.pressed = None;
                s.gesture = None;
                s.hover = None;
                s.mouse = (-1., -1.);
                if let Some(r) = s.replay.as_mut() {
                    r.hide = false
                }
                cx.notify()
            }
        })
        .detach();
        let weak = cx.weak_entity();
        window.on_window_should_close(cx, move |_, cx| {
            weak.update(cx, |v, cx| v.may_close(cx)).unwrap_or(true)
        });
        s.recheck();
        s.refresh();
        Self::drive(window, cx);
        s
    }
    fn drive(window: &mut Window, cx: &mut Context<Self>) {
        cx.spawn_in(window, async move |this, cx| {
            let mut ms = 40;
            loop {
                cx.background_executor()
                    .timer(Duration::from_millis(ms))
                    .await;
                let Ok(Ok(next)) = cx.update(|w, cx| this.update(cx, |s, cx| s.poll(w, cx))) else {
                    break;
                };
                ms = next;
            }
        })
        .detach();
    }
    fn may_close(&mut self, cx: &mut Context<Self>) -> bool {
        if self.active() {
            self.warn("录制中，请先暂停并等待本段结束");
            cx.notify();
            return false;
        }
        if self.stage.is_some() {
            if self.opening.is_some() {
                self.stop.store(true, Ordering::Relaxed);
                self.closing = true
            } else {
                self.warn("正在处理，请稍候")
            }
            cx.notify();
            return false;
        }
        true
    }
    fn tip(&mut self, label: impl Into<String>) {
        self.notice = Some(Notice {
            label: label.into(),
            when: Instant::now(),
            failed: false,
        })
    }
    fn warn(&mut self, label: impl Into<String>) {
        self.notice = Some(Notice {
            label: label.into(),
            when: Instant::now(),
            failed: true,
        })
    }
    fn save_settings(&mut self, next: Settings) -> bool {
        match self.store.update_settings(&next) {
            Ok(()) => {
                self.settings = next;
                true
            }
            Err(e) => {
                self.warn(format!("无法保存设置 · {e:#}"));
                false
            }
        }
    }
    fn set(&mut self, i: usize, text: &str, w: &mut Window, cx: &mut Context<Self>) {
        if self.fields[i].read(cx).value().as_ref() != text {
            self.fields[i].update(cx, |src, cx| src.set_value(text.to_owned(), w, cx));
        }
    }
    fn focus(&mut self, i: usize, w: &mut Window, cx: &mut Context<Self>) {
        self.fields[i].update(cx, |field, cx| {
            field.focus(w, cx);
            field.select_all(w, cx)
        });
    }
    fn menu(&mut self, menu: Menu, at: Box2) {
        let scroll = if menu == Menu::Rounds { -1. } else { 0. };
        self.popup = Some(Popup {
            menu,
            at,
            scroll,
            max: 0.,
        });
        self.tab = None;
        self.hover = None
    }
    fn dismiss(&mut self) {
        let active = self.popup.take();
        if let Some(r) = &mut self.replay
            && r.pick
        {
            if active.is_some_and(|p| {
                matches!(p.menu, Menu::Events(_) | Menu::PickRound | Menu::PickSide)
            }) {
                self.menu(Menu::EventForm, Box2::default())
            } else {
                r.pick = false
            }
        }
        self.review = None;
        self.tab = None
    }
    fn poll(&mut self, w: &mut Window, cx: &mut Context<Self>) -> u64 {
        let mut dirty = false;
        while let Ok(msg) = self.rx.try_recv() {
            dirty = true;
            match msg {
                Msg::Scan(demos, warnings) => {
                    let c = &mut self.catalog;
                    c.demos = demos;
                    c.scanning = false;
                    c.warnings = warnings;
                    c.elapsed = Some(Instant::now());
                }
                Msg::Folder(path) => {
                    self.stage = None;
                    if let Some(path) = path {
                        let mut settings = self.settings.clone();
                        if settings
                            .folders
                            .iter()
                            .any(|f| library::normal(&f.path) == library::normal(&path))
                        {
                            self.tip("此目录已添加")
                        } else if library::regular(&path, true).is_err() {
                            self.warn("无法读取所选目录")
                        } else {
                            settings.folders.push(Folder {
                                path,
                                include_sub_folders: false,
                            });
                            if self.save_settings(settings) {
                                self.catalog.folder = None;
                                self.catalog.map = None;
                                self.refresh()
                            }
                        }
                    }
                }
                Msg::Capture(event) => self.update_record(event),
                Msg::Recorded(res) => self.finish_record(res),
                Msg::Checked(res) => {
                    self.stage = None;
                    match res {
                        Ok(n) if n > 0 => self.tip(format!("已复核 {n} 个片段 · 未自动续录")),
                        Err(e) => self.warn(format!("复核未完成 · {e:#}")),
                        _ => (),
                    }
                }
                Msg::Loading(l) => self.stage = Some(l),
                Msg::Loaded(result) => {
                    self.stage = None;
                    self.opening = None;
                    if self.closing {
                        w.remove_window();
                        return 500;
                    }
                    if !self.stop.load(Ordering::Relaxed) {
                        match result {
                            Ok((demo, opened, p)) => {
                                if let Some(d) = self
                                    .catalog
                                    .demos
                                    .iter_mut()
                                    .find(|row| row.matches(&demo.entry))
                                {
                                    d.map = opened.timeline.map.clone();
                                    d.seconds = opened.timeline.ticks as f64 / opened.timeline.rate
                                }
                                self.replay =
                                    Some(Session::new(demo, opened, p, self.draft.take()));
                                self.tab = None;
                                self.notice = None;
                                self.sync_fields(w, cx);
                                self.request_rounds()
                            }
                            Err(e) => self.warn(format!("无法解析录像 · {e:#}")),
                        }
                    }
                }
                Msg::Round(key, n, rows) => {
                    if let Some(r) = &mut self.replay
                        && r.data.key == key
                    {
                        r.received(n, rows)
                    }
                }
                Msg::Safety(ticket) => {
                    self.stage = None;
                    match ticket {
                        Ok(t) => self.review = Some(t),
                        Err(e) => self.warn(format!("无法确认清理范围 · {e:#}")),
                    }
                }
                Msg::Cleaned(result, clear_draft) => {
                    self.stage = None;
                    if clear_draft && result.is_ok() {
                        self.draft = None
                    }
                    match result {
                        Ok(DeleteMode::Erase) => self.tip("Demo 已永久删除"),
                        Ok(_) => self.tip("缓存已清空，下次打开将重新解析。"),
                        Err(e) => self.warn(format!("清理未完成 · {e:#}")),
                    }
                    self.scan_folders(false)
                }
            }
        }
        if self
            .notice
            .as_ref()
            .is_some_and(|m| m.when.elapsed().as_secs_f32() > if m.failed { 8. } else { 3.2 })
        {
            self.notice = None;
            dirty = true
        }
        if self.replay.is_none()
            && self.popup.is_none()
            && self.stage.is_none()
            && self.review.is_none()
            && w.is_window_active()
            && self
                .catalog
                .elapsed
                .is_some_and(|t| t.elapsed().as_secs() >= 30)
            && !self.catalog.scanning
            && self.pressed.is_none()
            && self.editing.is_none()
        {
            self.refresh();
            dirty = true
        }
        if dirty {
            cx.notify()
        }
        if self.active()
            || self.stage.is_some()
            || self.catalog.scanning
            || self.replay.as_ref().is_some_and(|r| !r.pending.is_empty())
        {
            25
        } else {
            170
        }
    }
    fn locate(&self, pos: (f32, f32)) -> Option<&Hit> {
        self.hits.iter().rev().find(|h| h.r.hit(pos))
    }
    fn track(&mut self, p: Point<Pixels>) {
        self.mouse = (p.x.into(), p.y.into());
        let h = self.locate(self.mouse).map(|h| h.act.clone());
        if h != self.hover {
            self.hover = h;
            self.hover_since = Instant::now()
        }
    }
    fn mouse_down(&mut self, e: &MouseDownEvent, w: &mut Window, cx: &mut Context<Self>) {
        self.tab = None;
        self.track(e.position);
        let act = self.hover.clone().unwrap_or_default();
        if matches!(act, Act::Field(_)) {
            return;
        }
        w.focus(&self.root, cx);
        cx.notify();
        let at = self.locate(self.mouse).map(|h| h.r).unwrap_or_default();
        if e.button == MouseButton::Right {
            if let Act::Open(i) | Act::Manage(i) = act {
                if !self.catalog.scanning {
                    self.menu(Menu::Demo(i), rect(self.mouse.0, self.mouse.1, 0., 0.))
                }
            } else if self.replay.is_some() && self.popup.is_none() {
                self.right_click(w, cx)
            } else {
                self.dismiss()
            }
            return;
        }
        if self.stage.is_none()
            && self.replay.is_some()
            && self.popup.is_none()
            && self.begin_gesture(e, &act, w, cx)
        {
            return;
        }
        if e.button != MouseButton::Left {
            return;
        }
        match act {
            Act::Move => {
                if e.click_count >= 2 {
                    w.zoom_window()
                } else {
                    w.start_window_move()
                }
            }
            Act::Dismiss => self.trigger(act, at, w, cx),
            _ => self.pressed = Some(act),
        }
    }
    fn mouse_up(&mut self, e: &MouseUpEvent, w: &mut Window, cx: &mut Context<Self>) {
        self.track(e.position);
        if self.gesture.is_some() {
            self.finish_gesture(e, w, cx);
            self.pressed = None;
            cx.notify();
            return;
        }
        if e.button == MouseButton::Left
            && let Some(act) = self.pressed.take()
            && Some(&act) == self.hover.as_ref()
        {
            let at = self.locate(self.mouse).map(|h| h.r).unwrap_or_default();
            self.trigger(act, at, w, cx)
        }
        cx.notify()
    }
    fn pointer_move(&mut self, e: &MouseMoveEvent, w: &mut Window, cx: &mut Context<Self>) {
        self.track(e.position);
        self.tab = None;
        if self.gesture.is_some() {
            self.drag(w, cx)
        }
        cx.notify();
    }
    fn scroll(&mut self, e: &ScrollEvent, w: &mut Window, cx: &mut Context<Self>) {
        let (dx, dy) = match e.delta {
            ScrollDelta::Pixels(p) => (f32::from(p.x), f32::from(p.y)),
            ScrollDelta::Lines(p) => (p.x * 26., p.y * 26.),
        };
        self.track(e.position);
        self.hover_since = Instant::now();
        if let Some(p) = &mut self.popup {
            p.scroll = (p.scroll - dy).clamp(0., p.max)
        } else if self.stage.is_some() || self.review.is_some() {
            return;
        } else if self.replay.is_some() {
            self.roll(dx, dy, e.modifiers.shift, w, cx)
        } else if self.mouse.0 < self.catalog.nav_width {
            self.catalog.nav = (self.catalog.nav - dy).clamp(0., self.catalog.nav_max)
        } else {
            self.catalog.offset = (self.catalog.offset - dy).clamp(0., self.catalog.max)
        }
        cx.notify()
    }

    fn trigger(&mut self, a: Act, at: Box2, w: &mut Window, cx: &mut Context<Self>) {
        self.tab = None;
        self.hover_since = Instant::now();
        match a {
            Act::None | Act::Move | Act::Swallow => return,
            Act::Minimize => w.minimize_window(),
            Act::Maximize => w.zoom_window(),
            Act::Close => {
                if self.may_close(cx) {
                    w.remove_window()
                }
            }
            Act::Dismiss => self.dismiss(),
            Act::Field(i) => self.focus(i, w, cx),
            Act::CancelOpen => self.stop.store(true, Ordering::Relaxed),
            Act::Confirm => {
                if let Some(t) = self.review.take() {
                    let clear_draft = self.draft.as_ref().is_some_and(|d| t.affects(&d.key));
                    self.stage = Some("正在处理…".into());
                    let store = self.store.clone();
                    let tx = self.tx.clone();
                    std::thread::spawn(move || {
                        let kind = t.mode;
                        let _ = tx.send(Msg::Cleaned(t.confirm(&store).map(|_| kind), clear_draft));
                    });
                }
            }
            _ if self.stage.is_some() || self.review.is_some() => return,
            _ if self.replay.is_some() => self.replay_action(a, at, w, cx),
            _ => self.catalog_action(a, at, w, cx),
        }
        cx.notify()
    }
    fn key(&mut self, e: &KeyDownEvent, w: &mut Window, cx: &mut Context<Self>) {
        // Leave navigation, Enter and Escape to the IME until composition ends.
        if self
            .editing
            .is_some_and(|i| self.fields[i].read(cx).is_composing())
        {
            return;
        }
        let k = e.keystroke.key.as_str();
        let m = &e.keystroke.modifiers;
        if k == "escape" {
            if self.popup.is_some() || self.review.is_some() {
                self.dismiss();
                w.focus(&self.root, cx)
            } else if let Some(i) = self.editing.take() {
                if i > 0 {
                    self.revert_field(i, w, cx)
                }
                w.focus(&self.root, cx)
            } else if self.opening.is_some() {
                self.stop.store(true, Ordering::Relaxed)
            } else if self.stage.is_none() {
                self.escape(w, cx)
            }
            cx.notify();
            return;
        }
        if self.replay.is_none()
            && self.popup.is_none()
            && self.stage.is_none()
            && self.review.is_none()
            && m.control
            && k == "f"
        {
            self.focus(0, w, cx);
            cx.stop_propagation();
            return;
        }
        if m.control || m.alt || m.platform {
            return;
        }
        if k == "tab" {
            let valid: Vec<_> = self
                .hits
                .iter()
                .enumerate()
                .filter(|(_, h)| {
                    !matches!(
                        h.act,
                        Act::None
                            | Act::Move
                            | Act::Dismiss
                            | Act::Swallow
                            | Act::Head
                            | Act::Ruler
                    )
                })
                .map(|(i, _)| i)
                .collect();
            if valid.is_empty() {
                return;
            }
            let index = self.tab.or_else(|| {
                self.editing
                    .and_then(|n| self.hits.iter().position(|h| h.act == Act::Field(n)))
            });
            let pos = index.and_then(|i| valid.iter().position(|&k| k == i));
            let n = valid.len();
            let idx = if m.shift {
                (pos.unwrap_or(n) + n - 1) % n
            } else {
                pos.map_or(0, |s| (s + 1) % n)
            };
            let i = valid[idx];
            self.tab = Some(i);
            if let Act::Field(f) = self.hits[i].act {
                self.focus(f, w, cx)
            } else {
                w.focus(&self.root, cx)
            }
            cx.stop_propagation();
            cx.notify();
            return;
        }
        if self.editing.is_some() {
            return;
        }
        if matches!(k, "down" | "up" | "home" | "end") && !m.shift {
            let current = self.tab.and_then(|i| self.hits.get(i)).map(|h| &h.act);
            let count = self
                .hits
                .iter()
                .enumerate()
                .filter(|(_, h)| {
                    if let Some(p) = &self.popup {
                        return match p.menu {
                            Menu::Rounds => matches!(h.act, Act::Round(_)),
                            Menu::Markers(_) => matches!(h.act, Act::Event(_)),
                            Menu::Help | Menu::Queue | Menu::EventForm => false,
                            _ => !matches!(
                                h.act,
                                Act::None
                                    | Act::Dismiss
                                    | Act::Swallow
                                    | Act::Minimize
                                    | Act::Maximize
                                    | Act::Close
                            ),
                        };
                    }
                    matches!(
                        (current, &h.act),
                        (Some(Act::Round(_)), Act::Round(_))
                            | (Some(Act::Marker(_)), Act::Marker(_))
                    )
                })
                .map(|(i, _)| i)
                .collect::<Vec<_>>();
            if !count.is_empty() {
                let active = count.iter().position(|&i| Some(i) == self.tab);
                let last = count.len() - 1;
                let target = match k {
                    "home" => 0,
                    "end" => last,
                    "up" => active.map_or(last, |i| i.saturating_sub(1)),
                    _ => active.map_or(0, |i| (i + 1).min(last)),
                };
                self.tab = Some(count[target]);
                cx.notify();
                cx.stop_propagation();
                return;
            }
        }
        if let Some(h) = self.tab.and_then(|i| self.hits.get(i)) {
            if !e.is_held && (k == "enter" || k == "space") {
                self.trigger(h.act.clone(), h.r, w, cx);
                return;
            }
            if k == "delete"
                && !e.is_held
                && let Act::Open(i) = h.act
            {
                self.trigger(Act::Wipe(DeleteMode::Erase, i), h.r, w, cx);
                return;
            }
        }
        if self.popup.is_some() || self.stage.is_some() || self.review.is_some() {
            return;
        }
        if self.replay.is_some() {
            self.shortcut(k, m.shift, e.is_held, w, cx)
        }
    }
    fn key_up(&mut self, e: &KeyUpEvent, _: &mut Window, cx: &mut Context<Self>) {
        if e.keystroke.key == "h"
            && let Some(r) = &mut self.replay
        {
            r.hide = false;
            cx.notify()
        }
    }
    fn window_controls(&self, b: &mut Board, window: &Window, h: f32) {
        let width = (b.w * 0.037).clamp(32., 42.);
        for (i, a, icon, hint) in [
            (3, Act::Minimize, "minus", "最小化"),
            (
                2,
                Act::Maximize,
                if window.is_maximized() {
                    "copy"
                } else {
                    "square"
                },
                if window.is_maximized() {
                    "还原"
                } else {
                    "最大化"
                },
            ),
            (1, Act::Close, "x", "关闭"),
        ] {
            let r = rect(b.w - width * i as f32, 0., width, h);
            if b.over(r) {
                b.tint(r, if i == 1 { 0xc42b1cff } else { FAINT }, 0.)
            }
            b.icon(r, icon, if i == 2 { 12. } else { 15. }, INK);
            b.zone(r, a, hint)
        }
    }
    fn paint(&mut self, window: &mut Window, cx: &mut Context<Self>) -> Board {
        let sz = window.viewport_size();
        let (w, h) = (f32::from(sz.width), f32::from(sz.height));
        let mut b = Board::new(
            window,
            w,
            h,
            self.mouse,
            self.mica,
            self.hover.clone(),
            self.hover_since.elapsed().as_secs_f32(),
        );
        let header = if self.replay.is_none() {
            (h * 0.07).clamp(56., 72.)
        } else {
            (h * 0.05).clamp(38., 50.)
        };
        b.zone(rect(0., 0., w, header), Act::Move, "");
        if self.popup.is_some() || self.review.is_some() {
            b.pointer = (-1., -1.);
            b.hot = None
        }
        let modal = self.modal();
        if self.replay.is_some() || self.opening.is_some() || self.settings.list_view {
            self.catalog.covers.clear();
        }
        if !self.blur_scene(&mut b, window) {
            if self.replay.is_some() {
                self.workspace(&mut b, window, cx)
            } else {
                self.home(&mut b, header)
            }
            if modal {
                self.window_controls(&mut b, window, header)
            }
        }
        if let Some(stage) = &self.stage
            && self.opening.is_none()
        {
            let clip = b.clip;
            b.tint(clip, 0x06070986, 0.);
            b.hits.clear();
            let r = clip.centered(250., 72.);
            b.pop(r);
            b.center(r, stage.clone(), INK)
        }
        b.pointer = self.mouse;
        if modal {
            b.tint(b.clip, 0x03070d93, 0.)
        }
        let begin = b.scene.len();
        if let Some(review) = &self.review {
            b.hits.clear();
            Self::confirm_ui(&mut b, review)
        } else if self.popup.is_some() {
            b.hits.clear();
            b.zone(b.clip, Act::Dismiss, "");
            if self.replay.is_some() {
                self.replay_popup(&mut b)
            } else {
                self.home_popup(&mut b)
            }
        }
        if modal {
            self.show_modal(&mut b, begin, window)
        } else {
            self.window_controls(&mut b, window, header)
        }
        if let Some(note) = &self.notice {
            let size = (estimate(&note.label, 13.) + 46.).clamp(220., w - 72.);
            let r = rect(
                (w - size) / 2.,
                h - if modal { 52. } else { 66. },
                size,
                39.,
            );
            b.pop(r);
            b.icon(
                r.local(10., 0., 22., r.h),
                if note.failed {
                    "circle-alert"
                } else {
                    "circle-check"
                },
                16.,
                if note.failed { RED } else { MINT },
            );
            b.body(r.local(36., 0., r.w - 44., r.h), note.label.clone(), INK);
            b.zone(r, Act::Swallow, note.label.clone())
        }
        if let Some(t) = self.tab.and_then(|i| b.hits.get(i)) {
            b.push(
                t.r.elem()
                    .border_1()
                    .border_color(rgb(0xffe4b1))
                    .rounded(px(2.)),
            )
        }
        let tip = b
            .hits
            .iter()
            .rev()
            .find(|h| h.r.hit(self.mouse))
            .filter(|h| !h.hint.is_empty() && self.gesture.is_none())
            .map(|h| (h.r, h.hint.clone(), h.act.clone()));
        if let Some((target, label, a)) = tip {
            if b.mouse_age < 0.34 {
                window.request_animation_frame()
            } else if !self.custom_hint(&mut b, &a, target) {
                let width = (estimate(&label, 12.) + 23.).min(w - 20.);
                let x = target.cx().clamp(width / 2. + 7., w - width / 2. - 7.) - width / 2.;
                let y = if target.y > 43. {
                    target.y - 37.
                } else {
                    target.bottom() + 7.
                }
                .clamp(5., h - 34.);
                let r = rect(x, y, width, 30.);
                b.pop(r);
                b.txt(r.inset(3.), label, 12., 470., INK, 0)
            }
        }
        b
    }
}
impl Render for Take {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let b = self.paint(window, cx);
        self.hits = b.hits;
        if self.catalog.scanning
            || self.opening.is_some()
            || (!self.modal() && self.catalog.covers.iter().any(|(_, zoom)| zoom.moving()))
        {
            window.request_animation_frame()
        }
        let cursor = match self.locate(self.mouse).map(|h| &h.act) {
            None | Some(Act::Move | Act::None | Act::Swallow) => CursorStyle::Arrow,
            Some(Act::Field(_)) => CursorStyle::IBeam,
            Some(Act::Handle(_) | Act::Head) => CursorStyle::ResizeLeftRight,
            _ => CursorStyle::PointingHand,
        };
        let bg = if self.mica { 0x00000000 } else { op(DARK, 255) };
        div()
            .size_full()
            .relative()
            .overflow_hidden()
            .bg(rgba(bg))
            .font_family("Take Sans 440 Text")
            .text_size(px(14.))
            .text_color(rgb(INK))
            .track_focus(&self.root)
            .cursor(cursor)
            .on_mouse_down(MouseButton::Left, cx.listener(Self::mouse_down))
            .on_mouse_down(MouseButton::Middle, cx.listener(Self::mouse_down))
            .on_mouse_down(MouseButton::Right, cx.listener(Self::mouse_down))
            .on_mouse_move(cx.listener(Self::pointer_move))
            .on_mouse_exit(cx.listener(|s, _, _, cx| {
                if s.gesture.is_none() {
                    s.mouse = (-1., -1.);
                    s.hover = None;
                    cx.notify();
                }
            }))
            .on_mouse_up(MouseButton::Left, cx.listener(Self::mouse_up))
            .on_mouse_up(MouseButton::Middle, cx.listener(Self::mouse_up))
            .on_scroll(cx.listener(Self::scroll))
            .on_key_down(cx.listener(Self::key))
            .on_key_up(cx.listener(Self::key_up))
            .children(b.scene)
    }
}
