use super::*;
const SORT: [&str; 4] = ["最新优先", "最早优先", "时长优先", "文件名"];
impl Take {
    pub(super) fn refresh(&mut self) {
        self.scan_folders(true)
    }
    pub(super) fn scan_folders(&mut self, reuse: bool) {
        if self.catalog.scanning {
            return;
        }
        self.catalog.scanning = true;
        let tx = self.tx.clone();
        let folders = self.settings.folders.clone();
        let root = self.store.root.clone();
        let previous = self
            .catalog
            .demos
            .iter()
            .filter(|d| reuse && d.member.is_some())
            .cloned()
            .collect();
        std::thread::spawn(move || {
            let (v, err) = library::scan(&folders, &root, previous);
            let _ = tx.send(Msg::Scan(v, err));
        });
    }
    fn open_demo(&mut self, i: usize) {
        let Some(d) = self.catalog.demos.get(i).cloned() else {
            return;
        };
        self.stage = Some("正在识别 Demo".into());
        self.opening = Some(d.file.clone());
        self.stop = Arc::new(AtomicBool::new(false));
        self.notice = None;
        let tx = self.tx.clone();
        let store = self.store.clone();
        let stop = self.stop.clone();
        std::thread::spawn(move || {
            let make = || -> Result<_> {
                let folders = store.load_settings()?.folders;
                let progress = |l: &str| {
                    let _ = tx.send(Msg::Loading(l.to_string()));
                };
                let d = Arc::new(Playable::prepare(
                    d,
                    &store.root,
                    &folders,
                    &stop,
                    progress,
                )?);
                let a = analyzer::open(&store.root, d.disk(), &stop, progress)?;
                d.verify(&folders)?;
                let first = a.timeline.players.first().context("缺少玩家信息")?;
                let project = store.load(&a.key, &first.id)?;
                anyhow::ensure!(!a.timeline.rounds.is_empty(), "缺少回合信息");
                // A missing thumbnail hint must not block playback.
                let _ = take::archive::remember(&d.entry, &a);
                Ok((d, a, project))
            };
            let _ = tx.send(Msg::Loaded(make()));
        });
    }
    pub(super) fn catalog_action(
        &mut self,
        a: Act,
        at: Box2,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.popup = None;
        match a {
            Act::ClearFilter | Act::All => {
                self.catalog.map = None;
                self.catalog.folder = None;
                self.catalog.offset = 0.;
                if a == Act::ClearFilter {
                    self.catalog.query.clear();
                    self.set(0, "", w, cx)
                }
            }
            Act::ByMap(map) => {
                let c = &mut self.catalog;
                c.map = (c.map.as_ref() != Some(&map)).then_some(map);
                c.folder = None;
                c.offset = 0.
            }
            Act::ByFolder(i) => {
                let c = &mut self.catalog;
                c.folder = (c.folder != Some(i)).then_some(i);
                c.map = None;
                c.offset = 0.
            }
            Act::RemoveFolder(i) if !self.catalog.scanning && i < self.settings.folders.len() => {
                let mut s = self.settings.clone();
                s.folders.remove(i);
                if self.save_settings(s) {
                    self.catalog.folder = None;
                    self.catalog.offset = 0.;
                    self.refresh()
                }
            }
            Act::AddFolder if !self.catalog.scanning => {
                self.stage = Some("请选择录像目录".into());
                let tx = self.tx.clone();
                std::thread::spawn(move || {
                    let choice = rfd::FileDialog::new()
                        .set_title("选择存放 Demo 或压缩包的文件夹")
                        .pick_folder();
                    let _ = tx.send(Msg::Folder(choice));
                });
            }
            Act::Sort => self.menu(Menu::Sort, at),
            Act::Refresh => self.refresh(),
            Act::Open(i) => self.open_demo(i),
            Act::Order(i) => {
                let mut s = self.settings.clone();
                s.order = i;
                self.save_settings(s);
                self.catalog.offset = 0.
            }
            Act::Grid(is_grid) => {
                let mut s = self.settings.clone();
                s.list_view = !is_grid;
                self.save_settings(s);
                self.catalog.offset = 0.
            }
            Act::Manage(i) if !self.catalog.scanning => self.menu(Menu::Demo(i), at),
            Act::Wipe(mode, i) if !self.catalog.scanning => {
                let demos = if mode == DeleteMode::All {
                    self.catalog.demos.clone()
                } else if let Some(d) = self.catalog.demos.get(i) {
                    vec![d.clone()]
                } else {
                    return;
                };
                let store = self.store.clone();
                let tx = self.tx.clone();
                self.stage = Some("正在核对文件…".into());
                std::thread::spawn(move || {
                    let _ = tx.send(Msg::Safety(Review::create(&store, mode, &demos)));
                });
            }
            _ => {}
        }
    }
    fn progress(&self, b: &mut Board, r: Box2) {
        b.tint(r, EDGE, 1.);
        let t = (self.launch.elapsed().as_secs_f32() / 1.45).fract();
        let bar = r.local((t * 1.42 - 0.42) * r.w, 0., r.w * 0.42, r.h);
        b.tint(r.intersect(bar), op(MINT, 255), 1.);
    }
    fn welcome(&self, b: &mut Board) {
        let w = b.w;
        let mid = b.h / 2. - 28.;
        let x = w / 2.;
        b.photo(rect(x - 233., mid - 185., 466., 169.), "icons/film.svg", 0.);
        let label = self.opening.as_deref().unwrap_or("从一份 Demo 开始");
        b.txt(
            rect(x - 268., mid + 7., 536., 39.),
            label.to_owned(),
            26.,
            650.,
            INK,
            0,
        );
        if self.opening.is_some() {
            let text = if self.stop.load(Ordering::Relaxed) {
                "正在取消…"
            } else {
                self.stage.as_deref().unwrap_or("正在解析 Demo")
            };
            b.body(rect(x - 162., mid + 62., 264., 23.), text.to_string(), DIM);
            b.btn(
                rect(x + 136., mid + 59., 28., 28.),
                Act::CancelOpen,
                "x",
                14.,
                DIM,
                "取消解析",
            );
            self.progress(b, rect(x - 162., mid + 94., 324., 4.));
        } else {
            b.txt(
                rect(x - 255., mid + 56., 510., 26.),
                "自动扫描文件夹中的 DEM 录像和 ZIP、7Z、RAR 压缩包。",
                14.,
                400.,
                DIM,
                0,
            );
            b.button(
                rect(x - 79., mid + 112., 158., 42.),
                Act::AddFolder,
                "选择文件夹",
                "plus",
                true,
            );
            b.btn(
                rect(w - 58., b.h - 50., 32., 32.),
                Act::Wipe(DeleteMode::All, 0),
                "eraser",
                17.,
                DIM,
                "清空全部缓存",
            );
        }
        b.tint(rect(x - 190., b.h - 32., 6., 6.), op(MINT, 255), 3.);
        b.txt(
            rect(x - 174., b.h - 41., 385., 24.),
            "本地录制    HLAE · 600 FPS · HEVC AMF · QP 12 · MP4 + WAV",
            12.,
            440.,
            DIM,
            -1,
        )
    }
    pub(super) fn home(&mut self, b: &mut Board, head: f32) {
        if self.settings.folders.is_empty() || self.opening.is_some() {
            self.catalog.covers.clear();
            self.welcome(b);
            return;
        }
        let w = b.w;
        let h = b.h;
        let small = w <= 970.;
        let nav = (w * 0.18).clamp(194., 292.);
        let gap = if small {
            20.
        } else {
            (w * 0.03).clamp(22., 54.)
        };
        let pad = (w * 0.015).clamp(16., 28.);
        let c = &mut self.catalog;
        c.nav_width = nav;
        let folder = c
            .folder
            .and_then(|i| self.settings.folders.get(i))
            .map(|f| f.path.as_path());
        let visible = library::filtered(
            &c.demos,
            &c.query,
            c.map.as_deref(),
            folder,
            self.settings.order,
        );
        let mut maps = BTreeMap::new();
        for d in &c.demos {
            if d.member.is_some() && !d.map.is_empty() {
                *maps.entry(String::new()).or_insert(0usize) += 1;
            }
            *maps.entry(d.map.clone()).or_insert(0usize) += 1
        }
        let mut maps: Vec<_> = maps.into_iter().collect();
        maps.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        let left = rect(0., 0., nav, h);
        b.backdrop(rect(nav, 0., w - nav, h));
        b.tint(left, if b.mica { 0xbfcce806 } else { op(PANEL, 255) }, 0.);
        b.grad(left, 160., 0xffffff04, 0xffffff00);
        b.tint(rect(nav - 1., 10., 1., h - 20.), 0xdbddec14, 0.);
        b.brand(rect(pad, 0., 26., head), 26.);
        let mut next = pad + 37.;
        for letter in ["T", "A", "K", "E"] {
            let advance = b.measure(letter, 15., 770.);
            b.txt(
                rect(next, 0., advance + 2., head),
                letter,
                15.,
                770.,
                INK,
                -1,
            );
            next += advance + 1.8;
        }
        let sources = rect(0., head + 4., nav, h - head - 64.);
        let row_h = (h * 0.048).clamp(38., 48.);
        let section = (h * 0.0345).clamp(20., 36.) + 26.;
        let total = 43.
            + section * (if maps.is_empty() { 1. } else { 2. })
            + (maps.len() + self.settings.folders.len()) as f32 * (row_h + 2.);
        c.nav_max = (total - sources.h).max(0.);
        c.nav = c.nav.min(c.nav_max);
        b.layer(sources, |b| {
            let mut y = sources.y - c.nav + 1.;
            let item = |b: &mut Board,
                        row: Box2,
                        a: Act,
                        selected: bool,
                        title: String,
                        icon: &str,
                        map: Option<&str>,
                        count: Option<usize>,
                        hint: String| {
                if row.bottom() < sources.y || row.y > sources.bottom() {
                    return;
                }
                let color = if b.over(row) {
                    WHITE
                } else if selected {
                    LIGHT
                } else {
                    0xc5c9d6
                };
                if b.over(row) {
                    b.tint(row, FAINT, 0.)
                } else if selected {
                    b.tint(row, TINT, 0.)
                }
                if selected {
                    b.tint(rect(0., row.cy() - 8.5, 2., 17.), op(MINT, 255), 1.)
                }
                let iw = if let Some(m) = map {
                    b.photo(rect(pad, row.cy() - 12., 24., 24.), art::thumbnail(m), 4.);
                    24.
                } else {
                    b.icon(rect(pad, row.y, 18., row.h), icon, 18., color);
                    18.
                };
                b.txt(
                    row.local(pad + iw + 12., 0., nav - pad - iw - 57., row.h),
                    title,
                    if a == Act::All { 14. } else { 13. },
                    500.,
                    color,
                    -1,
                );
                if let Some(n) = count {
                    b.txt(
                        row.local(nav - pad - 36., 0., 36., row.h),
                        n.to_string(),
                        12.,
                        500.,
                        if selected { MINT } else { DIM },
                        1,
                    )
                }
                b.zone(row, a, hint)
            };
            item(
                b,
                rect(0., y, nav, 41.),
                Act::All,
                c.folder.is_none() && c.map.is_none(),
                "全部录像".into(),
                "layers-3",
                None,
                Some(c.demos.len()),
                String::new(),
            );
            y += 43.;
            if !maps.is_empty() {
                y += section;
                b.txt(rect(pad, y - 26., 140., 18.), "地图", 12., 530., DIM, -1);
                for (m, n) in &maps {
                    item(
                        b,
                        rect(0., y, nav, row_h),
                        Act::ByMap(m.clone()),
                        c.map.as_ref() == Some(m),
                        library::title(m),
                        "map",
                        if m.is_empty() { None } else { Some(m) },
                        Some(*n),
                        m.clone(),
                    );
                    y += row_h + 2.;
                }
            }
            y += section;
            b.txt(
                rect(pad, y - 26., 140., 18.),
                "扫描目录",
                12.,
                530.,
                DIM,
                -1,
            );
            for (i, f) in self.settings.folders.iter().enumerate() {
                let name = f
                    .path
                    .file_name()
                    .unwrap_or(f.path.as_os_str())
                    .to_string_lossy()
                    .into_owned();
                let path = f.path.display().to_string();
                item(
                    b,
                    rect(0., y, nav, row_h),
                    Act::ByFolder(i),
                    c.folder == Some(i),
                    name,
                    "folder-open",
                    None,
                    None,
                    path.clone(),
                );
                if c.warnings.contains(&path) {
                    b.icon(rect(nav - 55., y, 15., row_h), "circle-alert", 13., RED)
                }
                b.btn(
                    rect(nav - 34., y + (row_h - 28.) / 2., 26., 28.),
                    if c.scanning {
                        Act::None
                    } else {
                        Act::RemoveFolder(i)
                    },
                    "x",
                    14.,
                    DIM,
                    "移出扫描目录",
                );
                y += row_h + 2.;
            }
        });
        b.scrollbar(sources, c.nav, c.nav_max);
        let add = rect(pad, h - 55., nav - 2. * pad, 44.);
        b.tint(rect(pad, h - 56., nav - 2. * pad, 1.), EDGE, 0.);
        let col = if b.over(add) {
            WHITE
        } else if c.scanning {
            DIM
        } else {
            MINT
        };
        b.icon(add.local(0., 4., 18., 44.), "plus", 18., col);
        b.txt(
            add.local(28., 4., add.w - 28., 44.),
            "添加文件夹",
            13.,
            600.,
            col,
            -1,
        );
        b.zone(add, Act::AddFolder, "");
        let x = nav + gap;
        let width = w - nav - 2. * gap;
        let right = w
            - (w * 0.037).clamp(32., 42.) * 3.
            - if small {
                6.
            } else {
                (w * 0.012).clamp(10., 24.)
            };
        let tg = if small {
            4.
        } else {
            (w * 0.0072).clamp(4., 12.)
        };
        let y = (head - 32.) / 2.;
        b.btn(
            rect(right - 32., y, 32., 32.),
            if c.scanning {
                Act::None
            } else {
                Act::Wipe(DeleteMode::All, 0)
            },
            "eraser",
            17.,
            0xc4c6d4,
            "清空全部缓存",
        );
        b.btn(
            rect(right - 64. - tg, y, 32., 32.),
            if c.scanning { Act::None } else { Act::Refresh },
            "refresh-cw",
            17.,
            0xc4c6d4,
            "刷新",
        );
        let available = right - x - 64. - tg * 3.;
        let sw = if small {
            (available - 267.).clamp(124., 176.)
        } else {
            (w * 0.2).clamp(176., 374.).min(available - 319.).max(155.)
        };
        let search = rect(right - 64. - 2. * tg - sw, y, sw, 32.);
        let active = self.editing == Some(0);
        if active {
            b.tint(search, 0x090b1066, 0.)
        }
        b.tint(
            search.local(
                0.,
                if active { 30. } else { 31. },
                sw,
                if active { 2. } else { 1. },
            ),
            if active { op(MINT, 255) } else { EDGE },
            0.,
        );
        b.icon(search.local(4., 0., 17., 32.), "search", 17., DIM);
        let kbd = !small && c.query.is_empty() && sw > 191.;
        let field = search.local(
            if small { 24. } else { 30. },
            3.,
            sw - if kbd {
                82.
            } else if small {
                25.
            } else {
                34.
            },
            26.,
        );
        let field_size = if small { 12. } else { 13. };
        // GPUI's default placeholder multiplies the muted colour by 0.5.
        // Our search hint uses the same contrast as the library labels.
        if c.query.is_empty() && !active {
            b.txt(field, "地图、日期或文件名", field_size, 470., 0xa0a4b2, -1)
        }
        b.field(field, &self.fields[0], field_size, INK);
        b.zone(field, Act::Field(0), "");
        if kbd {
            let key = rect(search.right() - 45., y + 6., 41., 20.);
            b.tint(key, 0xffffff0d, 5.);
            b.txt(key, "Ctrl F", 11., 500., DIM, 0)
        }
        let list_x = search.x - tg - 32. - if small { 0. } else { (w * 0.01).min(24.) };
        let grid_x = list_x - if small { 32. } else { 36. };
        for (vx, grid, icon, tip) in [
            (grid_x, true, "layout-grid", "网格视图"),
            (list_x, false, "list", "列表视图"),
        ] {
            let on = grid != self.settings.list_view;
            b.btn(
                rect(vx, y, 32., 32.),
                Act::Grid(grid),
                icon,
                17.,
                if on { MINT } else { DIM },
                tip,
            );
            if on {
                b.fill(rect(vx, y + 30.5, 32., 1.5), MINT)
            }
        }
        let sort_w = if small { 89. } else { 106. };
        let sr = rect(grid_x - tg - sort_w, y, sort_w, 32.);
        if b.over(sr) {
            b.tint(sr, 0xffffff09, 3.)
        }
        b.icon(
            sr.local(5., 0., 16., 32.),
            "arrow-down-wide-narrow",
            16.,
            DIM,
        );
        b.txt(
            sr.local(if small { 24. } else { 29. }, 0., 56., 32.),
            SORT[self.settings.order.min(3)],
            if small { 12. } else { 13. },
            490.,
            0xc0c5d2,
            -1,
        );
        b.icon(sr.local(sr.w - 19., 0., 16., 32.), "caret", 8., DIM);
        b.zone(sr, Act::Sort, "排列顺序");
        let title = folder
            .and_then(Path::file_name)
            .map(|n| n.to_string_lossy().into_owned())
            .or_else(|| c.map.as_deref().map(library::title))
            .unwrap_or_else(|| "全部录像".into());
        let sz = (w * 0.0136).clamp(16., 19.);
        let tw = (b.measure(&title, sz, 610.) + 2.)
            .min(sr.x - x - 30.)
            .max(36.);
        b.txt(rect(x, 0., tw, head), title, sz, 610., INK, -1);
        b.txt(
            rect(x + tw + if small { 3. } else { 8. }, 0., 34., head),
            visible.len().to_string(),
            13.,
            500.,
            DIM,
            -1,
        );
        if !c.warnings.is_empty() && sr.x - x - tw > 75. {
            let warning = rect(x + tw + 38., 0., 22., head);
            b.icon(warning, "circle-alert", 15., 0xeab26e);
            b.zone(
                warning,
                Act::Swallow,
                c.warnings
                    .iter()
                    .take(4)
                    .cloned()
                    .collect::<Vec<_>>()
                    .join(" · "),
            );
        }
        let area = rect(x, head + 10., width, h - head - 10.);
        let few = visible.len() <= 2;
        let list = self.settings.list_view;
        let grid_w = if few {
            (area.w - 4.).min(1044.)
        } else {
            area.w - 4.
        };
        let gutter = (w * 0.016).clamp(16., 28.);
        let base = if few { (grid_w * 0.44).min(416.) } else { 270. };
        let cols = if list {
            1
        } else {
            ((grid_w + gutter) / (base + gutter)).floor().max(1.) as usize
        };
        let cw = if list {
            width
        } else {
            (grid_w + gutter) / cols as f32 - gutter
        };
        let row_h = if list {
            if small { 55. } else { 68. }
        } else {
            (cw / 1.88).max(176.)
        };
        let stride = if list { row_h } else { row_h + gutter };
        let header = if list && !visible.is_empty() { 38. } else { 2. };
        let rows = visible.len().div_ceil(cols);
        c.max =
            (rows as f32 * stride + header + 9. - area.h - if list { 0. } else { gutter }).max(0.);
        c.offset = c.offset.min(c.max);
        let content = area.local(0., header, area.w, area.h - header);
        if list && !visible.is_empty() {
            Self::line(b, rect(x, area.y, width, header), None, 0, false, small)
        }
        let now = Instant::now();
        b.layer(content, |b| {
            let start = (c.offset / stride).floor().max(0.) as usize * cols;
            for (place, &i) in visible.iter().enumerate().skip(start) {
                let top = content.y + (place / cols) as f32 * stride - c.offset;
                if top > area.bottom() {
                    break;
                }
                let left = if list {
                    x
                } else {
                    x + 2. + (place % cols) as f32 * (cw + gutter)
                };
                let r = rect(left, top, cw, row_h);
                let d = &c.demos[i];
                if list {
                    Self::line(b, r, Some(d), i, c.scanning, small)
                } else {
                    // The whole card, including its menu button, owns one
                    // transition. Sorting or rescanning cannot transfer it.
                    let over = b.over(r);
                    let zoom = if let Some((_, z)) =
                        c.covers.iter_mut().find(|(item, _)| item.matches(d))
                    {
                        z.update(now, over);
                        z.value
                    } else {
                        if over {
                            c.covers.push((d.clone(), motion::Zoom::enter(now)));
                        }
                        0.
                    };
                    Self::tile(b, r, d, i, c.scanning, zoom)
                }
            }
        });
        c.covers
            .retain(|(_, z)| z.sampled == now && (z.value > 0. || z.moving()));
        if visible.is_empty() && !c.scanning {
            let y = area.y + (h * 0.12).min(96.);
            b.icon(
                rect(x, y, width, 34.),
                if c.query.is_empty() { "film" } else { "search" },
                32.,
                0x82889f,
            );
            let text = if !c.query.is_empty() {
                "未找到匹配的录像"
            } else if !c.warnings.is_empty() {
                "有目录或压缩包无法读取"
            } else if folder.is_some() {
                "此目录没有录像"
            } else {
                "文件夹中暂无 Demo"
            };
            b.center(rect(x, y + 45., width, 22.), text, DIM);
            if !c.query.is_empty() || c.folder.is_some() || c.map.is_some() {
                let r = rect(x + width / 2. - 55., y + 77., 110., 33.);
                b.center(r, "清除筛选", MINT);
                b.zone(r, Act::ClearFilter, "")
            }
        }
        b.scrollbar(area, c.offset, c.max);
        if c.scanning {
            self.progress(b, rect(x, head, width, 2.))
        }
    }
    fn tile(b: &mut Board, r: Box2, d: &Demo, i: usize, scanning: bool, zoom: f32) {
        let path = art::thumbnail(&d.map);
        let inset = (r.w * 0.044).clamp(15., 22.);
        let hover = b.over(r);
        b.thumbnail(r, path, zoom);
        let time = match &d.member {
            Some(m) => {
                let kind = take::archive::kind(&d.path).unwrap_or_default();
                if m.encrypted {
                    format!("{kind} · 已加密")
                } else if d.seconds > 0. {
                    format!("{kind} · {}", stamp(d.seconds))
                } else {
                    format!("{kind} · {:.0} MB", m.size as f64 / 1048576.)
                }
            }
            None if d.seconds > 0. => stamp(d.seconds),
            _ => "时长未知".into(),
        };
        b.shadow(
            r.local(inset, inset - 4., 124., 20.),
            time,
            13.,
            550.,
            WHITE,
            -1,
        );
        let f = (r.w * 0.038).clamp(15., 18.);
        let label = library::title(&d.map);
        let tw = (b.measure(&label, f, 640.) + 2.).min(r.w - 2. * inset - 159.);
        let y = r.h - inset - 47.;
        b.shadow(r.local(inset, y, tw, 25.), label, f, 640., WHITE, -1);
        let left = inset + tw + (r.w * 0.027).clamp(8., 13.);
        b.shadow(
            r.local(left, y + 2., r.w - left - inset - 21., 24.),
            d.stamp.clone(),
            (r.w * 0.0288).clamp(11.5, 13.),
            460.,
            0xdfe5ef,
            -1,
        );
        b.txt(
            r.local(inset, r.h - inset - 20., r.w - 2. * inset - 26., 20.),
            d.label(),
            (r.w * 0.029).clamp(12., 13.5),
            450.,
            0xcbd1dd,
            -1,
        );
        b.icon(
            r.local(r.w - inset - 21., y, 21., 48.),
            "play",
            (r.w * 0.04).clamp(17., 22.),
            if hover { MINT } else { 0xf5fbff },
        );
        b.zone(r, Act::Open(i), d.location());
        b.btn(
            r.local(r.w - inset - 25., inset - 10., 32., 30.),
            if scanning { Act::None } else { Act::Manage(i) },
            "ellipsis",
            18.,
            WHITE,
            "管理 Demo",
        )
    }
    fn line(b: &mut Board, r: Box2, d: Option<&Demo>, idx: usize, scanning: bool, small: bool) {
        let (thumb, dt, duration, more) = if small {
            (61., 131., 51., 17.)
        } else {
            (82., 155., 63., 28.)
        };
        let gap = (b.w * 0.011).clamp(10., 22.);
        let left = (r.w - 24. - 5. * gap - thumb - dt - duration - more).max(0.);
        let file = left / 1.6;
        let map = left - file;
        let map_x = 12. + thumb + gap * 2. + file;
        let date_x = map_x + map + gap;
        let time_x = date_x + dt + gap;
        if let Some(d) = d {
            if b.over(r) {
                b.tint(r, FAINT, 0.)
            }
            b.photo(
                r.local(12., 10., thumb, r.h - 20.),
                art::thumbnail(&d.map),
                2.,
            );
            b.txt(
                r.local(12. + thumb + gap, 0., file, r.h),
                d.label(),
                14.,
                610.,
                INK,
                -1,
            );
            b.body(
                r.local(map_x, 0., map, r.h),
                library::title(&d.map),
                0xc7c9d5,
            );
            b.txt(
                r.local(date_x, 0., dt, r.h),
                d.stamp.clone(),
                if small { 12. } else { 13. },
                490.,
                DIM,
                -1,
            );
            b.body(
                r.local(time_x, 0., duration, r.h),
                if d.seconds > 0. {
                    stamp(d.seconds)
                } else {
                    "—".into()
                },
                INK,
            );
            b.zone(r, Act::Open(idx), d.location());
            b.btn(
                r.local(r.w - 39., (r.h - 30.) / 2., 30., 30.),
                if scanning {
                    Act::None
                } else {
                    Act::Manage(idx)
                },
                "ellipsis",
                18.,
                DIM,
                "管理 Demo",
            );
        } else {
            for (x, s) in [
                (12., "文件名"),
                (map_x, "地图"),
                (date_x, "日期"),
                (time_x, "时长"),
            ] {
                b.txt(r.local(x, 0., 68., r.h), s, 12., 480., DIM, -1)
            }
        }
        b.tint(r.local(0., r.h - 1., r.w, 1.), 0xe1ebff0c, 0.)
    }
    pub(super) fn home_popup(&self, b: &mut Board) {
        let Some(p) = self.popup.as_ref() else { return };
        match p.menu {
            Menu::Sort => {
                let r = p.at.local(0., p.at.h + 5., 135., 150.);
                b.pop(r);
                b.zone(r, Act::Swallow, "");
                for (i, title) in SORT.iter().enumerate() {
                    b.option(
                        r.local(4., 5. + i as f32 * 35., 127., 35.),
                        Act::Order(i),
                        *title,
                        "",
                        i == self.settings.order,
                        INK,
                    )
                }
            }
            Menu::Demo(i) => {
                let Some(d) = self.catalog.demos.get(i) else {
                    return;
                };
                let archived = d.member.is_some();
                let height = if archived { 47. } else { 84. };
                let r = rect(
                    (p.at.right() - 191.).clamp(9., b.w - 200.),
                    p.at.bottom().min(b.h - height - 11.),
                    191.,
                    height,
                );
                b.pop(r);
                b.zone(r, Act::Swallow, "");
                b.option(
                    r.local(4., 5., 183., 37.),
                    Act::Wipe(DeleteMode::Clear, i),
                    "清空此 Demo 缓存",
                    "eraser",
                    false,
                    INK,
                );
                if archived {
                    return;
                }
                b.option(
                    r.local(4., 42., 183., 37.),
                    Act::Wipe(DeleteMode::Erase, i),
                    "永久删除 Demo",
                    "trash-2",
                    false,
                    RED,
                )
            }
            _ => {}
        }
    }
    pub(super) fn confirm_ui(b: &mut Board, t: &Review) {
        b.zone(b.clip, Act::Dismiss, "");
        let r = b.clip.centered(518., 322.);
        b.pop(r);
        b.zone(r, Act::Swallow, "");
        let erase = t.mode == DeleteMode::Erase;
        let all = t.mode == DeleteMode::All;
        let title = if all {
            "清空全部 Demo 缓存？"
        } else if erase {
            "永久删除这份 Demo？"
        } else {
            "清空此 Demo 的缓存？"
        };
        b.icon(
            r.local(22., 14., 22., 32.),
            if erase { "trash-2" } else { "eraser" },
            18.,
            if erase { RED } else { MINT },
        );
        b.txt(r.local(53., 14., 408., 32.), title, 16., 630., INK, -1);
        b.btn(
            r.local(r.w - 44., 14., 30., 30.),
            Act::Dismiss,
            "x",
            17.,
            DIM,
            "关闭",
        );
        let name = if all {
            format!("扫描到的 Demo    {}", t.count())
        } else {
            t.label()
        };
        let desc = r.local(24., 57., 470., 28.);
        b.body(desc, name.clone(), INK);
        b.zone(desc, Act::Swallow, name);
        let lines = if all {
            [
                "将清空所有 Demo 的解析数据、选段、视角和录制记录。",
                "当前筛选范围外的项目也会清空。",
            ]
        } else {
            [
                "将清空解析数据、选段、视角和录制记录。",
                "同一份 Demo 的副本共享这些记录。",
            ]
        };
        for (i, s) in lines.iter().enumerate() {
            b.body(r.local(24., 92. + i as f32 * 22., 470., 22.), *s, DIM)
        }
        b.body(
            r.local(24., 144., 470., 23.),
            if t.archive_member() {
                "此操作只清理该录像的本地记录。".to_string()
            } else {
                format!(
                    "将删除的同名附属文件    {}    (.dem.info / .dem.vdm)",
                    t.sidecars()
                )
            },
            INK,
        );
        b.body(
            r.local(24., 181., 470., 24.),
            if erase {
                "将一并删除 Demo 原文件，不进回收站，无法撤销。"
            } else {
                "保留录像原件和压缩包，下次打开时重新解析。"
            },
            if erase { RED } else { MINT },
        );
        b.body(
            r.local(24., 207., 470., 23.),
            "已录制的视频和音频会保留。",
            DIM,
        );
        b.button(
            r.local(280., 261., 88., 36.),
            Act::Dismiss,
            "取消",
            "",
            false,
        );
        let yes = r.local(378., 261., 116., 36.);
        b.tint(yes, op(if erase { RED } else { MINT }, 255), 5.);
        b.center(
            yes,
            if erase {
                "永久删除"
            } else {
                "清空缓存"
            },
            DARK,
        );
        b.zone(yes, Act::Confirm, "")
    }
}
