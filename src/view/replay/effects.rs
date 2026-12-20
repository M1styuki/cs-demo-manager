use super::radar::*;
use super::*;
use std::f32::consts::{PI, TAU};
use take::vfx::{self, Burst, Field, Trail, noise, smooth};
fn material(kind: Utility) -> (u32, &'static str, &'static str) {
    match kind {
        Utility::Smoke => (0xb8d9f3, "smoke", "烟雾弹"),
        Utility::Frag => (0xff8977, "he", "高爆手雷"),
        Utility::Flash => (0xfff4b2, "flash", "闪光弹"),
        Utility::Fire => (0xffab57, "molotov", "燃烧弹"),
        Utility::Decoy => (0xc1adff, "decoy", "诱饵弹"),
    }
}
// Paint a single compact BGRA tile. Request retirement as soon as the scene
// no longer references it. No cache key depending on the tick is persisted.
fn patch(b: &mut Board, area: Box2, data: Vec<u8>, k: f32) {
    if k <= 0.001 || area.w <= 0. {
        return;
    }
    let s = vfx::SIZE as u32;
    let Some(pixels) = ::image::RgbaImage::from_raw(s, s, data) else {
        return;
    };
    let image = Arc::new(RenderImage::new(vec![::image::Frame::new(pixels)]));
    b.push(
        area.elem().opacity(k.min(1.)).child(
            canvas(
                |_, _, _| (),
                move |bounds, _, w, _| {
                    let _ = w.paint_image(bounds, bounds, px(0.).into(), image.clone(), 0, false);
                    let _ = w.drop_image(image);
                },
            )
            .size_full(),
        ),
    )
}
pub(super) fn render(
    b: &mut Board,
    map: &Map,
    r: &Session,
    rows: &RoundData,
    blocked: &mut Vec<Box2>,
) {
    let now = vfx::at(rows, r.tick, r.tl().rate as f32);
    for field in &now.fires {
        fire(b, map, field);
        let p = map.xy(Pos {
            x: field.middle.0,
            y: field.middle.1,
            z: field.z,
        });
        b.zone(dot(p, 10.), Act::None, "燃烧区域");
        blocked.push(dot(p, 7.))
    }
    for smoke in [true, false] {
        for e in now
            .bursts
            .iter()
            .filter(|e| (e.source.kind == Utility::Smoke) == smoke)
        {
            let p = map.xy(e.source.pos);
            burst(b, map, e, p);
            b.zone(dot(p, 10.), Act::None, material(e.source.kind).2);
            blocked.push(dot(p, 7.))
        }
    }
    for trail in &now.trails {
        flight(b, map, trail, blocked)
    }
}
fn fire(b: &mut Board, map: &Map, f: &Field) {
    let cells = vfx::cells(f);
    let ((x, y), extent, pixels) = vfx::inferno(f.age, &cells);
    let project = |x, y| map.xy(Pos { x, y, z: f.z });
    let (left, top) = project(x, y);
    let d = extent * map.scale;
    let radius = 4.8f32.max(67. * map.scale);
    let a = map.level(f.z) * (0.24 + f.age * 5.).min(1.).min(f.remaining * 3.);
    let mut sparks = Paths::default();
    for (x, y) in cells {
        let at = project(x, y);
        b.light(dot(at, radius), 0xff6317, 0, a * 0.2);
        let seed = x * 13. + y * 29.;
        if noise(seed) < 0.66 {
            continue;
        }
        let life = (f.age * (1.15 + noise(seed + 1.)) + noise(seed + 2.)).fract();
        let x = at.0 + (life * 4. + seed).sin() * radius * life * 0.7;
        let y = at.1 - radius * (0.35 + life * 2.1);
        sparks.line(
            (x, y),
            (x + 0.35, y - radius * 0.16),
            0.8,
            rgba(alpha(0xffcf79, a * (life * PI).sin())),
        )
    }
    patch(b, rect(left, top, d, d), pixels, a);
    sparks.draw(b)
}
fn burst(b: &mut Board, map: &Map, e: &Burst, p: XY) {
    let t = e.age / (e.age + e.remaining);
    let level = map.level(e.source.pos.z);
    let r = (map.scale * 176.).clamp(17., 32.);
    match e.source.kind {
        Utility::Smoke => {
            let r = (145. * map.scale).max(13.) * (1. - 0.84 * (-4.85 * e.age).exp());
            let a = level * smooth(e.remaining / 1.7);
            b.light(
                dot(p, 1.42 * r).shift(0., r * 0.23),
                0x10151e,
                1,
                a * 0.80 * smooth(e.remaining / 2.85),
            );
            patch(b, dot(p, r * 1.5).shift(0., -r * 0.08), vfx::cloud(e), a)
        }
        Utility::Flash => {
            let light = (1. - t).powi(2);
            b.light(dot(p, 2.18 * r), 0xedf9ff, 0, level * light * 0.89);
            patch(
                b,
                dot(p, r * (0.54 + 0.62 * t.sqrt())).shift(0., -t * r * 0.2),
                vfx::cloud(e),
                level * (1. - t) * 0.78,
            );
            let v = r * (0.045 + 0.032 * light);
            b.light(
                rect(p.0 - 1.68 * r, p.1 - v, r * 3.36, 2. * v),
                0xe2efff,
                1,
                level * light * 0.84,
            );
            b.light(
                dot(p, r * (0.25 + light * 0.5)),
                0xfff3d5,
                1,
                level * smooth(1. - t),
            );
            b.light(
                dot(p, r * (0.08 + light * 0.27)),
                WHITE,
                2,
                level * smooth(1. - t),
            )
        }
        Utility::Frag | Utility::Fire => {
            let spread = 1. - (-7. * t).exp();
            let hot = 1. - smooth(t * 2.85);
            let size = r * (0.36 + spread * 1.05 + t * 0.23);
            let strength = level * (1. - smooth(t));
            b.light(
                dot(p, size * 1.08).shift(0., 1.),
                0x301a17,
                0,
                0.64 * strength,
            );
            patch(
                b,
                dot(p, size).shift(0., -t * r * 0.24),
                vfx::cloud(e),
                strength,
            );
            b.light(dot(p, r * (0.55 + hot * 0.42)), 0xffbf54, 0, level * hot);
            b.light(dot(p, r * 0.36), 0xfffde1, 0, level * hot);
            let mut sparks = Paths::default();
            for i in 0..16 {
                let seed = e.source.t as f32 + i as f32 * 5.;
                let life = t / (0.28 + noise(seed) * 0.68);
                if life >= 1. {
                    continue;
                }
                let angle = TAU * noise(seed + 1.);
                let distance = r * (0.68 + 1.65 * noise(seed + 2.));
                let v = (1. - life).powi(3);
                let q = (p.0, p.1 + r * 0.72 * life * life);
                let tail = (1. - v).min(0.11 * v * (0.45 + noise(seed + 3.)));
                let col = if i % 3 == 0 && life > 0.3 {
                    0x483934
                } else if life < 0.38 {
                    0xffe4ae
                } else {
                    0xdd8242
                };
                sparks.line(
                    polar(q, angle, distance * (1. - v)),
                    polar(q, angle, distance * (1. - v - tail)),
                    0.68 + noise(seed + 4.) * 0.87,
                    rgba(alpha(col, level * (1. - life) * smooth(life * 7.))),
                )
            }
            sparks.draw(b)
        }
        Utility::Decoy => {
            let a = level * (e.remaining * 2.).min(1.);
            for phase in [0., 0.5] {
                let t = (e.age * 1.5 + phase).fract();
                b.light(dot(p, (0.28 + t) * r), 0xc1adff, 3, a * (1. - t))
            }
            b.light(dot(p, 7.), 0xb79cfe, 1, a);
            b.light(dot(p, 4.), WHITE, 0, a)
        }
    }
}
fn flight(b: &mut Board, map: &Map, f: &Trail, blocked: &mut Vec<Box2>) {
    let Some(last) = f.points.last() else { return };
    let a = map.level(last.z);
    let (color, glyph, label) = material(f.kind);
    let path = f.points.iter().map(|p| map.xy(*p)).collect::<Vec<_>>();
    let mut lines = Paths::default();
    if path.len() > 1 {
        let mut trail = PathBuilder::stroke(px(3.1));
        trail.move_to(point(px(path[0].0), px(path[0].1)));
        for p in &path[1..] {
            trail.line_to(point(px(p.0), px(p.1)))
        }
        lines.add(trail, rgba(alpha(0x0c1024, a * 0.34)))
    }
    for i in 1..path.len() {
        let p = path[i - 1];
        let next = path[i];
        let k = i as f32 / (path.len() - 1) as f32;
        lines.line(p, next, 0.65 + 1.48 * k, rgba(alpha(color, k * a)));
        if i > 1 {
            let prev = path[i - 2];
            let u = (p.0 - prev.0, p.1 - prev.1);
            let v = (next.0 - p.0, next.1 - p.1);
            let lu = u.0.hypot(u.1);
            let lv = v.0.hypot(v.1);
            if lu.min(lv) > 0.75 && u.0 * v.0 + u.1 * v.1 < 0.57 * lu * lv {
                b.light(dot(p, 4.4), color, 1, a * k);
                b.light(dot(p, 2.8), WHITE, 0, a * k)
            }
        }
    }
    lines.draw(b);
    let end = map.xy(*last);
    b.light(dot(end, 12.), color, 0, a);
    b.tint(dot(end, 7.9), alpha(color, a), 8.);
    b.tint(dot(end, 6.8), alpha(0x0e121f, a), 6.8);
    b.game(dot(end, 5.7), glyph, color, a, false);
    b.zone(dot(end, 8.), Act::None, label);
    blocked.push(dot(end, 8.))
}
