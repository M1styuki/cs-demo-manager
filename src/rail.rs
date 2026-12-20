//! One continuous time domain. Segment endpoints always represent actual ticks;
//! only the clickable label bounds borrow space from adjacent rounds.
use crate::model::{Event, Kind, Tick, Timeline};

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct View {
    pub lo: f64,
    pub hi: f64,
}
impl View {
    pub fn full(tl: &Timeline) -> Self {
        Self {
            lo: 0.,
            hi: tl.ticks.max(1) as f64,
        }
    }
    pub fn span(self) -> f64 {
        (self.hi - self.lo).max(1.)
    }
    pub fn center(self) -> f64 {
        (self.lo + self.hi) / 2.
    }
    pub fn scale(self, tl: &Timeline) -> f64 {
        (tl.ticks as f64 / self.span()).max(1.)
    }
    pub fn contains(self, t: Tick) -> bool {
        t as f64 >= self.lo && t as f64 <= self.hi
    }
    pub fn x(self, t: f64, w: f32) -> f32 {
        ((t - self.lo) / self.span()) as f32 * w
    }
    pub fn tick(self, x: f32, width: f32) -> Tick {
        let t = (self.lo + (x / width.max(1.)).clamp(0., 1.) as f64 * self.span()).round();
        t.min(self.hi.floor()).max(self.lo.ceil()) as Tick
    }
    pub fn frame(tl: &Timeline, center: f64, span: f64) -> Self {
        let total = tl.ticks.max(1) as f64;
        let span = span.min(total).max(1f64.max(tl.rate / 2.).min(total));
        let lo = (center - span / 2.).clamp(0., (total - span).max(0.));
        Self { lo, hi: lo + span }
    }
    pub fn pan(self, tl: &Timeline, delta: f64) -> Self {
        Self::frame(tl, self.center() + delta, self.span())
    }
    pub fn zoom(self, tl: &Timeline, steps: f64, frac: f64, anchor: Option<Tick>) -> Self {
        let frac = frac.clamp(0., 1.);
        let x = anchor.map_or(self.lo + frac * self.span(), |v| v as f64);
        let scale = ((self.scale(tl) + steps * 0.5) * 1e4).round() / 1e4;
        if scale < 1.0008 {
            return Self::full(tl);
        }
        let span = (tl.ticks as f64 / scale).max(tl.rate / 2.).max(1.);
        Self::frame(tl, x + span * (0.5 - frac), span)
    }
    pub fn round(tl: &Timeline, i: usize) -> Self {
        if i >= tl.rounds.len() {
            return Self::full(tl);
        }
        let start = if i == 0 { 0 } else { tl.rounds[i].start };
        let end = tl.rounds.get(i + 1).map_or(tl.ticks, |r| r.start);
        let pad = ((end - start) as f64 * 0.074).round() as i32;
        let lo = start.saturating_sub(pad).max(0) as f64;
        let hi = end.saturating_add(pad).min(tl.ticks) as f64;
        Self::frame(tl, (lo + hi) / 2., hi - lo)
    }
    pub fn selection(tl: &Timeline, a: Tick, b: Tick) -> Self {
        Self::frame(tl, (a as f64 + b as f64) / 2., (b - a) as f64 * 1.22)
    }
    pub fn cluster(tl: &Timeline, ids: &[usize], width: f32) -> Self {
        if ids.len() < 2 {
            return Self::full(tl);
        }
        let first = tl.events[ids[0]].tick;
        let last = tl.events[*ids.last().unwrap()].tick;
        let span = (last - first).max(1) as f64;
        let pad = tl.rate.max(span * 0.22);
        let shortest = ids
            .windows(2)
            .map(|p| tl.events[p[1]].tick - tl.events[p[0]].tick)
            .filter(|v| *v > 0)
            .min()
            .unwrap_or(i32::MAX) as f64;
        let window = (span * 1.15).max((span + 2. * pad).min(shortest * width as f64 / 32.));
        Self::frame(tl, (first as f64 + last as f64) / 2., window)
    }
    pub fn ruler(self, rate: f64, width: f32) -> Vec<(f32, String)> {
        let min = self.span() * 84. / (width.max(1.) as f64 * rate);
        let step = [
            0.1, 0.2, 0.5, 1., 2., 5., 10., 15., 20., 30., 60., 120., 180., 300., 600.,
        ]
        .into_iter()
        .find(|s| *s >= min)
        .unwrap_or((min / 60.).ceil() * 60.);
        let div = if step == 2. || step == 0.2 { 4 } else { 5 };
        let minor = step * rate / div as f64;
        ((self.lo / minor).ceil() as i64..=(self.hi / minor).floor() as i64)
            .map(|i| {
                let t = i as f64 * minor;
                let ms = (t * 1000. / rate).round() as u64;
                let mut text = String::new();
                if i % div == 0 {
                    text = format!("{:02}:{:02}", ms / 60000, ms / 1000 % 60);
                    if step < 1. {
                        text.push_str(&format!(".{}", ms % 1000 / 100))
                    }
                }
                (self.x(t, width), text)
            })
            .collect()
    }
}
#[derive(Clone, Debug)]
pub struct Section {
    pub index: usize,
    pub start: f32,
    pub end: f32,
    pub left: f32,
    pub right: f32,
    pub row: usize,
}
fn fit_row(xs: &[f32], w: f32, space: f32) -> Vec<f32> {
    if xs.is_empty() {
        return vec![];
    }
    let mut blocks: Vec<(usize, usize, f32)> = vec![];
    for (i, x) in xs.iter().enumerate() {
        let (mut a, mut y) = (i, *x - i as f32 * space);
        while let Some(&(begin, end, mean)) = blocks.last() {
            if mean <= y {
                break;
            }
            blocks.pop();
            y = (mean * (end + 1 - begin) as f32 + y * (i + 1 - a) as f32) / (i + 1 - begin) as f32;
            a = begin;
        }
        blocks.push((a, i, y));
    }
    let mut positions = vec![0.; xs.len()];
    let max = w - space / 2. - (xs.len() - 1) as f32 * space;
    for (start, end, y) in blocks {
        for i in start..=end {
            positions[i] = y.max(space / 2.).min(max) + i as f32 * space
        }
    }
    positions
}
pub fn sections(tl: &Timeline, view: View, w: f32) -> Vec<Section> {
    let w = w.max(1.);
    let boundary = |i: usize| {
        if i == 0 {
            0
        } else {
            tl.rounds.get(i).map_or(tl.ticks, |v| v.start)
        }
    };
    let px = |i| view.x(boundary(i) as f64, w).clamp(0., w);
    let mut v: Vec<_> = (0..tl.rounds.len())
        .filter_map(|i| {
            let a = px(i);
            let b = px(i + 1);
            (b > a).then_some(Section {
                index: i,
                start: a,
                end: b,
                left: a,
                right: b,
                row: 0,
            })
        })
        .collect();
    if v.is_empty() {
        return v;
    }
    let compressed = v.iter().skip(1).any(|s| {
        ((boundary(s.index + 1) - boundary(s.index - 1)) as f64) < 17. * view.span() / w as f64
    });
    if !compressed && v.len() as f32 * 17. <= w {
        let space = (w * 0.72 / v.len() as f32).clamp(17., 21.);
        let points = v
            .iter()
            .skip(1)
            .map(|s| s.start - space / 2.)
            .collect::<Vec<_>>();
        let centers = fit_row(&points, w - space, space);
        for (i, s) in v.iter_mut().enumerate() {
            s.left = if i == 0 {
                0.
            } else {
                centers[i - 1] + space / 2.
            };
            s.right = centers.get(i).map_or(w, |c| *c + space / 2.)
        }
    } else {
        let rows = v.len().div_ceil((w / 21.).floor().max(1.) as usize).max(2);
        let space = (w / v.len().div_ceil(rows) as f32).min(26.);
        for row in 0..rows {
            let xs = v
                .iter()
                .skip(row)
                .step_by(rows)
                .map(|s| (s.start + s.end) / 2.)
                .collect::<Vec<_>>();
            for (j, c) in fit_row(&xs, w, space).into_iter().enumerate() {
                let s = &mut v[row + j * rows];
                s.left = c - space / 2.;
                s.right = c + space / 2.;
                s.row = row;
            }
        }
    }
    v
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Lane {
    Kill,
    Death,
    Objective,
}
#[derive(Clone, Debug)]
pub struct Marker {
    pub x: f32,
    pub lane: Lane,
    pub ids: Vec<usize>,
    pub left: f32,
    pub right: f32,
}
pub fn markers(tl: &Timeline, view: View, width: f32, player: &str, all: bool) -> Vec<Marker> {
    let mut out: Vec<Marker> = vec![];
    let mut group: Option<usize> = None;
    let events = tl
        .events
        .iter()
        .enumerate()
        .filter(|(_, e)| view.contains(e.tick) && (all || e.pin(player)))
        .collect::<Vec<_>>();
    let density = events.len() as f32 / width.max(1.);
    let merge = (4. + 48. * density).min(14.);
    let mut prev: [Option<usize>; 3] = [None; 3];
    for (i, e) in events {
        let lane = if e.death(player) {
            Lane::Death
        } else if e.kind == Kind::Kill {
            Lane::Kill
        } else {
            Lane::Objective
        };
        if density * 34. > 1. && lane == Lane::Objective {
            continue;
        }
        let x = view.x(e.tick as f64, width);
        if lane == Lane::Kill {
            if let Some(g) = group
                && tl.events[out[g].ids[0]].round == e.round
                && x - out[g].x < merge
            {
                out[g].ids.push(i);
                continue;
            }
            group = Some(out.len())
        }
        let mut m = Marker {
            x,
            lane,
            ids: vec![i],
            left: 10.5,
            right: 10.5,
        };
        if let Some(p) = prev[lane as usize] {
            let half = ((x - out[p].x) / 2.).clamp(0., 10.5);
            out[p].right = half;
            m.left = half;
        }
        prev[lane as usize] = Some(out.len());
        out.push(m);
    }
    out
}
pub fn player_event(e: &Event, player: &str) -> bool {
    e.kind == Kind::Kill
        && (e.victim == player
            || e.player == player && (e.side == 0 || e.target_side == 0 || e.side != e.target_side))
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Round;
    fn timeline() -> Timeline {
        Timeline {
            ticks: 1000,
            rate: 64.,
            events: [100, 140, 180, 220]
                .into_iter()
                .map(|tick| Event {
                    tick,
                    round: 1,
                    player: "1".into(),
                    victim: "2".into(),
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        }
    }
    #[test]
    fn at_same_scale_anchors_never_move() {
        let mut tl = timeline();
        let v = View::full(&tl);
        let result = markers(&tl, v, 100., "1", true);
        assert_eq!(
            result
                .iter()
                .map(|m| (m.x, m.ids.len()))
                .collect::<Vec<_>>(),
            [(10., 2), (18., 2)]
        );
        assert_eq!(markers(&tl, v, 200., "1", true).len(), 4);
        tl.events[1].round = 2;
        tl.events[2].victim = "1".into();
        assert_eq!(markers(&tl, v, 60., "1", true).len(), 4);
    }
    #[test]
    fn same_tick_preserves_order_deaths_and_rounds() {
        let mut t = timeline();
        for e in &mut t.events {
            e.tick = 112
        }
        t.events[2].victim = "1".into();
        t.events[3].round = 2;
        let m = markers(&t, View::full(&t), 900., "1", false);
        assert_eq!(
            m.iter().map(|x| x.ids.clone()).collect::<Vec<_>>(),
            vec![vec![0, 1], vec![2], vec![3]]
        );
        assert_eq!(m[1].lane, Lane::Death);
        let zoom = View::cluster(&t, &m[0].ids, 900.);
        assert!(zoom.contains(112) && zoom.span() >= 32.);
    }
    #[test]
    fn compact_hides_all_objectives() {
        let mut tl = timeline();
        for e in &mut tl.events[1..] {
            e.kind = Kind::Defuse
        }
        let v = View::full(&tl);
        assert_eq!(markers(&tl, v, 100., "1", false).len(), 1);
        assert_eq!(markers(&tl, v, 400., "1", false).len(), 4);
    }
    #[test]
    fn zoom_linear_and_precise() {
        let t = timeline();
        let v = View::full(&t);
        let one = v.zoom(&t, 1., 0.3, None);
        assert!((one.scale(&t) - 1.5).abs() < 1e-6);
        let two = one.zoom(&t, 1., 0.3, None);
        assert_eq!(two.tick(300., 1000.), 300);
        assert!((two.scale(&t) - 2.).abs() < 1e-6);
        assert_eq!(two.zoom(&t, -2., 0.3, None), v);
    }
    #[test]
    fn all_rounds_can_be_selected() {
        let mut t = timeline();
        t.rounds = (0..80)
            .map(|i| Round {
                n: i + 1,
                start: (i * 12) as i32,
                ..Default::default()
            })
            .collect();
        let ss = sections(&t, View::full(&t), 720.);
        assert_eq!(ss.len(), 80);
        assert!(
            ss.iter()
                .all(|s| s.left >= -0.1 && s.right <= 720.1 && s.right > s.left)
        );
    }
}
