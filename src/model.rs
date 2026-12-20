use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub type Tick = i32;
pub const T: u8 = 2;
pub const CT: u8 = 3;
pub fn side_ok(side: u8) -> bool {
    matches!(side, CT | T)
}
pub fn opposing(a: u8, b: u8) -> bool {
    side_ok(a) && side_ok(b) && a != b
}
pub fn valid_id(id: &str) -> bool {
    id.len() > 0 && id.len() <= 20 && !id.starts_with('0') && id.bytes().all(|c| c.is_ascii_digit())
}
pub fn last_at<T>(rows: &[T], tick: Tick, key: impl Fn(&T) -> Tick) -> Option<&T> {
    rows.partition_point(|v| key(v) <= tick)
        .checked_sub(1)
        .map(|i| &rows[i])
}
#[derive(Clone, Default, Debug, Serialize, Deserialize, PartialEq)]
pub struct Player {
    pub id: String,
    pub name: String,
}
#[derive(Clone, Default, Debug, Serialize, Deserialize, PartialEq)]
pub struct Round {
    pub n: u32,
    pub start: Tick,
    pub freeze: Tick,
    pub end: Tick,
    pub official: Tick,
    pub winner: u8,
    pub team_a: u8,
    pub team_b: u8,
    pub sides: BTreeMap<String, u8>,
}
impl Round {
    pub fn side(&self, id: &str) -> u8 {
        self.sides.get(id).copied().unwrap_or(0)
    }
    pub fn won(&self, id: &str) -> Option<bool> {
        let side = self.side(id);
        (side_ok(side) && side_ok(self.winner)).then_some(side == self.winner)
    }
}
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub enum Kind {
    #[default]
    Kill,
    Plant,
    Defuse,
    Explode,
}
#[derive(Clone, Default, Debug, Serialize, Deserialize, PartialEq)]
pub struct Event {
    pub tick: Tick,
    pub round: u32,
    pub kind: Kind,
    pub player: String,
    pub name: String,
    pub side: u8,
    pub victim: String,
    pub target: String,
    pub target_side: u8,
    pub assister: String,
    pub assist: String,
    pub assist_side: u8,
    pub flash: bool,
    pub head: bool,
    pub weapon: String,
    pub site: String,
    pub pos: Pos,
    pub from: Pos,
}
impl Event {
    pub fn world(&self) -> bool {
        self.kind == Kind::Kill && self.player == "0" && self.name == "World"
    }
    pub fn death(&self, player: &str) -> bool {
        self.kind == Kind::Kill && (self.world() || self.victim == player)
    }
    pub fn pin(&self, player: &str) -> bool {
        self.kind != Kind::Kill || self.player == player || self.victim == player
    }
    pub fn selectable(&self, player: &str) -> bool {
        self.pin(player) || (!player.is_empty() && self.assister == player)
    }
}
#[derive(Clone, Default, Debug, Serialize, Deserialize, PartialEq)]
pub struct Timeline {
    pub map: String,
    pub ticks: Tick,
    pub rate: f64,
    pub players: Vec<Player>,
    pub rounds: Vec<Round>,
    pub events: Vec<Event>,
}
impl Timeline {
    pub fn round_index(&self, tick: Tick) -> usize {
        self.rounds
            .partition_point(|r| r.start <= tick)
            .saturating_sub(1)
    }
    pub fn player(&self, id: &str) -> Option<&Player> {
        self.players.iter().find(|p| p.id == id)
    }
    pub fn first_tick(&self) -> Tick {
        self.rounds
            .first()
            .map_or(0, |r| if r.freeze > 0 { r.freeze } else { r.start })
            .clamp(0, self.ticks)
    }
    pub fn valid_cut(&self, start: Tick, end: Tick, id: &str) -> bool {
        start >= 0 && start < end && end <= self.ticks && self.player(id).is_some()
    }
    pub fn events_in(&self, n: u32, at: Option<Tick>) -> Vec<usize> {
        let ids: Vec<_> = self
            .events
            .iter()
            .enumerate()
            .filter(|(_, e)| e.round == n)
            .map(|(i, _)| i)
            .collect();
        if let Some(tick) = at {
            ids[self.live_range(n, tick)].to_vec()
        } else {
            ids
        }
    }
    pub fn tick_time(&self, t: Tick) -> String {
        format_tick(t, self.rate)
    }
}
pub fn format_tick(t: Tick, rate: f64) -> String {
    let ms = ((t.max(0) as f64) * 1000. / rate).round() as i64;
    format!("{:02}:{:02}.{:03}", ms / 60000, ms / 1000 % 60, ms % 1000)
}
pub fn parse_time(text: &str, rate: f64) -> Option<Tick> {
    let s = text.trim();
    let decimal = |v: &str| !v.is_empty() && v.bytes().all(|c| c.is_ascii_digit());
    let (m, s) = if let Some((m, s)) = s.split_once(':') {
        if !decimal(m) {
            return None;
        };
        (m.parse::<u32>().ok()?, s)
    } else {
        (0, s)
    };
    let (secs, frac) = match s.split_once('.') {
        Some((v, f)) if decimal(f) && f.len() <= 3 => (v, f),
        Some(_) => return None,
        None => (s, "0"),
    };
    if !decimal(secs) || secs.len() > 2 || secs.parse::<u32>().ok()? >= 60 {
        return None;
    }
    let tick = ((m as f64 * 60. + format!("{secs}.{frac}").parse::<f64>().ok()?) * rate).round();
    (tick >= 0. && tick <= Tick::MAX as f64).then_some(tick as Tick)
}
pub fn event_range(
    begin: Tick,
    end: Tick,
    lead: &str,
    tail: &str,
    rate: f64,
    total: Tick,
) -> Option<(Tick, Tick)> {
    let span = |s: &str| {
        let x = s.trim().parse::<f64>().ok()?;
        (x.is_finite() && x >= 0. && (x * rate) <= Tick::MAX as f64)
            .then(|| (x * rate).round() as Tick)
    };
    let a = begin.checked_sub(span(lead)?)?;
    let b = end.checked_add(span(tail)?)?;
    (begin <= end && a >= 0 && a < b && b <= total).then_some((a, b))
}
#[derive(Clone, Copy, Default, Debug, Serialize, Deserialize, PartialEq)]
pub struct Pos {
    pub x: f32,
    pub y: f32,
    pub z: f32,
}
impl Pos {
    pub fn lerp(self, b: Self, t: f32) -> Self {
        Self {
            x: self.x + (b.x - self.x) * t,
            y: self.y + (b.y - self.y) * t,
            z: self.z + (b.z - self.z) * t,
        }
    }
}
#[derive(Clone, Copy, Default, Debug, Serialize, Deserialize)]
pub struct Movement {
    pub tick: Tick,
    pub pos: Pos,
    pub yaw: f32,
    pub flash: f32,
    pub duck: bool,
    pub air: bool,
}
#[derive(Clone, Default, Debug, Serialize, Deserialize)]
pub struct State {
    pub tick: Tick,
    pub alive: bool,
    pub side: u8,
    pub money: i32,
    pub hp: i32,
    pub armor: i32,
    pub helmet: bool,
    pub bomb: bool,
    pub kit: bool,
    pub scope: bool,
    pub defusing: bool,
    pub planting: bool,
    pub hostage: bool,
    pub active: String,
    pub equipment: String,
    pub grenades: String,
    pub pistols: String,
    pub smgs: String,
    pub rifles: String,
    pub heavy: String,
}
impl State {
    pub fn main_and_sidearm(&self) -> (&str, &str) {
        fn held<'a>(groups: &[&'a str], active: &str) -> &'a str {
            let mut guns = groups
                .iter()
                .flat_map(|s| s.split(','))
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let first = guns.next().unwrap_or("");
            guns.find(|n| *n == active).unwrap_or(first)
        }
        let main = held(&[&self.rifles, &self.smgs, &self.heavy], &self.active);
        let pistol = held(&[&self.pistols], &self.active);
        if main.is_empty() {
            (pistol, "")
        } else {
            (main, pistol)
        }
    }
}
#[derive(Clone, Default, Debug, Serialize, Deserialize)]
pub struct Track {
    pub id: String,
    pub name: String,
    pub points: Vec<Movement>,
    pub states: Vec<State>,
}
impl Track {
    pub fn state(&self, t: Tick) -> Option<&State> {
        last_at(&self.states, t, |s| s.tick)
    }
    pub fn sample(&mut self, rate: f64) {
        let step = ((rate / 16.).round() as Tick).max(1);
        if step <= 1 || self.points.len() < 3 {
            return;
        }
        let mut kept = Vec::with_capacity(self.points.len() / step as usize + 8);
        let mut last = 0;
        kept.push(self.points[0]);
        let mut st = 0;
        for (i, p) in self.points.iter().enumerate().skip(1) {
            let prev = &self.points[i - 1];
            let mut changed = p.flash > prev.flash;
            while st < self.states.len() && self.states[st].tick <= p.tick {
                changed |= self.states[st].tick > prev.tick;
                st += 1;
            }
            if changed && last < i - 1 {
                kept.push(*prev);
            }
            if changed || p.tick / step != prev.tick / step || i + 1 == self.points.len() {
                kept.push(*p);
                last = i
            }
        }
        self.points = kept;
    }
    pub fn at(&self, t: Tick, rate: f64) -> Option<Movement> {
        let idx = self.points.partition_point(|v| v.tick <= t);
        let a = *self.points.get(idx.checked_sub(1)?)?;
        if a.tick == t {
            return Some(a);
        }
        let b = *self.points.get(idx)?;
        let gap = b.tick - a.tick;
        if gap > (rate / 4.).ceil() as i32 {
            return Some(Movement { tick: t, ..a });
        }
        let u = (t - a.tick) as f32 / gap as f32;
        let delta = (b.yaw - a.yaw + 180.).rem_euclid(360.) - 180.;
        Some(Movement {
            tick: t,
            pos: a.pos.lerp(b.pos, u),
            yaw: a.yaw + delta * u,
            flash: a.flash + (b.flash - a.flash) * u,
            ..a
        })
    }
}
#[derive(Clone, Default, Debug, Serialize, Deserialize)]
pub struct Shot {
    pub t: Tick,
    pub id: String,
    pub origin: Pos,
    pub yaw: f32,
    pub victims: Vec<String>,
}
#[derive(Clone, Default, Debug, Serialize, Deserialize)]
pub struct Damage {
    pub t: Tick,
    pub victim: String,
    pub before: i32,
    pub after: i32,
    pub amount: f32,
}
impl Damage {
    pub fn remaining(&self, tick: Tick, rate: f64) -> f32 {
        if tick < self.t {
            return 0.;
        }
        let age = (tick - self.t) as f32 / rate as f32;
        let duration = 0.18 * (0.55 + 0.45 * (self.amount / 100.).sqrt());
        let p = ((age - 0.38) / duration).clamp(0., 1.);
        self.amount * (1. - p).powi(2) * (1. + 2. * p)
    }
}
#[derive(Clone, Copy, Default, Debug, Serialize, Deserialize)]
pub struct Score {
    pub t: Tick,
    pub kills: u32,
    pub deaths: u32,
    pub damage: i32,
    pub rounds: u32,
}
impl Score {
    pub fn adr(&self) -> f32 {
        self.damage as f32 / self.rounds.max(1) as f32
    }
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
pub enum Utility {
    Smoke,
    Frag,
    Flash,
    Fire,
    Decoy,
}
impl Utility {
    pub fn parse(name: &str) -> Option<Self> {
        Some(match name {
            "Smoke Grenade" => Self::Smoke,
            "HE Grenade" => Self::Frag,
            "Flashbang" => Self::Flash,
            "Molotov" | "Incendiary Grenade" => Self::Fire,
            "Decoy Grenade" => Self::Decoy,
            _ => return None,
        })
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Flight {
    pub id: String,
    pub kind: Utility,
    pub path: Vec<(Tick, Pos)>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Blast {
    pub t: Tick,
    pub id: String,
    pub kind: Utility,
    pub pos: Pos,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Fire {
    pub z: f32,
    pub hulls: Vec<(Tick, Vec<(f32, f32)>)>,
}
#[derive(Clone, Default, Debug, Serialize, Deserialize)]
pub struct RoundData {
    pub tracks: Vec<Track>,
    pub scores: BTreeMap<String, Vec<Score>>,
    pub damage: Vec<Damage>,
    pub shots: Vec<Shot>,
    pub flights: Vec<Flight>,
    pub blasts: Vec<Blast>,
    pub fires: Vec<Fire>,
}
impl RoundData {
    pub fn score(&self, id: &str, t: Tick) -> Score {
        self.scores
            .get(id)
            .and_then(|v| last_at(v, t, |q| q.t))
            .copied()
            .unwrap_or_default()
    }
    pub fn trail(&self, id: &str, t: Tick, rate: f64) -> f32 {
        self.damage
            .iter()
            .rev()
            .find(|d| d.t <= t && d.victim == id)
            .map_or(0., |d| d.remaining(t, rate))
    }
    pub fn position_tick(&self, tick: Tick, end: Tick, rate: f64) -> Tick {
        let last = self
            .tracks
            .iter()
            .filter_map(|v| v.points.last().map(|m| m.tick))
            .max()
            .unwrap_or(-1);
        if last >= 0 && tick >= end && tick > last && last >= end - (rate / 4.).ceil() as Tick {
            last
        } else {
            tick
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn matching_edges() {
        assert_eq!(parse_time("00:15.375", 64.), Some(984));
        assert_eq!(parse_time("00:19.250", 64.), Some(1232));
        assert_eq!(format_tick(1232, 64.), "00:19.250");
        assert_eq!(
            event_range(1000, 1200, "0.25", "0.50", 64., 1300),
            Some((984, 1232))
        );
        assert_eq!(event_range(1000, 1200, "0.25", "-2", 64., 1300), None);
        assert_eq!(event_range(100, 100, "0", "0", 64., 1000), None);
        for s in ["1:60", "1.2345", "-1", "1e2", "60", ""] {
            assert_eq!(parse_time(s, 64.), None)
        }
    }
    #[test]
    fn assist_does_not_become_a_kill_and_world_is_not_a_nickname() {
        let mut e = Event {
            player: "23".into(),
            name: "World".into(),
            assister: "42".into(),
            victim: "33".into(),
            flash: true,
            ..Default::default()
        };
        assert!(!e.world());
        assert!(!e.death("23"));
        assert!(e.death("33"));
        assert!(e.selectable("42") && !e.pin("42") && !e.selectable("52"));
        e.player = "0".into();
        assert!(e.world() && e.death("42"));
        assert!(!e.pin("42"));
        for kind in [Kind::Plant, Kind::Defuse, Kind::Explode] {
            e.kind = kind;
            assert!(e.pin("52") && !e.world() && !e.death("33"));
        }
    }
    #[test]
    fn tick_clock_at_deadline() {
        let tl = Timeline {
            rate: 64.,
            events: (0..8)
                .map(|tick| Event {
                    tick,
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        };
        assert_eq!(tl.events_in(0, Some(7)), vec![3, 4, 5, 6, 7]);
        assert_eq!(tl.events_in(0, Some(326)), vec![7]);
        assert_eq!(tl.events_in(0, None).len(), 8);
    }
    #[test]
    fn preserve_state_and_flash_transitions() {
        let mut tr = Track {
            states: vec![State {
                tick: 3,
                ..Default::default()
            }],
            points: (0..12)
                .map(|tick| Movement {
                    tick,
                    flash: if tick >= 6 { 1. } else { 0. },
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        };
        tr.sample(64.);
        assert_eq!(
            tr.points.iter().map(|p| p.tick).collect::<Vec<_>>(),
            vec![0, 2, 3, 4, 5, 6, 8, 11]
        );
        assert!(tr.at(12, 64.).is_none());
    }
    #[test]
    fn loss_holds_and_eases() {
        let dmg = Damage {
            amount: 50.,
            ..Default::default()
        };
        assert_eq!(dmg.remaining(24, 64.), 50.);
        assert!(dmg.remaining(29, 64.) < 50.);
        assert_eq!(dmg.remaining(38, 64.), 0.);
    }
}
