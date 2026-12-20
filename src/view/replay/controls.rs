use super::*;
use deck::Layout;

// Keep each glyph on the same center even if the active Windows font has
// proportional digits. Right alignment reserves the extra minute digit in
// matches longer than 99:59 without changing the surrounding controls.
fn time_part(b: &mut Board, area: Box2, text: &str, size: f32, weight: f32, color: u32) {
    let mut end = area.right();
    for ch in text.chars().rev() {
        let advance = motion::advance(size, ch.is_ascii_digit());
        end -= advance;
        b.txt(
            rect(end - 2., area.y, advance + 4., area.h),
            ch.to_string(),
            size,
            weight,
            color,
            0,
        );
    }
}

impl Layout {
    pub fn transport(&self, b: &mut Board, r: &Session) {
        let nav = self.nav;
        let y = nav.cy() - 16.;
        let w = b.w;
        let small = w <= 1050.;
        let spacing = if small { 27. } else { 34. };
        let icon = if small { 27. } else { 31. };
        let left = nav.x - 6.;
        let lens = rect(left + spacing, y, 76., 32.);
        let i = r.idx();
        b.btn(
            rect(left, y, icon, 32.),
            if i > 0 { Act::BackRound } else { Act::None },
            "chevron-left",
            17.,
            DIM,
            "上一回合",
        );
        b.center(
            lens,
            format!("第 {} 回合", r.round().n),
            if b.over(lens) { MINT } else { INK },
        );
        b.zone(lens, Act::Rounds, "跳转到回合");
        b.btn(
            rect(lens.right() + if small { 0. } else { 3. }, y, icon, 32.),
            if i + 1 < r.tl().rounds.len() {
                Act::NextRound
            } else {
                Act::None
            },
            "chevron-right",
            17.,
            DIM,
            "下一回合",
        );
        let mut x = lens.right()
            + spacing
            + if small {
                4.
            } else {
                (w * 0.013).clamp(6., 20.)
            };
        for (act, name, label, on) in [
            (Act::Filter(false), "user-round", "当前玩家", !r.all),
            (Act::Filter(true), "users-round", "全部玩家", r.all),
            (Act::Events, "scissors", "按事件选段", true),
        ] {
            b.btn(
                rect(x, y, icon, 32.),
                act,
                name,
                16.,
                if on { MINT } else { 0xbdc2d0 },
                label,
            );
            x += spacing;
        }
        if !r.view.contains(r.tick) {
            b.btn(
                rect(x, y, icon, 32.),
                Act::Center,
                "locate-fixed",
                18.,
                MINT,
                "定位播放头",
            );
        }
        x += spacing;
        let rate = SPEEDS[r.speed];
        let large = b.w >= 1450. && b.h >= 900.;
        let gap = if small {
            9.
        } else {
            (w * 0.014).clamp(12., 26.)
        };
        let t = r.tl().tick_time(r.tick);
        let (minutes, ms) = t.split_at(t.len() - 4);
        let sz = if small { 16. } else { 18. };
        let decimal = if small { 13. } else { 14. };
        let total = r.tl().tick_time(r.tl().ticks);
        let tw = motion::clock_width(sz, total.len() - 5);
        let dw = motion::clock_width(decimal, 3);
        let length = format!("/ {}", stamp(r.tl().ticks as f64 / r.tl().rate));
        let time_w = tw
            + dw
            + if w <= 940. {
                0.
            } else {
                9. + b.measure(&length, 13., 440.) + 1.
            };
        let speed_w = if small { 69. } else { 86. };
        let ps = if large {
            36.
        } else if b.h <= 655. {
            32.
        } else {
            34.
        };
        let space = if small { 3. } else { 6. };
        let play_w = 64. + space * 2. + ps;
        let start = ((w - play_w - time_w - speed_w - 2. * gap) / 2.).max(x + 2.);
        let pw = 32.;
        let mut pins = r
            .tl()
            .events
            .iter()
            .enumerate()
            .filter(|(_, e)| r.all || e.pin(&r.cut.player));
        let prev = pins
            .clone()
            .rev()
            .find(|(_, e)| e.tick < r.tick)
            .map_or(Act::None, |(i, _)| Act::Event(i));
        let next = pins
            .find(|(_, e)| e.tick > r.tick)
            .map_or(Act::None, |(i, _)| Act::Event(i));
        b.btn(
            rect(start, y, pw, 32.),
            prev,
            "skip-back",
            17.,
            0xbdc2d0,
            "上一个事件",
        );
        let play = rect(start + pw + space, y, ps, 32.).centered(ps, ps);
        b.tint(
            play,
            op(if b.over(play) { WHITE } else { 0xe4eff0 }, 255),
            ps / 2.,
        );
        b.icon(
            play.shift(if r.playing { 0. } else { 0.8 }, 0.),
            if r.playing { "pause" } else { "play" },
            17.,
            0x142320,
        );
        b.zone(
            play,
            Act::Play,
            if r.playing {
                "暂停    空格"
            } else {
                "播放    空格"
            },
        );
        b.btn(
            rect(start + play_w - pw, y, pw, 32.),
            next,
            "skip-forward",
            17.,
            0xbdc2d0,
            "下一个事件",
        );
        let pos = start + play_w + gap;
        time_part(b, rect(pos, y, tw, 32.), minutes, sz, 580., 0xf8f9fc);
        time_part(
            b,
            rect(pos + tw, y + 1.7, dw, 32.),
            ms,
            decimal,
            570.,
            0xbfc3d2,
        );
        if w > 940. {
            b.txt(
                rect(pos + tw + dw + 9., y, time_w - tw - dw - 8., 32.),
                length,
                13.,
                440.,
                DIM,
                -1,
            )
        }
        b.zone(
            rect(pos, y, time_w, 32.),
            Act::None,
            format!("{} Tick   ·   {} Tick/s", r.tick, r.tl().rate),
        );
        let speed = rect(pos + time_w + gap, y, speed_w, 32.);
        if b.over(speed) {
            b.tint(speed, FAINT, 3.)
        }
        if !small {
            b.icon(speed.local(7., 0., 15., 32.), "gauge", 15., DIM)
        }
        b.txt(
            speed.local(if small { 9. } else { 27. }, 0., 42., 32.),
            format!("{rate}×"),
            13.,
            440.,
            INK,
            -1,
        );
        b.icon(
            speed.local(speed.w - 19., 0., 14., 32.),
            "chevron-down",
            13.,
            DIM,
        );
        b.zone(speed, Act::Speed, "播放速度");
        if r.big {
            return;
        }
        let zw = if small { 27. } else { 33. };
        let zx = nav.right() - zw * 4.;
        let scale = r.view.scale(r.tl());
        for (j, (a, key, hint, enabled)) in [
            (Act::Zoom(-1), "zoom-out", "缩小    −", scale > 1.),
            (
                Act::Zoom(1),
                "zoom-in",
                "放大    +",
                r.view.span() > r.tl().rate * 0.5 + 0.00001,
            ),
            (Act::Fit, "scan", "放大至选段", r.valid()),
            (Act::Full, "move-horizontal", "还原为全场    0", scale > 1.),
        ]
        .into_iter()
        .enumerate()
        {
            b.btn(
                rect(zx + j as f32 * zw, y, zw - 1., 32.),
                if enabled { a } else { Act::None },
                key,
                17.,
                0xbdc2d0,
                hint,
            )
        }
        let divider = zx - (w * 0.01).clamp(8., 22.);
        b.tint(rect(divider, y + 7., 1., 18.), EDGE, 0.);
        let xgap = if small { 36. } else { 43. };
        if divider - 2. * xgap - 7. >= speed.right() {
            for (j, won, ico, hint, c) in [
                (2., true, "check", "我方获胜", 0x97f3bb),
                (1., false, "x", "对方获胜", 0xff8e93),
            ] {
                let n = r
                    .tl()
                    .rounds
                    .iter()
                    .filter(|n| n.won(&r.project.player) == Some(won))
                    .count();
                let slot = rect(divider - j * xgap - 7., y, xgap, 32.);
                b.icon(slot.local(0., 0., 15., 32.), ico, 15., c);
                b.txt(
                    slot.local(17., 0., 23., 32.),
                    n.to_string(),
                    if small { 12. } else { 13. },
                    640.,
                    c,
                    -1,
                );
                b.zone(slot, Act::None, hint)
            }
        }
    }
    pub fn cuts(
        &self,
        b: &mut Board,
        r: &Session,
        fields: &[Entity<InputState>],
        editing: Option<usize>,
    ) {
        let v = self.cut;
        let w = b.w;
        let h = v.h;
        let small = w <= 1100.;
        let tiny = w <= 978.;
        let queue_w = if w <= 1320. { 54. } else { 125. };
        let gap = if small {
            6.
        } else {
            (w * 0.007).clamp(6., 15.)
        };
        let unit_w = if tiny { 65. } else { 76. };
        let selector = v.local(0., 0., unit_w, h);
        if b.over(selector) {
            b.tint(selector, FAINT, 4.)
        }
        b.center(
            selector.local(0., 0., unit_w - 16., h),
            if r.ticks { "Tick" } else { "时间" },
            INK,
        );
        b.icon(selector.local(unit_w - 23., 0., 16., h), "caret", 8., DIM);
        b.zone(selector, Act::Scope, "时间 / Tick");
        let mut x = selector.right() + gap;
        for (j, start, label, ico, tip) in [
            (1, true, "开始", "panel-left-open", "设为入点    I"),
            (2, false, "结束", "panel-right-open", "设为出点    O"),
        ] {
            let width = if tiny {
                29.
            } else if small {
                55.
            } else {
                61.
            };
            let iw = if small {
                88.
            } else {
                (w * 0.0775).clamp(94., 114.)
            };
            let bounds = rect(x, v.y, width + iw, h);
            if editing == Some(j) {
                b.tint(bounds, 0x090b1066, 0.);
                b.fill(bounds.local(0., h - 1.5, bounds.w, 1.5), MINT)
            }
            let btn = bounds.local(0., 2., width, h - 4.);
            if b.over(btn) {
                b.tint(btn, 0x264240ff, 3.)
            }
            let c = if b.over(btn) { LIGHT } else { 0xb6dad7 };
            b.icon(
                btn.local(if small { 6. } else { 8. }, 0., 16., btn.h),
                ico,
                16.,
                c,
            );
            if !tiny {
                b.txt(
                    btn.local(if small { 25. } else { 29. }, 0., 27., btn.h),
                    label,
                    12.,
                    500.,
                    c,
                    -1,
                )
            }
            b.zone(btn, Act::Mark(start), tip);
            b.tint(rect(btn.right() - 1., v.cy() - 6.5, 1., 13.), EDGE, 0.);
            let field = rect(btn.right() + 5., v.cy() - 12., iw - 7., 24.);
            b.field(field, &fields[j], if small { 12. } else { 13. }, INK);
            b.zone(field, Act::Field(j), "");
            x = bounds.right() + gap;
        }
        let duration = if r.cut.start == 0 && r.cut.end == 0 {
            "尚未选段".to_owned()
        } else if r.cut.end <= r.cut.start {
            "请选择出点".into()
        } else {
            format!("{:.3} s", (r.cut.end - r.cut.start) as f64 / r.tl().rate)
        };
        let dw = if small { 88. } else { 105. };
        let area = rect(x, v.y, dw, h);
        b.icon(area.local(0., 0., 15., h), "clock-3", 15., DIM);
        b.txt(
            area.local(20., 0., dw - 20., h),
            duration,
            if small { 12. } else { 13. },
            490.,
            if r.valid() { MINT } else { DIM },
            -1,
        );
        b.zone(area, Act::None, "片段时长");
        x += dw + gap;
        let large = w > 1170.;
        let preview = rect(x, v.y, if large { 100. } else { h }, h);
        let previewing = r.until.is_some();
        let act = if r.valid() { Act::Preview } else { Act::None };
        if large {
            let c = if !r.valid() {
                INACTIVE
            } else if previewing {
                MINT
            } else {
                INK
            };
            if b.over(preview) {
                b.tint(preview, FAINT, 4.)
            }
            b.icon(preview.local(7., 0., 17., h), "square-play", 17., c);
            b.center(
                preview.local(24., 0., 69., h),
                if previewing {
                    "预览中"
                } else {
                    "预览选段"
                },
                c,
            );
            b.zone(preview, act, "预览选段")
        } else {
            b.btn(
                preview,
                act,
                "square-play",
                17.,
                if previewing { MINT } else { INK },
                "预览选段",
            )
        }
        x = preview.right() + gap;
        let blank = r.cut.start == 0 && r.cut.end == 0;
        b.btn(
            rect(x, v.y, h, h),
            if blank { Act::None } else { Act::ClearRange },
            "undo-2",
            16.,
            DIM,
            "取消选段",
        );
        x += h + gap;
        let queue = rect(v.right() - queue_w, v.y, queue_w, h);
        if b.over(queue) {
            b.tint(queue, FAINT, 4.)
        }
        let n = r.project.clips.len();
        let count = n.to_string();
        let color = if r.capture.is_some() {
            RED
        } else if n == 0 {
            DIM
        } else {
            MINT
        };
        b.icon(queue.local(6., 0., 18., h), "list-video", 18., color);
        if queue_w > 80. {
            b.center(
                queue.local(27., 0., 62., h),
                if r.capture.is_some() {
                    "录制中"
                } else {
                    "录制队列"
                },
                color,
            )
        }
        b.center(queue.local(queue_w - 30., 0., 29., h), count, color);
        b.zone(queue, Act::Queue, "录制队列");
        let edit = r.cut.edit.is_some();
        let save = rect(
            queue.x - 8. - if small { 97. } else { 113. },
            v.y,
            if small { 97. } else { 113. },
            h,
        );
        b.button(
            save,
            if r.valid() && r.capture.is_none() {
                Act::Save
            } else {
                Act::None
            },
            if edit { "保存修改" } else { "加入队列" },
            if edit { "check" } else { "plus" },
            true,
        );
        let end = if edit {
            let cancel = rect(
                save.x - gap - if large { 88. } else { h },
                v.y,
                if large { 88. } else { h },
                h,
            );
            if large {
                b.button(cancel, Act::AbortEdit, "取消编辑", "", false)
            } else {
                b.btn(cancel, Act::AbortEdit, "x", 15., DIM, "取消编辑")
            }
            cancel.x - gap
        } else {
            save.x - gap
        };
        let mut left = (end - if tiny { 124. } else { 154. }).max(x);
        if !small && left - x > 63. {
            b.txt(
                rect(left - 63., v.y, 60., h),
                "本段视角",
                13.,
                470.,
                DIM,
                -1,
            )
        }
        if end - left < 68. {
            left = x
        }
        let picker = rect(left, v.y, end - left, h);
        if b.over(picker) {
            b.tint(picker, FAINT, 4.)
        }
        let name = r
            .tl()
            .player(&r.cut.player)
            .map_or("—", |p| p.name.as_str());
        let team = r.round().side(&r.cut.player);
        let iw = if picker.w >= 114. { 26. } else { 5. };
        if iw > 10. {
            b.game(
                picker.local(4., 0., 18., h).centered(16., 16.),
                insignia(team),
                side(team),
                1.,
                false,
            )
        }
        b.txt(
            picker.local(iw, 0., picker.w - 22. - iw, h),
            name.to_string(),
            13.,
            440.,
            side(team),
            -1,
        );
        b.icon(picker.local(picker.w - 19., 0., 15., h), "caret", 8., DIM);
        b.zone(picker, Act::Players, format!("本段视角 · {name}"));
    }
}
