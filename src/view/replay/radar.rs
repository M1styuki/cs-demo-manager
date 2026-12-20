//! One world projection for map art, trajectories, labels and hit testing.
//! All effects depend on the displayed demo tick, never elapsed wall time.
use super::roster::Member;
use super::*;
use std::f32::consts::PI;
use std::sync::LazyLock;
pub(super) type XY = (f32, f32);
const COUNTER: u32 = 0x80d1ff;
const ATTACK: u32 = 0xffd17e;
const NIGHT: u32 = 0x0b1321;
static MAPS: LazyLock<BTreeMap<String, [f32; 4]>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../assets/maps.json")).expect("map calibration")
});
pub(super) fn dot((x, y): XY, r: f32) -> Box2 {
    rect(x - r, y - r, r * 2., r * 2.)
}
pub(super) fn polar((x, y): XY, heading: f32, d: f32) -> XY {
    (x + heading.cos() * d, y + heading.sin() * d)
}
pub(super) fn alpha(c: u32, k: f32) -> u32 {
    op(c, (k.clamp(0., 1.) * 255.).round() as u32)
}
fn pt(xy: XY) -> Point<Pixels> {
    point(px(xy.0), px(xy.1))
}
#[derive(Default)]
pub(super) struct Paths(Vec<(PathBuilder, Background)>);
impl Paths {
    pub fn add(&mut self, builder: PathBuilder, color: impl Into<Background>) {
        self.0.push((builder, color.into()))
    }
    pub fn line(&mut self, a: XY, b: XY, w: f32, c: impl Into<Background>) {
        if w <= 0. || a == b {
            return;
        }
        let mut p = PathBuilder::stroke(px(w));
        p.move_to(pt(a));
        p.line_to(pt(b));
        self.add(p, c)
    }
    pub fn area(&mut self, xy: &[XY], c: impl Into<Background>) {
        if xy.len() < 3 {
            return;
        }
        let mut p = PathBuilder::fill();
        p.move_to(pt(xy[0]));
        for &v in &xy[1..] {
            p.line_to(pt(v))
        }
        p.close();
        self.add(p, c)
    }
    pub fn draw(self, b: &mut Board) {
        if self.0.is_empty() {
            return;
        }
        b.push(
            canvas(
                |_, _, _| (),
                move |_, _, w, _| {
                    for (p, c) in self.0 {
                        if let Ok(path) = p.build() {
                            w.paint_path(path, c)
                        }
                    }
                },
            )
            .absolute()
            .size_full(),
        );
    }
}
pub(super) struct Map {
    pub area: Box2,
    pub scale: f32,
    pub radius: f32,
    origin: XY,
    split: Option<f32>,
    low: bool,
}
impl Map {
    fn make(r: &Session, area: Box2, members: &[Member], b: &mut Board) -> Self {
        let name = &r.tl().map;
        let upper = format!("radars/{name}.png");
        let lower = format!("radars/{name}_lower.png");
        let cal = MAPS.get(name).filter(|v| v[2] > 0. && art::has(&upper));
        let split = cal.filter(|_| art::has(&lower)).map(|v| v[3]);
        let low = split.is_some_and(|z| {
            members
                .iter()
                .find(|m| m.id == r.cut.player)
                .and_then(|m| m.pos)
                .is_some_and(|m| m.pos.z < z)
        });
        let [x, y, size, _] = if let Some(&data) = cal {
            b.radar(area, if low { lower } else { upper });
            data
        } else {
            let mut bounds = [
                f32::INFINITY,
                f32::NEG_INFINITY,
                f32::NEG_INFINITY,
                f32::INFINITY,
            ];
            if let Some(rd) = r.rows() {
                for p in rd
                    .tracks
                    .iter()
                    .flat_map(|tr| tr.points.iter().map(|v| v.pos))
                {
                    bounds[0] = p.x.min(bounds[0]);
                    bounds[1] = p.y.max(bounds[1]);
                    bounds[2] = p.x.max(bounds[2]);
                    bounds[3] = p.y.min(bounds[3]);
                }
            }
            let [x, y, right, bottom] = bounds;
            if x.is_finite() {
                [
                    x - 180.,
                    y + 180.,
                    (right - x).max(y - bottom).max(1.) + 360.,
                    0.,
                ]
            } else {
                [0., 0., 1000., 0.]
            }
        };
        Self {
            area,
            scale: area.w / size,
            radius: (area.w * 0.013).clamp(6., 7.),
            origin: (x, y),
            split,
            low,
        }
    }
    pub fn xy(&self, p: Pos) -> XY {
        (
            self.area.x + (p.x - self.origin.0) * self.scale,
            self.area.y + (self.origin.1 - p.y) * self.scale,
        )
    }
    pub fn level(&self, z: f32) -> f32 {
        if self
            .split
            .is_some_and(|threshold| (z < threshold) != self.low)
        {
            0.25
        } else {
            1.
        }
    }
}
pub(super) fn render(b: &mut Board, r: &Session, area: Box2, members: &[Member]) {
    b.layer(area, |b| {
        let map = Map::make(r, area, members, b);
        let Some(rows) = r.rows() else { return };
        let mut visible = members
            .iter()
            .filter_map(|m| m.pos.filter(|_| m.alive()).map(|p| (m, p)))
            .collect::<Vec<_>>();
        visible.sort_by_key(|(m, _)| (m.hovered(b), m.id == r.cut.player));
        let mut blocked: Vec<Box2> = visible
            .iter()
            .map(|(_, p)| dot(map.xy(p.pos), map.radius + 2.))
            .collect();
        effects::render(b, &map, r, rows, &mut blocked);
        combat(b, &map, r, rows, visible.len(), &mut blocked);
        let mut cones = Paths::default();
        for (m, p) in &visible {
            facing(
                &mut cones,
                b,
                &map,
                m,
                *p,
                m.id == r.cut.player,
                &mut blocked,
            )
        }
        cones.draw(b);
        for (m, p) in &visible {
            token(b, &map, m, *p, m.id == r.cut.player, rows, r)
        }
        for (m, p) in visible.into_iter().rev() {
            if (r.names || m.hovered(b)) && !m.name.is_empty() {
                nameplate(b, &map, m, p, m.id == r.cut.player, &mut blocked)
            }
        }
    })
}
fn kit_position(site: XY, badges: &[Box2], map: &Map) -> XY {
    // Match the viewer's eight compass directions and two search radii.
    // The defuse symbol is the only mark that moves.
    let gap = map.radius + 11.;
    let clear = |v: XY| {
        badges
            .iter()
            .all(|b| (v.0 - b.cx()).hypot(v.1 - b.cy()) >= gap)
    };
    if clear(site) {
        return site;
    }
    for distance in [gap + 3., 2. * gap] {
        for index in 0..8 {
            let p = polar(site, index as f32 * PI / 4. - PI / 2., distance);
            if map.area.inset(11.).hit(p) && clear(p) {
                return p;
            }
        }
    }
    site
}
fn combat(
    b: &mut Board,
    map: &Map,
    r: &Session,
    rd: &RoundData,
    players: usize,
    blocked: &mut Vec<Box2>,
) {
    let tl = r.tl();
    let tick = r.tick;
    let rate = tl.rate as f32;
    let n = r.round().n;
    let mut paths = Paths::default();
    let mut latest = BTreeMap::new();
    for shot in rd.shots.iter().rev().skip_while(|s| s.t > tick) {
        let age = (tick - shot.t) as f32 / rate;
        if age >= 0.32 {
            break;
        }
        let hit = !shot.victims.is_empty();
        if !hit && age >= 0.16 {
            continue;
        }
        if *latest.entry((&shot.id, hit)).or_insert(shot.t) != shot.t {
            continue;
        }
        let from = map.xy(shot.origin);
        let strength =
            (1. - (age / if hit { 0.32 } else { 0.16 }).powi(2)) * map.level(shot.origin.z);
        let mut trace = |target: Option<Pos>| {
            if let Some(p) = target {
                let to = map.xy(p);
                paths.line(from, to, 4.8, rgba(alpha(0xff8055, 0.25 * strength)));
                paths.line(from, to, 1.55, rgba(alpha(0xfff7db, strength)))
            } else {
                let to = polar(from, -shot.yaw.to_radians(), 204f32.min(map.area.w * 0.305));
                for (w, a) in [(4.8, 0.16), (1.1, 1.)] {
                    paths.line(
                        from,
                        to,
                        w,
                        wash(90. - shot.yaw, alpha(0xffedba, a * strength), 0xffb45b00),
                    )
                }
            }
        };
        if !hit {
            trace(None)
        }
        for id in &shot.victims {
            let end = tl
                .events
                .iter()
                .find(|e| {
                    e.kind == Kind::Kill
                        && e.tick == shot.t
                        && e.player == shot.id
                        && e.victim == *id
                })
                .map(|e| e.pos)
                .or_else(|| {
                    rd.tracks
                        .iter()
                        .find(|tr| tr.id == *id)?
                        .at(shot.t, tl.rate)
                        .map(|v| v.pos)
                });
            trace(end)
        }
    }
    paths.draw(b);
    if let Some(e) = tl
        .events
        .iter()
        .rev()
        .find(|e| e.round == n && e.tick <= tick && e.kind != Kind::Kill)
    {
        let age = (tick - e.tick) as f32 / rate;
        if e.kind == Kind::Plant || age < 1.6 {
            let site = map.xy(e.pos);
            let glyph = feed::objective(e).0;
            let color = match e.kind {
                Kind::Defuse => COUNTER,
                Kind::Explode => 0xffa261,
                _ => 0xffdb88,
            };
            let at = if e.kind == Kind::Defuse {
                kit_position(site, &blocked[..players.min(blocked.len())], map)
            } else {
                site
            };
            if at != site {
                let mut line = Paths::default();
                line.line(site, at, 1., rgba(alpha(color, 0.8)));
                line.draw(b)
            }
            if e.kind == Kind::Explode {
                b.light(dot(at, 12. + age * 25.), 0xffbd6b, 1, 1. - age / 1.6)
            }
            b.tint(
                dot(at, 9.7),
                if e.kind == Kind::Defuse {
                    0x0b1321e6
                } else {
                    0x261d19e6
                },
                10.,
            );
            b.game(dot(at, 8.), glyph, color, 1., false);
            blocked.push(dot(at, 10.));
        }
    }
    for e in tl.events.iter().filter(|e| {
        e.round == n
            && e.kind == Kind::Kill
            && e.tick <= tick
            && ((tick - e.tick) as f32) < rate * 2.6
    }) {
        let age = (tick - e.tick) as f32 / rate;
        let at = map.xy(e.pos);
        let d = dot(at, map.radius + 1.);
        let k = ((2.6 - age) / 0.85).min(1.);
        if age < 0.58
            && !e.world()
            && e.player != e.victim
            && !rd
                .shots
                .iter()
                .any(|s| s.t == e.tick && s.id == e.player && s.victims.contains(&e.victim))
        {
            let tint = if e.victim == r.cut.player {
                0xff998a
            } else if e.player == r.cut.player {
                0x76ffdd
            } else {
                0xf6ebde
            };
            let a = (1. - age / 0.58) * 0.88;
            let mut ray = Paths::default();
            ray.line(at, map.xy(e.from), 2.8, rgba(alpha(NIGHT, a * 0.5)));
            ray.line(at, map.xy(e.from), 1.2, rgba(alpha(tint, a)));
            ray.draw(b)
        }
        b.vector(d, "ui/death.svg", d.w, d.h, DEATH, k, false);
        blocked.push(d)
    }
}
fn tone(m: &Member) -> u32 {
    if m.state.side == CT { COUNTER } else { ATTACK }
}
fn facing(
    p: &mut Paths,
    b: &mut Board,
    map: &Map,
    m: &Member,
    pose: Movement,
    selected: bool,
    blocked: &mut Vec<Box2>,
) {
    let at = map.xy(pose.pos);
    let angle = -pose.yaw.to_radians();
    let level = map.level(pose.pos.z);
    let r = map.radius;
    let color = tone(m);
    let length = r * if selected { 7.5 } else { 4.75 };
    let k = level * (1. - 0.92 * m.blind) * if selected { 1. } else { 0.64 };
    let tip = r + if selected { 6. } else { 4. };
    let xy = |x: f32, y: f32| {
        (
            at.0 + x * angle.cos() - y * angle.sin(),
            at.1 + x * angle.sin() + y * angle.cos(),
        )
    };
    let mut cone = PathBuilder::fill();
    cone.move_to(pt(at));
    cone.line_to(pt(xy(0.89 * length, -0.465 * length)));
    cone.curve_to(
        pt(xy(0.89 * length, 0.465 * length)),
        pt(xy(1.115 * length, 0.)),
    );
    cone.close();
    p.add(
        cone,
        wash(90. - pose.yaw, alpha(color, k * 0.47), alpha(color, 0.)),
    );
    if selected {
        p.area(
            &[
                at,
                xy(0.85 * length, -0.19 * length),
                xy(length, 0.),
                xy(0.85 * length, 0.19 * length),
            ],
            wash(90. - pose.yaw, alpha(WHITE, 0.62 * k), alpha(WHITE, 0.)),
        )
    }
    p.area(
        &[xy(r, -3.1), xy(tip, 0.), xy(r, 3.1), xy(r + 0.6, 0.)],
        rgba(alpha(if selected { WHITE } else { color }, level)),
    );
    blocked.push(dot(xy(tip, 0.), 2.8));
    if m.shot > 0. {
        let pulse = 1. - m.shot;
        let a = (1. - pulse * pulse) * level;
        b.light(dot(xy(tip + 3.5, 0.), 10. - pulse * 3.), 0xffb447, 1, a);
        p.area(
            &[
                xy(tip, -1.45),
                xy(tip + 14. + pulse * 14., 0.),
                xy(tip, 1.45),
            ],
            rgba(alpha(0xfff5bb, a)),
        );
        p.area(
            &[
                xy(tip + 1., 0.),
                xy(tip + 9., -4.),
                xy(tip + 5., 0.),
                xy(tip + 9., 4.),
            ],
            rgba(alpha(0xfffde2, a)),
        );
        b.tint(dot(xy(tip + 2., 0.), 2.6), alpha(WHITE, a), 3.);
        for s in [-1., 1.] {
            p.line(
                xy(tip - 2., 6. * s),
                xy(tip + 1., 8. * s),
                1.,
                rgba(alpha(0xffe6a6, a)),
            )
        }
        blocked.push(dot(xy(tip + 11., 0.), 6.))
    }
}
// Invert the area of a circular segment. A half-full token means exactly 50 HP.
fn waterline(hp: i32) -> f32 {
    static HEIGHT: LazyLock<[f32; 101]> = LazyLock::new(|| {
        std::array::from_fn(|i| {
            if i == 0 || i == 100 {
                return 1. - i as f32 / 100.;
            }
            let (mut a, mut b) = (-1f32, 1f32);
            for _ in 0..18 {
                let y = (a + b) * 0.5;
                let area = (y.acos() - y * (1. - y * y).sqrt()) / PI;
                if area > i as f32 / 100. { a = y } else { b = y }
            }
            0.5 + (a + b) * 0.25
        })
    });
    HEIGHT[hp.clamp(0, 100) as usize]
}
fn token(
    b: &mut Board,
    map: &Map,
    m: &Member,
    pose: Movement,
    selected: bool,
    rd: &RoundData,
    r: &Session,
) {
    let xy = map.xy(pose.pos);
    let radius = map.radius;
    let d = dot(xy, radius);
    let a = map.level(pose.pos.z);
    let active = selected || m.hovered(b);
    let color = if !active {
        tone(m)
    } else if m.state.side == CT {
        0xb4e8ff
    } else {
        0xffe2a1
    };
    if active {
        b.light(dot(xy, radius * 2.3), 0xe3edff, 0, 0.58 * a)
    }
    let line = waterline(m.hp);
    if line > 0. {
        b.tint(d, alpha(NIGHT, a), radius);
        if let Some(loss) = rd
            .damage
            .iter()
            .rev()
            .find(|v| v.victim == m.id && v.t <= r.tick && v.before > v.after)
        {
            let age = (r.tick - loss.t) as f32 / r.tl().rate as f32;
            if age < 0.52 {
                let prior = waterline(loss.before).min(line);
                b.layer(d.local(0., prior * d.h, d.w, (line - prior) * d.h), |b| {
                    b.tint(d, alpha(0xff927e, (1. - age / 0.52) * a), radius)
                });
            }
            if age < 0.35 {
                let age = age / 0.35;
                let reach = radius + 2. + age * 4.;
                let mut impact = Paths::default();
                for i in 0..4 {
                    let angle = (i as f32 + 0.5) * PI / 2.;
                    let u = polar(xy, angle, reach);
                    let v = polar(xy, angle, reach + 6.5 - 2. * age);
                    for (w, c) in [(3.5, NIGHT), (2.15, 0xff9581)] {
                        impact.line(u, v, w, rgba(alpha(c, a * (1. - age * age))))
                    }
                }
                impact.draw(b)
            }
        }
        b.layer(d.local(0., line * d.h, d.w, d.h * (1. - line)), |b| {
            b.tint(d, alpha(color, a), radius)
        })
    } else {
        b.tint(d, alpha(color, a), radius)
    }
    let num = m.slot.to_string();
    let sz = if m.slot >= 10 { 1.18 } else { 1.38 } * radius;
    let text = d.inset(-2.);
    if m.hp <= 76 {
        for (x, y) in [(0., 0.75), (0., -0.75), (0.75, 0.), (-0.75, 0.)] {
            b.type_at(text.shift(x, y), num.clone(), sz, 780., alpha(NIGHT, a), 0)
        }
    }
    b.type_at(
        text,
        num,
        sz,
        780.,
        alpha(if m.hp <= 76 { 0xfcfeff } else { NIGHT }, a),
        0,
    );
    if m.state.bomb {
        let bomb = d
            .centered(10., 10.)
            .shift(radius * 0.48 + 5., radius * 0.44 + 5.);
        b.tint(bomb.inset(-1.), alpha(NIGHT, a), 6.);
        b.game(bomb, "bomb", 0xffcf73, a, false);
    }
    if m.blind > 0. {
        let blind = d.centered(12., 12.).shift(-radius - 2., -radius - 2.);
        b.tint(blind.inset(-0.6), alpha(NIGHT, m.blind * a), 7.);
        b.game(blind, "blind", 0xfffdf4, m.blind * a, false)
    }
    b.zone(d, m.action(), "");
}
fn nameplate(
    b: &mut Board,
    map: &Map,
    m: &Member,
    pose: Movement,
    selected: bool,
    blocked: &mut Vec<Box2>,
) {
    let pt = map.xy(pose.pos);
    let font = (map.area.w * 0.026).clamp(10.5, 13.) * if selected { 1.04 } else { 1. };
    let weight = if selected { 600. } else { 510. };
    let width = (b.measure(m.name, font, weight) + 12.).min(map.area.w * 0.36);
    let h = font * 1.42;
    let k = map.level(pose.pos.z);
    let mut best = dot(pt, 0.);
    let mut cost = f32::INFINITY;
    for dir in [-1., 1.] {
        for i in 0..7 {
            let offset = (map.radius + 4. + h * 0.5 + i as f32 * (h + 3.)) * dir;
            for dx in [0., -width * 0.46, width * 0.46] {
                let x = (pt.0 + dx - width * 0.5).clamp(map.area.x, map.area.right() - width);
                let v = rect(x, pt.1 + offset - h * 0.5, width, h);
                if v.y < map.area.y || v.bottom() > map.area.bottom() {
                    continue;
                }
                let covered: f32 = blocked
                    .iter()
                    .map(|q| {
                        let z = q.inset(-1.5).intersect(v);
                        z.w * z.h
                    })
                    .sum();
                let score = covered * 40. + dx.hypot(offset);
                if score < cost {
                    best = v;
                    cost = score
                }
            }
        }
    }
    if best.w == 0. {
        return;
    }
    if (best.cx() - pt.0).hypot(best.cy() - pt.1) > map.radius + font * 1.4 {
        let mut line = Paths::default();
        let t = polar(pt, (best.cy() - pt.1).atan2(best.cx() - pt.0), map.radius);
        line.line(
            t,
            (best.cx(), best.cy()),
            0.85,
            rgba(alpha(tone(m), 0.75 * k)),
        );
        line.draw(b)
    }
    b.tint(best, alpha(POPUP, k), 4.5);
    b.type_at(
        best.inset(0.5),
        m.name.to_string(),
        font,
        weight,
        alpha(tone(m), k),
        0,
    );
    blocked.push(best)
}

#[cfg(feature = "ui-check")]
pub(super) fn check_layers(session: &mut Session, window: &Window) -> Result<()> {
    use anyhow::ensure;
    let area = rect(43., 86., 510., 510.);
    let mut board = Board::new(window, 1000., 760., (-1., -1.), false, None, 0.);
    let old = std::mem::take(&mut session.data.timeline.map);
    // Only temporary, in-memory coordinates. Do not relabel a real match on disk.
    let mut check = || -> Result<()> {
        let mut levels = 0;
        for (name, cal) in MAPS.iter() {
            ensure!(
                art::has(&format!("radars/{name}.png")) && cal[2] > 0.,
                "incomplete map {name}"
            );
            if !art::has(&format!("radars/{name}_lower.png")) {
                continue;
            }
            levels += 1;
            session.data.timeline.map = name.clone();
            let mut members = session.members();
            let index = members
                .iter()
                .position(|m| m.id == session.cut.player)
                .context("missing POV")?;
            for below in [true, false] {
                let location = Pos {
                    x: cal[0] + cal[2] * 0.5,
                    y: cal[1] - cal[2] * 0.5,
                    z: cal[3] + if below { -1. } else { 1. },
                };
                members[index].pos = Some(Movement {
                    pos: location,
                    ..Default::default()
                });
                members[index].hp = 0;
                let m = Map::make(session, area, &members, &mut board);
                ensure!(
                    m.low == below
                        && m.level(location.z) == 1.
                        && m.level(2. * cal[3] - location.z) == 0.25,
                    "wrong floor {name}"
                );
                let xy = m.xy(location);
                ensure!(
                    (xy.0 - area.cx()).abs() < 0.01 && (xy.1 - area.cy()).abs() < 0.01,
                    "wrong map calibration"
                );
                let badges = [dot(xy, 7.), dot(xy, 7.)];
                let icon = kit_position(xy, &badges, &m);
                ensure!(
                    icon != xy && area.hit(icon) && m.xy(location) == xy,
                    "overlap changed a player position"
                );
            }
        }
        ensure!(levels >= 2, "missing split levels");
        session.data.timeline.map = "workshop/unknown-test".into();
        let map = Map::make(session, area, &session.members(), &mut board);
        ensure!(
            map.scale > 0. && map.scale.is_finite() && map.split.is_none(),
            "unknown map"
        );
        if let Some(data) = session.rows() {
            for point in data.tracks.iter().flat_map(|t| &t.points) {
                ensure!(area.hit(map.xy(point.pos)), "relative map clipped sample")
            }
        }
        Ok(())
    };
    let result = check();
    session.data.timeline.map = old;
    result
}
