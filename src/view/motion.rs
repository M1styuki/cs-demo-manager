//! Small, frame-rate-independent pieces of the library and transport layout.
use std::time::Instant;

#[derive(Clone, Copy)]
pub(crate) struct Zoom {
    pub sampled: Instant,
    pub value: f32,
    velocity: f32,
    target: f32,
}

impl Zoom {
    pub fn enter(now: Instant) -> Self {
        Self {
            sampled: now,
            value: 0.,
            velocity: 0.,
            target: 1.,
        }
    }

    pub fn moving(&self) -> bool {
        self.value != self.target || self.velocity != 0.
    }

    pub fn update(&mut self, now: Instant, over: bool) {
        // Integrate the old target up to the instant of the change. Both
        // position and velocity survive a mid-transition direction change.
        let dt = now.saturating_duration_since(self.sampled).as_secs_f32();
        let omega = if self.target == 0. { 23. } else { 20. };
        let error = self.value - self.target;
        let step = (self.velocity + omega * error) * dt;
        let decay = (-omega * dt).exp();
        self.value = (self.target + (error + step) * decay).clamp(0., 1.);
        self.velocity = (self.velocity - omega * step) * decay;
        if (self.value - self.target).abs() < 0.0008 && self.velocity.abs() < 0.02 {
            self.value = self.target;
            self.velocity = 0.;
        }
        self.sampled = now;
        self.target = if over { 1. } else { 0. };
    }
}

#[derive(Clone, Copy, Default)]
pub(crate) struct Crop {
    pub x: f32,
    pub y: f32,
    pub opacity: f32,
}

/// GPUI rounds the origin and extent of a source tile separately. Always
/// remove the same whole number of texels from both sides, then interpolate
/// the three nearest crops of the same GPU texture for fractional positions.
pub(crate) fn crops(src: (f32, f32), dst: (f32, f32), progress: f32) -> [Crop; 3] {
    let (w, h) = src;
    let (dw, dh) = dst;
    let cover = (w / dw).min(h / dh);
    let inset = |full: f32, visible: f32| {
        let start = ((full - visible) * 0.5).round().max(0.);
        let end = ((full - visible / 1.023) * 0.5).round();
        start + (end - start) * progress
    };
    let x = inset(w, dw * cover);
    let y = inset(h, dh * cover);
    let (u, v) = (x.fract(), y.fract());
    let (x, y) = (x.floor(), y.floor());
    let (a, b) = if u > v { (1., 0.) } else { (0., 1.) };
    let mut layers = [
        Crop {
            x,
            y,
            opacity: 1. - u.max(v),
        },
        Crop {
            x: x + a,
            y: y + b,
            opacity: (u - v).abs(),
        },
        Crop {
            x: x + 1.,
            y: y + 1.,
            opacity: u.min(v),
        },
    ];
    // Paint the dominant sample first. Convert interpolation weights to
    // source-over opacity so the image stays opaque throughout the blend.
    layers.sort_unstable_by(|a, b| b.opacity.total_cmp(&a.opacity));
    let mut sum = 0.;
    for layer in &mut layers {
        sum += layer.opacity;
        layer.opacity /= sum;
    }
    layers
}

pub(crate) fn clock_width(size: f32, digits: usize) -> f32 {
    advance(size, true) * digits as f32 + advance(size, false)
}

pub(crate) fn advance(size: f32, digit: bool) -> f32 {
    size * if digit { 0.65 } else { 0.31 }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn reversing_does_not_jump_or_restart() {
        let start = Instant::now();
        let at = |ms| start + Duration::from_millis(ms);
        let mut z = Zoom::enter(start);
        for (ms, over) in [(110, false), (190, true), (430, false)] {
            z.update(at(ms), !over);
            let before = (z.value, z.velocity);
            z.update(at(ms), over);
            assert!((before.0 - z.value).abs() < 1e-6);
            assert_eq!(before.1, z.velocity);
        }
        z.update(at(1200), false);
        assert!(!z.moving());
        assert_eq!(z.value, 0.);
    }

    #[test]
    fn fractional_frames_stay_centered_and_opaque() {
        for src in [(600., 337.), (600., 338.)] {
            for dst in [(280., 176.), (440., 232.), (496.5, 264.)] {
                let [start, ..] = crops(src, dst, 0.);
                let [end, ..] = crops(src, dst, 1.);
                for frame in 0..=144 {
                    let t = frame as f32 / 144.;
                    let (mut x, mut y, mut alpha) = (0., 0., 0.);
                    for c in crops(src, dst, t) {
                        assert_eq!((c.x.fract(), c.y.fract()), (0., 0.));
                        x += (c.x - x) * c.opacity;
                        y += (c.y - y) * c.opacity;
                        alpha += (1. - alpha) * c.opacity;
                    }
                    assert_eq!(alpha, 1.);
                    assert!((x - (start.x + (end.x - start.x) * t)).abs() < 0.0001);
                    assert!((y - (start.y + (end.y - start.y) * t)).abs() < 0.0001);
                }
            }
        }
    }

    #[test]
    fn clock_cells_fit_even_past_one_hundred_minutes() {
        for text in ["00:00", "11:11", "88:88", "99:59", "100:00", ".001", ".888"] {
            let width: f32 = text.chars().map(|c| advance(18., c.is_ascii_digit())).sum();
            assert!((width - clock_width(18., text.len() - 1)).abs() < 0.0001);
        }
    }
}
