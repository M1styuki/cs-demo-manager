//! Event lifetimes follow demo ticks. The short slide between list positions
//! follows wall time, independently of the playback speed or a stalled parser.
use crate::model::{Tick, Timeline};
use std::ops::Range;
use std::time::Instant;

impl Timeline {
    /// Range within one round, not indices into the whole match. When empty,
    /// the start is the slot that the next event will occupy.
    pub fn live_range(&self, round: u32, tick: Tick) -> Range<usize> {
        let mut end = 0usize;
        let mut first = 0;
        for e in self
            .events
            .iter()
            .take_while(|e| e.tick <= tick)
            .filter(|e| e.round == round)
        {
            end += 1;
            if (i64::from(tick) - i64::from(e.tick)) as f64 >= self.rate * 5. {
                first = end;
            }
        }
        first.max(end.saturating_sub(5))..end
    }
}

fn curve(t: f32, x1: f32, y1: f32, x2: f32) -> f32 {
    if t <= 0. {
        return 0.;
    }
    if t >= 1. {
        return 1.;
    }
    let bezier = |s: f32, a: f32, b: f32| 3. * s * (1. - s) * ((1. - s) * a + s * b) + s * s * s;
    let (mut lo, mut hi) = (0., 1.);
    for _ in 0..12 {
        let mid = (lo + hi) * 0.5;
        if bezier(mid, x1, x2) < t {
            lo = mid
        } else {
            hi = mid
        }
    }
    bezier((lo + hi) * 0.5, y1, 1.)
}

#[derive(Default)]
pub struct Motion {
    round: Option<u32>,
    playing: bool,
    tick: Tick,
    start: Option<Instant>,
    from: f32,
    to: f32,
    delay: f32,
    pub shift: f32,
    pub reveal: f32,
    pub live: Range<usize>,
}
impl Motion {
    pub fn update(
        &mut self,
        now: Instant,
        round: u32,
        tick: Tick,
        live: Range<usize>,
        play: bool,
    ) -> bool {
        let next = if play { live.start as f32 } else { 0. };
        if self.round != Some(round) || (!play && tick != self.tick && !self.playing) {
            self.start = None;
            self.shift = next;
        } else if play != self.playing || self.to != next {
            self.start = Some(now);
            self.from = self.shift;
            self.delay = if !play && !live.is_empty() && self.from > 0.001 {
                0.23
            } else {
                0.
            };
        }
        self.to = next;
        self.playing = play;
        self.round = Some(round);
        self.tick = tick;
        self.live = live;
        let age = self
            .start
            .map_or(1., |v| now.saturating_duration_since(v).as_secs_f32());
        let time = if play {
            (age - 0.095) / 0.2
        } else {
            age / 0.23
        };
        let t = curve(time, 0.23, 0.82, 0.24);
        self.shift = self.from + (next - self.from) * t;
        self.reveal = if play {
            0.
        } else {
            curve((age - self.delay) / 0.155, 0.25, 0.1, 0.25)
        };
        if age >= if play { 0.295 } else { self.delay + 0.155 } {
            self.start = None
        }
        self.start.is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Event;
    use std::time::Duration;
    #[test]
    fn round_order_uses_demo_time_even_during_seeks() {
        let mut t = Timeline {
            rate: 64.,
            events: (0..8)
                .map(|tick| Event {
                    tick,
                    round: 1,
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        };
        t.events.push(Event {
            tick: 330,
            round: 2,
            ..Default::default()
        });
        assert_eq!(t.live_range(1, 7), 3..8);
        assert_eq!(t.live_range(1, 326), 7..8);
        assert_eq!(t.live_range(1, 327), 8..8);
        assert_eq!(t.live_range(2, 329), 0..0);
        assert_eq!(t.live_range(2, 330), 0..1);
        assert_eq!(t.live_range(1, 2), 0..3);
    }
    #[test]
    fn live_rows_settle_before_the_rest_appear() {
        let now = Instant::now();
        let at = |ms| now + Duration::from_millis(ms);
        let mut motion = Motion::default();
        motion.update(now, 1, 60, 3..5, true);
        assert_eq!(motion.shift, 3.);
        assert!(motion.update(at(10), 1, 60, 3..5, false));
        motion.update(at(130), 1, 60, 3..5, false);
        assert!((0.0..3.).contains(&motion.shift));
        assert_eq!(motion.reveal, 0.);
        motion.update(at(241), 1, 60, 3..5, false);
        assert!(motion.shift.abs() < 0.001 && motion.reveal < 0.02);
        assert!(!motion.update(at(396), 1, 60, 3..5, false));
        assert_eq!(motion.reveal, 1.);
        motion.update(at(400), 1, 60, 3..5, true);
        motion.update(at(494), 1, 68, 3..5, true);
        assert_eq!(motion.shift, 0.);
        motion.update(at(696), 1, 82, 3..5, true);
        assert_eq!(motion.shift, 3.);
        motion.update(at(699), 2, 200, 0..1, true);
        assert_eq!(motion.shift, 0.);
        motion.update(at(700), 2, 200, 0..1, false);
        motion.update(at(710), 2, 18, 0..0, false);
        assert_eq!(motion.reveal, 1.);
    }
}
