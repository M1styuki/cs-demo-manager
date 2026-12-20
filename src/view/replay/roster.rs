//! Mirror the row geometry, leaving text, numbers and equipment upright.
use super::*;
pub(super) struct Member<'a> {
    pub id: &'a str,
    pub name: &'a str,
    pub index: Option<usize>,
    pub slot: usize,
    pub state: &'a State,
    pub pos: Option<Movement>,
    pub hp: i32,
    pub blind: f32,
    pub lost: f32,
    pub score: Option<Score>,
    pub shot: f32,
}
impl Member<'_> {
    pub fn alive(&self) -> bool {
        self.hp > 0 && self.state.alive
    }
    pub fn action(&self) -> Act {
        self.index.map_or(Act::None, Act::Roster)
    }
    pub fn hovered(&self, b: &Board) -> bool {
        self.index.is_some() && b.hot == Some(self.action())
    }
}
impl Session {
    pub(super) fn home_side(&self) -> u8 {
        match self.round().side(&self.project.player) {
            2 => T,
            3 => CT,
            _ => self
                .rows()
                .and_then(|rd| rd.tracks.iter().find(|t| t.id == self.project.player))
                .and_then(|tr| tr.states.iter().find(|s| side_ok(s.side)))
                .map_or(CT, |s| s.side),
        }
    }
    pub(super) fn members(&self) -> Vec<Member<'_>> {
        let Some(rows) = self.rows() else {
            return vec![];
        };
        let own = self.home_side();
        let tl = self.tl();
        let tick = self.tick;
        let rate = tl.rate;
        let pos_tick = rows.position_tick(tick, self.round().end, rate);
        let mut team: Vec<_> = rows
            .tracks
            .iter()
            .filter_map(|tr| {
                tr.states
                    .iter()
                    .find(|s| side_ok(s.side))
                    .map(|s| (tr, s.side))
            })
            .collect();
        team.sort_by(|(a, x), (b, y)| (*x != own).cmp(&(*y != own)).then_with(|| a.id.cmp(&b.id)));
        team.into_iter()
            .enumerate()
            .map(|(i, (tr, _))| {
                let s = tr.state(tick).unwrap_or(&tr.states[0]);
                let pos = tr.state(pos_tick).and_then(|_| tr.at(pos_tick, rate));
                let mut hp = if s.alive { s.hp.clamp(0, 100) } else { 0 };
                if hp > 0 {
                    if let Some(hit) = rows
                        .damage
                        .iter()
                        .rev()
                        .find(|d| d.victim == tr.id && d.t <= tick && d.t > s.tick)
                    {
                        hp = hit.after.clamp(0, 100)
                    }
                    if tl.events.iter().any(|e| {
                        e.victim == tr.id
                            && e.tick >= s.tick
                            && e.tick <= tick
                            && e.round == self.round().n
                    }) {
                        hp = 0
                    }
                }
                let blind = if hp > 0 {
                    last_at(&tr.points, tick, |p| p.tick).map_or(0., |m| {
                        ((m.flash - (tick - m.tick) as f32 / rate as f32) / 1.2)
                            .clamp(0., 1.)
                            .sqrt()
                    })
                } else {
                    0.
                };
                let shot = rows
                    .shots
                    .iter()
                    .rev()
                    .skip_while(|s| s.t > tick)
                    .take_while(|s| ((tick - s.t) as f64) < rate * 0.28)
                    .find(|s| s.id == tr.id)
                    .map_or(0., |s| 1. - (tick - s.t) as f32 / (rate as f32 * 0.28));
                let score = rows
                    .scores
                    .get(&tr.id)
                    .and_then(|v| last_at(v, tick, |x| x.t))
                    .copied();
                Member {
                    id: &tr.id,
                    name: &tr.name,
                    index: tl.players.iter().position(|p| p.id == tr.id),
                    slot: i + 1,
                    state: s,
                    pos,
                    hp,
                    blind,
                    lost: rows.trail(&tr.id, tick, rate).min(100. - hp as f32),
                    score,
                    shot,
                }
            })
            .collect()
    }
}
#[derive(Clone, Copy)]
struct Mirror {
    r: Box2,
    away: bool,
}
impl Mirror {
    fn area(self, x: f32, y: f32, w: f32, h: f32) -> Box2 {
        self.r
            .local(if self.away { self.r.w - x - w } else { x }, y, w, h)
    }
    fn align(self) -> i8 {
        if self.away { 1 } else { -1 }
    }
}
pub(super) fn banks(
    b: &mut Board,
    r: &Session,
    scene: Box2,
    width: f32,
    top: f32,
    actors: &[Member],
) {
    let heading = (b.h * 0.052).clamp(34., 58.);
    let pad = (b.w * 0.015).clamp(16., 28.);
    let body = (scene.h - top).min(heading + 5. * (width * 0.35).max(90.));
    let y = top + (scene.h - top - body) / 2.;
    let gap = (body * 0.0212).clamp(6., 32.).round();
    let height = ((body - heading) / 5. - gap).max(50.);
    for away in [false, true] {
        let side_id = if away {
            5 - r.home_side()
        } else {
            r.home_side()
        };
        let color = side(side_id);
        let v = Mirror {
            r: rect(if away { b.w - width } else { 0. }, y, width, body),
            away,
        };
        let group = actors
            .iter()
            .filter(|p| p.state.side == side_id)
            .collect::<Vec<_>>();
        let survivors = group.iter().filter(|p| p.alive()).count();
        let n = group.len();
        let sz = (width * 0.055).clamp(19., 28.);
        let title = (width * 0.034).clamp(13., 21.);
        let digits = (width * 0.0288).clamp(12., 18.);
        let name_x = pad + sz + (width * 0.0285).clamp(8., 16.);
        let count_x = name_x + title * 3. + (width * 0.0265).clamp(9., 18.);
        let icon = v.area(pad, 0., sz, heading);
        b.game(icon.centered(sz, sz), insignia(side_id), color, 1., false);
        b.txt(
            v.area(name_x, 0., title * 3. + 4., heading),
            side_name(side_id),
            title,
            580.,
            color,
            v.align(),
        );
        let count = v.area(count_x, 0., digits * 3.1, heading);
        let inset = if away { digits * 0.5 } else { 0. };
        b.txt(
            count.local(inset, 0., digits * 0.87, heading),
            survivors.to_string(),
            digits,
            650.,
            INK,
            -1,
        );
        b.txt(
            count.local(inset + digits * 0.84, 0., digits * 1.9, heading),
            format!("/ {n}"),
            digits,
            480.,
            DIM,
            -1,
        );
        b.zone(count, Act::None, "存活人数");
        let width = width - pad - width * 0.029;
        for (i, m) in group.iter().take(5).enumerate() {
            let rbox = v.area(pad, heading + i as f32 * (gap + height), width, height);
            player(b, m, r.cut.player == m.id, Mirror { r: rbox, away })
        }
    }
}
fn money(v: i32) -> String {
    if v >= 1000 {
        format!("{}{},{:03}", "$", v / 1000, v % 1000)
    } else {
        format!("{}{v}", "$")
    }
}
pub(super) fn grenade(name: &str) -> (u32, &'static str) {
    match name {
        "HE Grenade" => (0xff8977, "高爆手雷"),
        "Smoke Grenade" => (0xb8d9f3, "烟雾弹"),
        "Flashbang" => (0xfff4b2, "闪光弹"),
        "Molotov" => (0xffab57, "燃烧瓶"),
        "Incendiary Grenade" => (0xffab57, "燃烧弹"),
        "Decoy Grenade" => (0xc1adff, "诱饵弹"),
        _ => (INK, ""),
    }
}
fn player(b: &mut Board, p: &Member, active: bool, v: Mirror) {
    let s = p.state;
    let r = v.r;
    let aw = v.away;
    let alive = p.alive();
    let c = side(s.side);
    let over = p.hovered(b) || b.over(r);
    let identity = p.action();
    let bg = if over {
        0x1e1f23bd
    } else if active {
        0x0f1013b8
    } else if alive {
        0x0b0c0fad
    } else {
        0x07080b99
    };
    b.tint(r, bg, 0.);
    let bg_w = r.w * if active { 0.78 } else { 0.65 };
    let light = if active { op(c, 23) } else { 0xffffff05 };
    b.grad(
        v.area(0., 0., bg_w, r.h),
        if aw { 270. } else { 90. },
        light,
        light & 0xffffff00,
    );
    b.zone(
        r,
        identity.clone(),
        if p.index.is_some() {
            "切换本段视角"
        } else {
            ""
        },
    );
    let unit = (r.w * 0.0355).min(r.h / 7.7).clamp(9., 22.);
    let edge = unit.min((r.h - 3. * unit - 8.) / 3.).max(3.);
    let band = (edge * 2. + unit).round();
    let call = (r.w * 0.052).clamp(16., 30.).min((r.h - band) / 2.).round();
    let hp_size = (unit * 1.36).clamp(13., (r.w * 0.0455).clamp(19., 28.));
    let name_size = (unit * 1.18).clamp(11.5, (r.w * 0.038).clamp(16., 23.));
    let font = (unit * 1.1).clamp(11.5, (r.w * 0.034).clamp(14., 20.));
    let gear = unit * 1.12;
    let narrow = r.w < 275.;
    let dist = if narrow { 4. } else { (unit * 0.56).max(4.) };
    let span = font * 0.63 * if narrow { 6.5 } else { 6.75 };
    let accent = match (s.side, over) {
        (CT, false) => 0x28397f,
        (CT, true) => 0x2b3d88,
        (_, false) => 0xaa5904,
        (_, true) => 0xb65f04,
    };
    b.fill(v.area(0., 0., r.w, band), 0x1b1f26);
    let hp = p.hp as f32 * r.w / 100.;
    if hp > 0. {
        b.fill(v.area(0., 0., hp, band), accent)
    }
    if p.lost > 0. {
        b.fill(v.area(hp, 0., r.w * p.lost / 100., band), 0xe4e9ef)
    }
    let hp_width = hp_size * 1.92;
    let vital = v.area(edge, 0., hp_width + 1., band);
    if alive {
        b.shadow(vital, p.hp.to_string(), hp_size, 600., WHITE, v.align())
    } else {
        b.icon(v.area(edge, 0., gear, band), "death", gear, DEATH)
    }
    b.zone(
        vital,
        identity.clone(),
        if alive {
            format!("生命值  {}", p.hp)
        } else {
            "已阵亡".into()
        },
    );
    let (main, pistol) = s.main_and_sidearm();
    let mw = if alive && !main.is_empty() {
        (r.w * 0.24).min(130.)
    } else {
        0.
    };
    let gutter = if narrow { 6. } else { unit };
    let x = edge + hp_width + gutter;
    let cap = (r.w - edge - mw - gutter - x).max(10.);
    let name_w = if p.blind > 0. {
        cap - name_size * 1.62
    } else {
        cap
    };
    let name = v.area(x, 0., name_w, band);
    b.shadow(name, p.name.to_owned(), name_size, 440., WHITE, v.align());
    b.zone(name, identity.clone(), p.name);
    if p.blind > 0. {
        let icon = v.area(
            x + name_w.min(estimate(p.name, name_size)) + name_size * 0.48,
            (band - name_size * 1.12) / 2.,
            name_size * 1.12,
            name_size * 1.12,
        );
        b.game(icon, "blind", 0xfffdf4, p.blind, false);
        b.zone(icon, identity.clone(), "已致盲")
    }
    if mw > 0. {
        let height = unit * 1.34;
        let width = art::glyph(main).map_or(mw, |path| mw.min(art::aspect(path) * height));
        let icon = v.area(r.w - edge - width, (band - height) / 2., width, height);
        for (x, y) in [(0., 1.6), (-0.75, 0.7), (0.75, 0.7)] {
            b.game(icon.shift(x, y), main, 0x0a0e18, 0.17, aw);
        }
        if p.shot > 0. && s.active == main {
            b.game(icon.inset(-1.5), main, c, p.shot * 0.48, aw)
        }
        b.game(icon, main, WHITE, 1., aw);
        b.zone(icon, identity.clone(), main)
    }

    let line_area = (r.h - edge - band) / 2.;
    let base1 = band + line_area - unit / 2.;
    let base2 = r.h - edge - unit / 2.;
    let text_h = font * 1.46;
    let alpha = if alive { 255 } else { 209 };
    let kx = edge;
    let dx = edge + gear + dist * 2. + span;
    let val_x = edge + gear + dist;
    for (kill, start, stat) in [
        (true, kx, p.score.map(|n| n.kills)),
        (false, dx, p.score.map(|n| n.deaths)),
    ] {
        let mark = v.area(start, base1 - gear / 2., gear, gear);
        let num = stat.map_or("—".into(), |n| n.to_string());
        let text_box = v.area(start + gear + dist, base1 - text_h / 2., font * 2.3, text_h);
        b.icon(
            mark,
            if kill { "crosshair" } else { "death" },
            gear,
            if kill { MINT } else { DEATH },
        );
        b.type_at(text_box, num, font, 500., op(0xe8edf4, alpha), v.align());
        b.zone(
            v.area(start, base1 - text_h / 2., gear + dist + font * 2.2, text_h),
            identity.clone(),
            if kill { "击杀" } else { "死亡" },
        )
    }
    if alive {
        let gear_gap = if narrow {
            r.w * 0.013
        } else {
            (r.w * 0.024).min(unit * 0.9)
        };
        let grenade_gap = r.w * if narrow { 0.0085 } else { 0.0135 };
        let mut kit = vec![];
        if !pistol.is_empty() {
            kit.push((
                pistol,
                pistol,
                if narrow {
                    r.w * 0.1025
                } else {
                    (r.w * 0.117).min(48.)
                },
                WHITE,
                0.7,
                gear_gap,
                aw,
            ))
        }
        if s.equipment.contains("Zeus") {
            kit.push((
                "zeus",
                "电击枪",
                (r.w * 0.068).min(26.),
                WHITE,
                0.7,
                gear_gap,
                false,
            ))
        }
        for (i, name) in s
            .grenades
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .take(4)
            .enumerate()
        {
            let (color, label) = grenade(name);
            kit.push((
                name,
                label,
                (r.w * 0.05).min(gear),
                color,
                0.86,
                if i > 0 { grenade_gap } else { gear_gap },
                false,
            ))
        }
        if s.bomb {
            kit.push(("bomb", "C4", gear, 0xffc45d, 1., gear_gap, false))
        } else if s.kit {
            kit.push(("defuser", "拆弹钳", gear, 0x8dd9ff, 1., gear_gap, false))
        }
        let room = (r.w - edge - dx - gear - dist - font * 1.4 - unit * 0.55).max(1.);
        let need = kit
            .iter()
            .enumerate()
            .map(|(i, t)| t.2 + if i > 0 { t.5 } else { 0. })
            .sum::<f32>();
        let scale = if need > room { room / need } else { 1. };
        let mut x = r.w - edge - need * scale;
        let mut held = false;
        for (i, (name, label, width, c, opacity, gap, flip)) in kit.into_iter().enumerate() {
            if i > 0 {
                x += gap * scale
            }
            let icon = v.area(x, base1 - gear / 2., width * scale, gear);
            let bright = !held && name == s.active;
            held |= bright;
            b.game(icon, name, c, if bright { 1. } else { opacity }, flip);
            b.zone(icon, identity.clone(), label);
            x += width * scale
        }
        if s.helmet || s.armor > 0 {
            let ar = v.area(edge, base2 - gear / 2., gear, gear);
            // The helmet detail is black on white. A monochrome alpha mask
            // would paint it over and hide the difference from plain kevlar.
            if s.helmet {
                b.push(
                    img("icons/armor-with-helmet-icon.svg".to_owned())
                        .absolute()
                        .left(px(ar.x))
                        .top(px(ar.y))
                        .w(px(ar.w))
                        .h(px(ar.h))
                        .opacity(0.88),
                )
            } else {
                b.game(ar, "armor", WHITE, 0.88, false)
            }
            b.zone(
                ar,
                identity.clone(),
                format!(
                    "{} · {}",
                    if s.helmet {
                        "防弹衣和头盔"
                    } else {
                        "防弹衣"
                    },
                    s.armor
                ),
            );
        }
    }
    b.type_at(
        v.area(val_x, base2 - text_h / 2., span + 2., text_h),
        money(s.money),
        font,
        520.,
        op(if alive { 0xa2e3c4 } else { 0xa0a8bb }, alpha),
        v.align(),
    );
    let adrfont = (font * 0.84).clamp(9., 16.);
    let adr_w = adrfont * 2.17;
    let value = p.score.map_or("—".into(), |s| format!("{:.0}", s.adr()));
    // Mirror the stat as a unit so ADR stays readable on both flanks.
    let value_w = b.measure(&value, font, 550.) + 1.;
    let stat = v.area(dx, base2 - text_h / 2., adr_w + dist + value_w, text_h);
    b.type_at(
        stat.local(0., 0., adr_w + 1., text_h),
        "ADR",
        adrfont,
        500.,
        op(0xb2bdca, alpha),
        -1,
    );
    b.type_at(
        stat.local(adr_w + dist, 0., value_w, text_h),
        value,
        font,
        550.,
        op(0xd7dfeb, alpha),
        -1,
    );
    b.zone(
        v.area(dx, base2 - text_h / 2., adr_w + dist + font * 2.8, text_h),
        identity,
        p.score.map_or("场均每回合伤害".into(), |s| {
            format!("平均每回合伤害 · {:.2}", s.adr())
        }),
    );
    let badge = v.area(r.w - call, r.h - call, call, call);
    b.fill(badge, accent);
    b.shadow(
        badge,
        p.slot.to_string(),
        (call * 0.62).clamp(9., 18.),
        600.,
        WHITE,
        0,
    );
}
