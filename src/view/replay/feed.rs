use super::*;
fn color(side: u8) -> u32 {
    match side {
        CT => 0x94d0ff,
        T => 0xffcf8d,
        _ => 0xe1e6ec,
    }
}
pub(super) fn objective(e: &Event) -> (&'static str, u32, &'static str) {
    match e.kind {
        Kind::Plant => ("bomb", 0xffbc55, "安放"),
        Kind::Defuse => ("defuser", 0x7dcaff, "拆除"),
        Kind::Explode => ("explosion", 0xff9875, "爆炸"),
        Kind::Kill => ("crosshair", MINT, "击杀"),
    }
}
pub(super) fn describe(t: &Timeline, index: usize) -> String {
    let e = &t.events[index];
    let when = t.tick_time(e.tick);
    let name = if e.world() {
        "环境伤害"
    } else if e.name.is_empty() {
        "—"
    } else {
        &e.name
    };
    if e.kind == Kind::Kill {
        format!(
            "{when}   {name}  →  {}",
            if e.target.is_empty() {
                "—"
            } else {
                &e.target
            }
        )
    } else {
        format!("{when}   {}  {}  {}", e.name, objective(e).2, e.site)
    }
}
struct Part<'a> {
    text: &'a str,
    icon: bool,
    color: u32,
    weight: f32,
    w: f32,
    before: f32,
    fixed: bool,
}
fn notice<'a>(b: &Board, e: &'a Event, player: &str, font: f32, pad: f32) -> Vec<Part<'a>> {
    let name = |s: &'a str, c: u32, main: bool, gap: f32| {
        let weight = if main { 660. } else { 560. };
        let s = if s.is_empty() { "—" } else { s };
        let w = b.measure(s, font, weight).ceil() + 1.5;
        Part {
            text: s,
            icon: false,
            color: c,
            weight,
            w,
            before: gap,
            fixed: s == "+",
        }
    };
    let icon = |text: &'a str, c: u32, width: f32, gap: f32| Part {
        text,
        icon: true,
        color: c,
        weight: 0.,
        w: width,
        before: gap,
        fixed: true,
    };
    let mut row = vec![];
    if e.kind == Kind::Kill {
        row.push(name(
            if e.world() { "环境伤害" } else { &e.name },
            color(e.side),
            e.player == player,
            0.,
        ));
        if !e.assist.is_empty() {
            row.push(name("+", 0xe1e6ec, false, 4.));
            if e.flash {
                row.push(icon("flashbangassist", 0xfff7cc, 15., 4.))
            }
            row.push(name(
                &e.assist,
                color(if side_ok(e.assist_side) {
                    e.assist_side
                } else {
                    e.side
                }),
                e.assister == player,
                4.,
            ));
        }
        if let Some(glyph) = art::glyph(&e.weapon) {
            row.push(icon(
                &e.weapon,
                WHITE,
                (art::aspect(glyph) * font * 1.05).min(font * 3.2),
                pad,
            ))
        } else {
            row.push(icon("crosshair", INK, 16., pad))
        }
        if e.head {
            row.push(icon("headshot", INK, font * 1.1, 2.))
        }
        row.push(name(
            &e.target,
            color(e.target_side),
            e.victim == player,
            pad,
        ))
    } else {
        if !e.name.is_empty() {
            row.push(name(
                &e.name,
                color(if e.kind == Kind::Defuse { CT } else { T }),
                e.player == player,
                0.,
            ))
        }
        let (symbol, col, _) = objective(e);
        row.push(icon(
            symbol,
            col,
            16.,
            if e.name.is_empty() { 0. } else { pad },
        ));
        if !e.site.is_empty() {
            row.push(name(&e.site, 0xdce3ec, false, pad))
        }
    }
    row
}
fn fit(row: &mut [Part], max: f32) -> f32 {
    let mut total = row.iter().map(|p| p.w + p.before).sum::<f32>();
    // Never break the helper or weapon onto a new line.
    for _ in 0..4 {
        let available = row.iter().filter(|p| !p.fixed && p.w > 24.).count() as f32;
        if total <= max || available == 0. {
            break;
        }
        let trim = (total - max) / available;
        for item in row.iter_mut().filter(|p| !p.fixed && p.w > 24.) {
            let take = trim.min(item.w - 24.);
            item.w -= take;
            total -= take
        }
    }
    total
}
fn draw_notice(b: &mut Board, row: &[Part], x: f32, y: f32, h: f32, sz: f32, alpha: f32) {
    let mut pen = x;
    for it in row {
        pen += it.before;
        let area = rect(pen, y, it.w, h);
        if it.icon {
            let hh = sz * 1.05;
            let bound = area.centered(it.w, hh);
            if it.text == "crosshair" {
                b.vector(area, "ui/crosshair.svg", sz, sz, it.color, alpha, false)
            } else {
                b.game(bound.shift(0., 1.), it.text, 0x03060c, alpha * 0.88, false);
                b.game(bound, it.text, it.color, alpha, false)
            }
        } else {
            let txt = SharedString::from(it.text.to_owned());
            for (dx, dy) in [(0., 1.2), (-0.72, 0.), (0.72, 0.), (0., -0.62)] {
                b.type_at(
                    area.shift(dx, dy),
                    txt.clone(),
                    sz,
                    it.weight,
                    op(0x070c13, (alpha * 190.) as u32),
                    0,
                )
            }
            b.type_at(
                area,
                txt,
                sz,
                it.weight,
                op(it.color, (alpha * 255.) as u32),
                0,
            )
        }
        pen += it.w
    }
}
pub(super) fn entry(b: &mut Board, r: &Session, i: usize, v: Box2) {
    let e = &r.tl().events[i];
    let title = r.tl().tick_time(e.tick);
    b.txt(v.local(9., 0., 85., v.h), title, 12., 520., DIM, -1);
    let mut parts = notice(b, e, &r.cut.player, 13., 6.);
    fit(&mut parts, v.w - 110.);
    draw_notice(b, &parts, v.x + 98., v.y, v.h, 13., 1.)
}
pub(super) fn render(b: &mut Board, r: &Session, area: Box2, top: f32) {
    if r.hide {
        return;
    }
    let tl = r.tl();
    let all = tl.events_in(r.round().n, None);
    if all.is_empty() {
        return;
    }
    let live = &r.feed.live;
    let current = live.end.checked_sub(1);
    let right = area.right() - (area.w * 0.021).clamp(9., 22.);
    let width = (area.w * 0.72)
        .clamp(360., 590.)
        .min(area.w - 2. * (area.right() - right));
    let h = (area.h * 0.0445)
        .clamp(20., 32.)
        .min((area.h - top - 20.) / all.len() as f32);
    let sz = (area.w * 0.02).clamp(11.5, 15.).min(h * 0.64);
    let pad = (area.w * 0.01).clamp(4.5, 9.);
    for (j, &i) in all.iter().enumerate() {
        let e = &tl.events[i];
        let recent = live.contains(&j);
        if !recent && r.playing {
            continue;
        }
        let hovered = matches!(&b.hot,Some(Act::Event(idx)) if *idx==i)
            || matches!(&b.hot,Some(Act::Marker(ids)) if ids.contains(&i));
        let alpha = if recent { 1. } else { r.feed.reveal };
        if alpha < 0.01 {
            continue;
        }
        let y = top + 8. + (j as f32 - if recent { r.feed.shift } else { 0. }) * h;
        let mut parts = notice(b, e, &r.cut.player, sz, pad);
        if hovered || current == Some(j) {
            let factor = if hovered { 1.18 } else { 1.12 };
            for part in &mut parts {
                let rgb = part.color;
                let lit = |shift: u32| {
                    ((((rgb >> shift) & 255) as f32 * factor).round().min(255.) as u32) << shift
                };
                part.color = lit(16) | lit(8) | lit(0);
            }
        }
        let time = tl.tick_time(e.tick);
        let f = (area.w * 0.016).clamp(10., 12.);
        let time_w = if hovered {
            b.measure(&time, f, 500.) + 11.
        } else {
            0.
        };
        let w = fit(&mut parts, width - time_w);
        let row = rect(right - w, y, w, h);
        draw_notice(
            b,
            &parts,
            row.x,
            y,
            h,
            sz,
            alpha
                * if hovered || e.tick <= r.tick {
                    1.
                } else {
                    0.87
                },
        );
        if hovered {
            b.shadow(
                rect(row.x - time_w, y, time_w - 8., h),
                time,
                f,
                500.,
                INK,
                1,
            )
        }
        b.zone(rect(row.x - time_w, y, w + time_w, h), Act::Event(i), "");
    }
}
