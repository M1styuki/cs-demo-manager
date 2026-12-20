use super::*;
use deck::Layout;
use rail::Lane;
fn outcome(win: Option<bool>, hot: bool) -> u32 {
    match win {
        Some(true) => {
            if hot {
                0x97f3bb
            } else {
                0x3be87e
            }
        }
        Some(false) => {
            if hot {
                0xff8e93
            } else {
                0xff3c4f
            }
        }
        None => 0x878e9b,
    }
}
fn glow(b: &mut Board, v: Box2, c: u32, hot: bool, above: bool) {
    let peak = if hot { 71 } else { 56 };
    let low = v.h * 0.60;
    let angle = if above { 180. } else { 0. };
    let weak = v.local(0., if above { 0. } else { v.h - low }, v.w, low);
    let bright = v.local(0., if above { low } else { 0. }, v.w, v.h - low);
    b.grad(weak, angle, op(c, 0), op(c, peak * 29 / 100));
    b.grad(bright, angle, op(c, peak * 29 / 100), op(c, peak))
}
pub(super) fn wash_round(b: &mut Board, v: Box2, winner: u8, hot: bool, above: bool, badge: bool) {
    if !side_ok(winner) || v.w < 0.5 {
        return;
    }
    let c = side(winner);
    glow(b, v, c, hot, above);
    if badge {
        b.layer(v, |b| {
            b.game(
                v.centered(30., 30.),
                insignia(winner),
                c,
                if winner == CT { 0.16 } else { 0.13 },
                false,
            )
        })
    }
}
impl Layout {
    pub fn timeline(&self, b: &mut Board, r: &Session) {
        if r.big {
            return;
        }
        let v = self.ruler;
        let tl = r.tl();
        let view = r.view;
        let current = r.idx();
        let player = &r.cut.player;
        let top = v.y + self.rows as f32 * self.label_h;
        let line = top + self.half;
        let track = rect(v.x, top, v.w, self.half * 2. + 1.);
        let x = |t: Tick| v.x + view.x(t as f64, v.w);
        b.zone(v, Act::Ruler, "定位");
        for s in &self.sections {
            let round = &tl.rounds[s.index];
            let win = round.won(&r.project.player);
            let focus = s.index == current || b.hot == Some(Act::Round(s.index));
            let left = v.x + s.start;
            let width = s.end - s.start;
            let inset = (width * 0.12).min(2.);
            let label = rect(
                v.x + s.left,
                v.y + s.row as f32 * self.label_h,
                s.right - s.left,
                self.label_h,
            );
            b.txt(
                label.local(-1., label.h - 22., label.w + 2., 16.),
                round.n.to_string(),
                if label.w < 20. { 11. } else { 12. },
                if focus { 650. } else { 545. },
                if focus { WHITE } else { 0xbdc5d2 },
                0,
            );
            b.zone(label, Act::Round(s.index), format!("第 {} 回合", round.n));
            b.fill(
                rect(left + inset, top - 2., width - inset * 2., 2.),
                outcome(win, focus),
            );
            let bg = rect(
                left,
                if win == Some(false) { line + 1. } else { top },
                width,
                self.half,
            );
            wash_round(b, bg, round.winner, focus, win != Some(false), true);
            if s.start > 0. {
                b.grad(rect(left, top, 1., self.half), 180., 0xdbddec00, 0xdbddec26);
                b.grad(
                    rect(left, line + 1., 1., self.half),
                    0.,
                    0xdbddec00,
                    0xdbddec26,
                )
            }
        }
        b.fill(rect(v.x, line, v.w, 1.), 0x788397);
        for s in &self.sections {
            let round = &tl.rounds[s.index];
            let left = v.x + s.start;
            let right = v.x + s.end;
            let freeze = x(round.freeze).clamp(left, right);
            let end = x(round.end).clamp(left, right);
            if freeze > left {
                b.fill(rect(left, line, freeze - left, 1.), 0x535e74)
            }
            if end < right {
                b.fill(rect(end, line, right - end, 1.), 0x535e74)
            }
        }
        let head = x(r.tick);
        let played = head.clamp(v.x, v.right()) - v.x;
        if played > 0. {
            b.fill(rect(v.x, line, played, 1.), MINT)
        }
        let ruler = view.ruler(tl.rate, v.w);
        for (dx, txt) in &ruler {
            let at = v.x + dx;
            if txt.is_empty() {
                b.fill(rect(at, line + 1., 1., 4.), 0x3e4657);
                continue;
            }
            b.fill(rect(at, line + 1., 1., 7.), 0x69728a);
            let tw = b.measure(txt, 12., 430.) + 3.;
            let tx = if *dx < 26. {
                at
            } else if v.w - *dx < 26. {
                at - tw
            } else {
                at - tw * 0.5
            };
            b.txt(
                rect(tx, line + self.half + 5., tw, 16.),
                txt.clone(),
                12.,
                430.,
                0xa8b3c1,
                0,
            )
        }
        let start = x(r.cut.start);
        let end = x(r.cut.end);
        if r.valid() && end >= v.x && start <= v.right() {
            let bound = rect(start, line - 4., end - start, 9.).intersect(track);
            b.tint(bound, 0x89e4d335, 3.);
            b.fill(rect(bound.x, line, bound.w, 1.), MINT)
        }
        let marks = rail::markers(tl, view, v.w, player, r.all);
        let sz = (14. + (view.scale(tl) as f32 - 1.) / 3.).min(17.);
        let count = tl
            .events
            .iter()
            .filter(|e| view.contains(e.tick) && (r.all || e.pin(player)))
            .count();
        let compressed = count as f32 * 34. > v.w;
        let recent = tl
            .events
            .iter()
            .enumerate()
            .rev()
            .find(|(_, e)| {
                e.round == r.round().n && e.tick <= r.tick && (r.all || e.selectable(player))
            })
            .map(|a| a.0);
        for pass in 0..2 {
            for mark in &marks {
                let e = &tl.events[mark.ids[0]];
                let at = v.x + mark.x;
                let kill = mark.lane == Lane::Kill;
                let objective = mark.lane == Lane::Objective;
                let y = match mark.lane {
                    Lane::Kill => top + (self.half - (self.half * 0.48).round()).max(21.),
                    Lane::Objective => line + self.lane,
                    Lane::Death => line + self.lane * 2.,
                };
                let selected = matches!(&b.hot,Some(Act::Marker(ids)) if ids==&mark.ids)
                    || matches!(&b.hot,Some(Act::Event(i))if mark.ids.contains(i));
                let bright = selected || recent.is_some_and(|i| mark.ids.contains(&i));
                let color = match mark.lane {
                    Lane::Death => DEATH,
                    Lane::Kill => {
                        if mark.ids.iter().all(|&i| tl.events[i].player == *player) {
                            0x77e4c8
                        } else {
                            0x8495a8
                        }
                    }
                    Lane::Objective => match e.kind {
                        Kind::Plant => 0xffd478,
                        Kind::Defuse => BLUE,
                        _ => 0xff9858,
                    },
                };
                if pass == 0 {
                    let tip = y + if kill { sz / 2. } else { -sz / 2. };
                    b.tint(
                        rect(at - 0.5, line.min(tip), 1., (line - tip).abs()),
                        op(
                            color,
                            if bright {
                                255
                            } else if compressed {
                                107
                            } else {
                                153
                            },
                        ),
                        0.,
                    );
                    let size = if compressed { 2.5 } else { 4. };
                    b.tint(
                        rect(at - size / 2., line - size * 0.38, size, size),
                        op(color, 255),
                        size,
                    );
                    continue;
                }
                let area = rect(at - 10.5, y - 10.5, 21., 21.);
                if selected {
                    b.tint(area, 0xffffff14, 11.)
                }
                if objective {
                    b.game(
                        area.centered(sz, sz),
                        feed::objective(e).0,
                        color,
                        1.,
                        false,
                    )
                } else {
                    b.icon(
                        area,
                        if kill { "crosshair" } else { "death" },
                        sz,
                        if selected { WHITE } else { color },
                    )
                }
                if mark.ids.len() > 1 {
                    b.shadow(
                        rect(at - 14., y - sz / 2. - 13., 28., 13.),
                        mark.ids.len().to_string(),
                        10.,
                        640.,
                        color,
                        0,
                    )
                }
                let extra = if mark.ids.len() > 1 { 10. } else { 0. };
                let hit = rect(
                    at - mark.left,
                    y - 10.5 - extra,
                    mark.left + mark.right,
                    21. + extra,
                );
                b.zone(hit, Act::Marker(mark.ids.clone()), tl.tick_time(e.tick))
            }
        }
        let compact = self.half < 40.;
        for (pos, left, tick) in [(start, true, r.cut.start), (end, false, r.cut.end)] {
            if pos < v.x || pos > v.right() || tick == 0 && r.cut.end <= r.cut.start {
                continue;
            }
            let h = if compact { 14. } else { 20. };
            let hit = rect(pos - if left { 9. } else { 1. }, line - h / 2., 10., h);
            let bracket = rect(if left { hit.x + 4. } else { pos }, hit.y + 3., 6., h - 5.);
            let edge = if left {
                bracket.x
            } else {
                bracket.right() - 1.
            };
            b.fill(rect(edge, bracket.y, 1., bracket.h), MINT);
            b.fill(rect(bracket.x, bracket.y, 6., 1.), MINT);
            b.fill(rect(bracket.x, bracket.bottom() - 1., 6., 1.), MINT);
            b.zone(
                hit,
                Act::Handle(left),
                if left { "拖动入点" } else { "拖动出点" },
            )
        }
        if view.contains(r.tick) {
            let mut pin = radar::Paths::default();
            let (d, top, h, stem) = if compact {
                (3.5, line - 7., 6., 9.)
            } else {
                (4.5, line - 11., 8., 19.)
            };
            pin.area(
                &[
                    (head - d, top),
                    (head + d, top),
                    (head + d, top + h - 3.),
                    (head, top + h),
                    (head - d, top + h - 3.),
                ],
                rgba(0xeffbffff),
            );
            pin.draw(b);
            b.fill(rect(head - 0.5, top + h - 1., 1., stem), 0xeffbff);
            b.zone(rect(head - 3., top, 6., h + stem), Act::Head, "拖动播放头")
        }
        if b.over(track) && matches!(b.hot, Some(Act::Ruler)) {
            let tx = b.pointer.0;
            b.tint(rect(tx - 0.5, top, 1., track.h), 0xcfd6e663, 0.);
            let t = view.tick(tx - v.x, v.w);
            let idx = tl.round_index(t);
            if let Some(round) = tl.rounds.get(idx) {
                let multi = self.sections.len() > 1;
                let width = if multi { 169. } else { 94. };
                let tip = rect(
                    (tx - width / 2.).clamp(v.x, v.right() - width),
                    v.y - 32.,
                    width,
                    29.,
                );
                b.pop(tip);
                if multi {
                    b.txt(
                        tip.local(6., 0., 73., 29.),
                        format!("第 {} 回合", round.n),
                        12.,
                        520.,
                        DIM,
                        0,
                    )
                }
                b.txt(
                    tip.local(width - 91., 0., 86., 29.),
                    tl.tick_time(t),
                    12.,
                    550.,
                    INK,
                    0,
                )
            }
        }
    }
}
pub(super) fn peek(r: &Session, b: &mut Board, i: usize, target: Box2) {
    let Some(round) = r.tl().rounds.get(i) else {
        return;
    };
    let summary: Vec<_> = r
        .tl()
        .events
        .iter()
        .filter(|e| e.round == round.n && rail::player_event(e, &r.cut.player))
        .collect();
    let width = 68.
        * if summary.is_empty() {
            2.
        } else {
            summary.len() as f32
        };
    let width = width.min(b.w - 16.);
    let x = (target.cx() - width * 0.5).clamp(8., b.w - width - 8.);
    let tip = rect(x, target.bottom() + 6., width, 32.);
    b.pop(tip);
    if summary.is_empty() {
        b.txt(tip, "无击杀或死亡", 12., 460., DIM, 0)
    }
    for (i, e) in summary.iter().enumerate() {
        let death = e.victim == r.cut.player;
        let slot = tip.local(i as f32 * 68., 0., 68., 32.);
        b.icon(
            slot.local(5., 0., 16., 32.),
            if death { "death" } else { "crosshair" },
            14.,
            if death { DEATH } else { MINT },
        );
        b.txt(
            slot.local(23., 0., 41., 32.),
            stamp(e.tick as f64 / r.tl().rate),
            12.,
            520.,
            INK,
            0,
        )
    }
}
