use super::*;
pub(super) struct Layout {
    pub top: f32,
    pub side: f32,
    pub scene: Box2,
    pub map: Box2,
    pub middle: Box2,
    pub pad: f32,
    pub ruler: Box2,
    pub nav: Box2,
    pub cut: Box2,
    pub sections: Vec<rail::Section>,
    pub label_h: f32,
    pub half: f32,
    pub lane: f32,
    pub rows: usize,
}
impl Layout {
    pub fn new(r: &Session, w: f32, h: f32) -> Self {
        let top = (h * 0.05).clamp(38., 50.);
        let pad = (w * 0.015).clamp(16., 28.);
        let side = if r.big {
            (w * 0.18).clamp(224., (h * 0.24).clamp(345., 515.))
        } else {
            (w * 0.25 + 10.).clamp(230., (h * 0.34).clamp(474., 672.))
        };
        let control = if h <= 730. {
            32.
        } else if h >= 900. && w >= 1450. {
            36.
        } else {
            34.
        };
        let inset = if h <= 655. {
            6.
        } else if h <= 730. {
            9.
        } else {
            10.
        };
        let navh = if h <= 675. {
            38.
        } else {
            (h * 0.0535).clamp(40., 54.)
        };
        let gap = if h <= 655. {
            3.
        } else if h <= 745. {
            6.
        } else {
            8.
        };
        let half = (14. + h * 0.036).clamp(37., 60.).round();
        let lane = (half * 0.3).round().max(13.);
        let label_h = (17. + h * 0.015).min(35.).round();
        let sections = rail::sections(r.tl(), r.view, w - pad * 2.);
        let rows = sections.iter().map(|s| s.row).max().unwrap_or(0) + 1;
        let rh = if r.big {
            0.
        } else {
            label_h * rows as f32 + 2. * half + if half < 40. { 22. } else { 26. }
        };
        let cut = rect(pad, h - control - inset, w - pad * 2., control);
        let ruler = rect(
            pad,
            cut.y - inset - rh - if r.big { 0. } else { gap },
            w - 2. * pad,
            rh,
        );
        let nav = rect(pad, ruler.y - navh, ruler.w, navh);
        let scene = rect(0., 0., w, nav.y);
        let middle = rect(side, 0., w - side * 2., scene.h);
        let d = middle.w.min(scene.h - top);
        let map = middle.centered(d, d).shift(0., top * 0.5);
        Self {
            top,
            side,
            scene,
            map,
            middle,
            pad,
            ruler,
            nav,
            cut,
            sections,
            label_h,
            half,
            lane,
            rows,
        }
    }
    pub fn scene(&self, b: &mut Board, r: &Session) {
        let v = self.scene;
        let west = r.home_side();
        let wash = |c| if c == CT { 0x233668cc } else { 0x5b3c1ccc };
        b.tint(v, if b.mica { 0x0b0c0f4d } else { 0x191a1dff }, 0.);
        b.grad(
            rect(0., 0., v.w / 2., v.h),
            90.,
            wash(west),
            wash(west) & 0xffffff00,
        );
        b.grad(
            rect(v.w / 2., 0., v.w / 2., v.h),
            270.,
            wash(5 - west),
            wash(5 - west) & 0xffffff00,
        );
        let players = r.members();
        roster::banks(b, r, v, self.side, self.top, &players);
        radar::render(b, r, self.map, &players);
        self.header(b, r);
        feed::render(b, r, self.middle, self.top);
        let empty = !players.is_empty() && players.iter().all(|p| !p.alive());
        let visible = players.iter().any(|p| p.alive() && p.pos.is_some());
        let last = r
            .rows()
            .is_some_and(|rd| rd.position_tick(r.tick, r.round().end, r.tl().rate) != r.tick);
        let field = self.middle;
        if !art::has(&format!("radars/{}.png", r.tl().map)) {
            let info = field.local(12., field.h - 42., 128., 30.);
            b.tint(info, op(POPUP, 255), 8.);
            b.center(info, "无底图 · 相对位置", DIM);
        }
        if empty || last && visible {
            let info = field.local(field.w - 140., field.h - 39., 128., 29.);
            b.pop(info);
            b.txt(
                info,
                if empty {
                    "场上已无存活玩家"
                } else {
                    "显示最后记录的位置"
                },
                12.,
                470.,
                0xd9e0f1,
                0,
            );
        } else if !visible {
            if let Some((_, err)) = &r.failed {
                let retry = self.map.centered(188., 34.);
                b.pop(retry);
                b.center(retry, "回合加载失败，点击重试", RED);
                b.zone(retry, Act::ReloadRound, err)
            } else {
                let label = match r.rows() {
                    None => "正在加载回合轨迹…",
                    Some(rd) if rd.tracks.is_empty() => "本回合没有可用坐标",
                    Some(_) => "当前时刻没有位置数据",
                };
                let status = self.map.centered(b.measure(label, 13., 540.) + 24., 32.);
                b.pop(status);
                b.center(status, label, DIM)
            }
        }
    }
    fn header(&self, b: &mut Board, r: &Session) {
        let (w, h, pad) = (b.w, self.top, self.pad);
        let home = rect(pad - 7., 0., 36., h);
        b.brand(home, 24.);
        b.zone(home, Act::Home, "返回首页");
        let dense = w <= 1080.;
        let sx = home.right() + if dense { 7. } else { 12. };
        b.txt(
            rect(sx, 0., 58., h),
            "默认视角",
            if dense { 12. } else { 13. },
            500.,
            DIM,
            -1,
        );
        let x = sx + if dense { 51. } else { 58. };
        let rname = rect(x, h / 2. - 16., self.side - 12. - x, 32.);
        let player = &r.project.player;
        let name = r.tl().player(player).map_or("—", |p| p.name.as_str());
        if b.over(rname) {
            b.tint(rname, FAINT, 4.)
        }
        b.txt(
            rname.local(8., 0., rname.w - 31., rname.h),
            name.to_owned(),
            if dense { 13. } else { 14. },
            440.,
            side(r.round().side(player)),
            -1,
        );
        b.icon(rname.local(rname.w - 18., 0., 12., 32.), "caret", 8., DIM);
        b.zone(rname, Act::Lineup, format!("默认视角 · {name}"));
        let (phase, fc) = if r.tick < r.round().freeze {
            ("准备阶段", BLUE)
        } else if r.tick >= r.round().end {
            ("回合结束", DIM)
        } else {
            ("进行中", 0x66deb6)
        };
        let title = format!("第 {} 回合", r.round().n);
        let tw = b.measure(&title, 14., 650.) + 2.;
        let left = self.middle.x + if self.middle.w < 445. { 10. } else { pad };
        b.txt(rect(left, 0., tw, h), title, 14., 650., INK, -1);
        let mut x = left + tw + 8.;
        if self.middle.w >= 445. {
            b.tint(rect(x, h / 2. - 3., 6., 6.), op(fc, 255), 3.);
            let phasew = b.measure(phase, 12., 440.) + 1.;
            b.txt(rect(x + 13., 0., phasew, h), phase, 12., 440., 0xb5bbca, -1);
            x += 13. + phasew + 13.;
        }
        let wctrl = 3. * (0.037 * w).clamp(32., 42.);
        let gap = if w <= 1100. { 29. } else { 36. };
        let last = w - wctrl - if w <= 1100. { 4. } else { 12. };
        let controls = last - 4. * gap;
        let available = if self.middle.w < 352. {
            0.
        } else {
            (self.middle.right().min(controls) - x - 8.).max(0.)
        };
        let details = format!(
            "{} · {} 回合 · {}",
            library::title(&r.tl().map),
            r.tl().rounds.len(),
            stamp(r.tl().ticks as f64 / r.tl().rate)
        );
        let len = b.measure(&details, 12., 460.) + 3.;
        let cache = if r.data.cached { 20. } else { 0. };
        let file_w = b.measure(&r.demo.entry.file, 12., 520.) + 3.;
        let show = self.middle.w >= 620. && available >= len + cache + 40.;
        let fw = if show {
            (available - len - 7. - cache).min(file_w)
        } else {
            (available - cache).min(file_w)
        };
        b.txt(
            rect(x, 0., fw, h),
            r.demo.entry.file.clone(),
            12.,
            520.,
            DIM,
            -1,
        );
        if show {
            b.txt(
                rect(x + fw + 7., 0., len, h),
                details.clone(),
                12.,
                460.,
                DIM,
                -1,
            )
        }
        b.zone(
            rect(x, 0., available, h),
            Act::Move,
            format!("{} · {details}", r.demo.entry.location()),
        );
        if r.data.cached && available > 35. {
            let cached = rect(x + fw + 5. + if show { len + 7. } else { 0. }, 0., 15., h);
            b.icon(cached, "check", 13., 0x75ddb1);
            b.zone(
                cached,
                Act::Move,
                format!("已使用缓存 · {} Tick/s", r.tl().rate),
            );
        }
        let items = [
            (Act::Help, "keyboard", 19., "快捷键"),
            (Act::Symbols, "list-tree", 17., "地图图例"),
            (
                Act::Names,
                "id-card",
                18.,
                if r.names {
                    "隐藏玩家名称"
                } else {
                    "显示玩家名称"
                },
            ),
            (
                Act::BigMap,
                if r.big { "minimize" } else { "maximize" },
                17.,
                if r.big {
                    "还原地图"
                } else {
                    "放大地图"
                },
            ),
        ];
        for (i, (a, ico, sz, label)) in items.into_iter().enumerate() {
            let col = if a == Act::Names && r.names {
                MINT
            } else {
                0xc6c9d7
            };
            b.btn(
                rect(
                    controls + gap * i as f32,
                    h / 2. - 16.,
                    if gap < 32. { 28. } else { 32. },
                    32.,
                ),
                a,
                ico,
                sz,
                col,
                label,
            )
        }
    }
}
