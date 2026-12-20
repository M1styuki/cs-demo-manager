//! Deterministic 96×96 effect fields. This is a direct native implementation
//! of TAKE's radar texture, plume and fire equations. No history to warm up.
use crate::model::*;
use std::sync::LazyLock;
pub const SIZE: usize = 96;
const N: usize = SIZE * SIZE;
const P: usize = 128;
const L: f32 = SIZE as f32;
pub type XY = (f32, f32);
pub struct Burst<'a> {
    pub source: &'a Blast,
    pub age: f32,
    pub remaining: f32,
}
pub struct Trail {
    pub kind: Utility,
    pub points: Vec<Pos>,
}
pub struct Field<'a> {
    pub path: &'a [XY],
    pub z: f32,
    pub middle: XY,
    pub age: f32,
    pub remaining: f32,
}
#[derive(Default)]
pub struct Frame<'a> {
    pub bursts: Vec<Burst<'a>>,
    pub trails: Vec<Trail>,
    pub fires: Vec<Field<'a>>,
}
pub fn at(rd: &RoundData, tick: Tick, rate: f32) -> Frame<'_> {
    let mut out = Frame::default();
    let mut moments: Vec<&Blast> = Vec::new();
    for e in &rd.blasts {
        if !moments
            .iter()
            .rev()
            .take_while(|v| v.t == e.t)
            .any(|m| m.kind == e.kind && m.id == e.id)
        {
            moments.push(e)
        }
    }
    let mut ends = vec![None; moments.len()];
    for f in &rd.flights {
        let Some(&(first, _)) = f.path.first() else {
            continue;
        };
        let last = f.path.last().unwrap().0;
        if tick < first {
            continue;
        }
        let activation = moments.iter().position(|e| {
            e.id == f.id && e.kind == f.kind && e.t >= first && (e.t - last) as f32 <= rate
        });
        let end = if let Some(i) = activation {
            let t = moments[i].t;
            if last > t {
                ends[i] = Some(last)
            }
            t
        } else {
            let prev = f.path.iter().rev().nth(1).map_or(last, |s| s.0);
            if (last - prev) as f32 > rate / 2. {
                prev + 1
            } else {
                last + 1
            }
        };
        if tick >= end {
            continue;
        }
        let step = (rate / 28.).round().max(1.) as i32;
        let mut points = vec![];
        let mut next = tick;
        for (i, &(t, p)) in f
            .path
            .iter()
            .enumerate()
            .rev()
            .skip_while(|(_, row)| row.0 > tick)
        {
            if !points.is_empty() && (tick - t) as f32 > rate * 0.9 {
                break;
            }
            if i == 0 || t <= next {
                points.push(p);
                next = t - step
            }
        }
        if !points.is_empty() {
            points.reverse();
            out.trails.push(Trail {
                kind: f.kind,
                points,
            })
        }
    }
    for (i, e) in moments.into_iter().enumerate() {
        if e.t > tick {
            continue;
        }
        let duration = match e.kind {
            Utility::Flash => 0.72,
            Utility::Frag => 0.85,
            Utility::Smoke | Utility::Decoy => ends[i].map_or(1., |v| (v - e.t) as f32 / rate),
            Utility::Fire => 1.,
        };
        let age = (tick - e.t) as f32 / rate;
        if age < duration {
            out.bursts.push(Burst {
                source: e,
                age,
                remaining: duration - age,
            })
        }
    }
    for fire in &rd.fires {
        let Some((last, _)) = fire.hulls.last() else {
            continue;
        };
        if tick > *last {
            continue;
        }
        let i = fire.hulls.partition_point(|p| p.0 <= tick);
        if i == 0 {
            continue;
        }
        let path = &fire.hulls[i - 1].1;
        if path.len() < 3 || path.iter().any(|(x, y)| !x.is_finite() || !y.is_finite()) {
            continue;
        }
        let (x, y) = path.iter().fold((0., 0.), |(a, b), p| (a + p.0, b + p.1));
        let end = fire
            .hulls
            .get(i)
            .filter(|p| p.1.is_empty())
            .map_or(*last + 1, |p| p.0);
        out.fires.push(Field {
            path,
            z: fire.z,
            middle: (x / path.len() as f32, y / path.len() as f32),
            age: (tick - fire.hulls[0].0) as f32 / rate,
            remaining: (end - tick) as f32 / rate,
        })
    }
    out
}
pub fn noise(seed: f32) -> f32 {
    let n = (seed as f64 * 75.371 + 13.129).sin() * 43758.5453;
    (n - n.floor()) as f32
}
pub fn smooth(x: f32) -> f32 {
    let t = x.clamp(0., 1.);
    t * t * (3. - 2. * t)
}
static TILE: LazyLock<Vec<f32>> = LazyLock::new(|| {
    let mut tile = vec![0f32; P * P];
    let mut weight = 1.;
    for step in [32, 16, 8, 4, 2, 1] {
        let count = P / step;
        let grid: Vec<_> = (0..count * count)
            .map(|i| noise((i + 457 * step) as f32) - 0.5)
            .collect();
        for y in 0..P {
            let row = y / step * count;
            let next = (row + count) % grid.len();
            let v = smooth((y % step) as f32 / step as f32);
            for x in 0..P {
                let left = x / step;
                let right = (left + 1) % count;
                let u = smooth((x % step) as f32 / step as f32);
                let a = grid[row + left] * (1. - v) + grid[next + left] * v;
                let b = grid[row + right] * (1. - v) + grid[next + right] * v;
                tile[y * P + x] += (a + (b - a) * u) * weight
            }
        }
        weight *= 0.58
    }
    tile
});
fn turbulence(x: f32, y: f32) -> f32 {
    let tile = &*TILE;
    let (ix, iy) = (x.floor(), y.floor());
    let (u, v) = (x - ix, y - iy);
    let i = ix as i32 as usize & (P - 1);
    let j = iy as i32 as usize & (P - 1);
    let right = (i + 1) & (P - 1);
    let row = j * P;
    let next = ((j + 1) & (P - 1)) * P;
    let a = tile[row + i] * (1. - v) + tile[next + i] * v;
    let b = tile[row + right] * (1. - v) + tile[next + right] * v;
    a + (b - a) * u
}
fn heat(e: f32) -> [f32; 3] {
    [
        149. + 114. * smooth(e * 2.1),
        38. + 201. * smooth((e - 0.16) * 1.12),
        11. + 48. * e + 112. * smooth((e - 0.68) * 2.4),
    ]
}
fn pixel(p: &mut [u8], rgb: [f32; 3], a: f32) {
    p.copy_from_slice(&[
        rgb[2].round() as u8,
        rgb[1].round() as u8,
        rgb[0].round() as u8,
        a.round() as u8,
    ])
}
pub fn cloud(e: &Burst) -> Vec<u8> {
    let mut density = vec![0f32; N];
    let mut pixels = vec![0; N * 4];
    let smoke = e.source.kind == Utility::Smoke;
    let dust = e.source.kind == Utility::Frag;
    let progress = e.age / (e.age + e.remaining);
    let drift = if smoke { e.age } else { 3.8 * progress.sqrt() } * 4.1;
    let seed = e.source.t as f32 + (e.source.pos.x * 11. + e.source.pos.y * 19.).round();
    let a = noise(seed) * 128.;
    let b = noise(seed + 31.) * 128.;
    let erosion = if smoke {
        smooth(1. - e.remaining / 2.6)
    } else {
        progress * progress
    };
    for (i, d) in density.iter_mut().enumerate() {
        let x = (i % SIZE) as f32;
        let y = (i / SIZE) as f32;
        let u = (x + 0.5) * 2. / L - 1.;
        let v = (y + 0.5) * 2. / L - 1.;
        let r2 = u * u + v * v;
        if r2 >= 1. {
            continue;
        }
        let billow = turbulence(x * 1.24 + a + drift * 0.26, y * 1.22 + b + drift);
        let cross = turbulence(
            y * 1.85 + a - drift * 0.72,
            x * 1.76 + b + drift * 0.36 + 13. * billow,
        );
        let wisp = turbulence(
            x * 3.6 - b + 17. * cross,
            y * 3.2 + a + drift * 2.15 - 12. * billow,
        );
        let body = 0.61 - r2 + 0.41 * billow + 0.33 * cross + 0.17 * wisp;
        *d = ((body - erosion * (0.5 + 0.9 * cross)) * smooth((1. - r2) * 6.)).max(0.)
    }
    let hot = 1. - smooth((progress - 0.06) / 0.38);
    let read = |i: usize| density.get(i).copied().unwrap_or(0.);
    for (i, p) in pixels.chunks_exact_mut(4).enumerate() {
        let d = density[i];
        if d <= 0. {
            continue;
        }
        let local = read(i + SIZE + 1) - read(i.wrapping_sub(SIZE + 1));
        let shadow = (read(i.wrapping_sub(5 * (SIZE + 1))) - d).max(0.);
        let diffuse = (0.56 + local * 1.54 - shadow * 1.23 - ((i / SIZE) as f32 / L - 0.5) * 0.6)
            .clamp(0., 1.);
        let opacity = smooth(d / 0.3);
        if dust {
            let energy = hot * (d * 1.62 + local * 0.92);
            let ash = 34. + diffuse * 86.;
            let ember = smooth((energy - 0.09) * 3.3);
            let h = heat(energy);
            let c = [ash + 18. + 132. * energy, ash + 7., ash - 1.];
            pixel(
                p,
                std::array::from_fn(|j| c[j] * (1. - ember) + h[j].clamp(0., 255.) * ember),
                (234. + 21. * ember) * opacity,
            )
        } else {
            let value = if smoke {
                86. + 134. * diffuse + 13. * d
            } else {
                200. + 50. * diffuse
            };
            pixel(
                p,
                [value * 0.94, value, value + 13.],
                if smoke { 251. } else { 158. } * opacity,
            )
        }
    }
    pixels
}
fn extents(points: &[XY]) -> [f32; 4] {
    points.iter().fold(
        [
            f32::INFINITY,
            f32::NEG_INFINITY,
            f32::INFINITY,
            f32::NEG_INFINITY,
        ],
        |[l, r, b, t], &(x, y)| [l.min(x), r.max(x), b.min(y), t.max(y)],
    )
}
pub fn cells(field: &Field) -> Vec<XY> {
    let pts = field.path;
    let mut cells = vec![];
    let [x0, x1, y0, y1] = extents(pts);
    let step = 34f32.max((y1 - y0) * 0.1).max((x1 - x0) * 0.1);
    for i in 0..=(((y1 - y0) / step).floor() as i32).min(10) {
        let row = (y0 / step).ceil() + i as f32;
        let y = row * step;
        let (mut left, mut right) = (f32::INFINITY, f32::NEG_INFINITY);
        for (&(a, b), &(c, d)) in pts.iter().zip(pts.iter().cycle().skip(1)) {
            if (b > y) == (d > y) {
                continue;
            }
            let x = a + (y - b) * (c - a) / (d - b);
            left = left.min(x);
            right = right.max(x)
        }
        let offset = (row as i32 & 1) as f32 * 0.5;
        let start = (left / step - offset).ceil() + offset;
        for j in 0..=10 {
            let x = (start + j as f32) * step;
            if x > right {
                break;
            }
            cells.push((x, y))
        }
    }
    if cells.is_empty() {
        cells.push(field.middle)
    }
    cells
}
pub fn inferno(time: f32, cells: &[XY]) -> (XY, f32, Vec<u8>) {
    let [x0, x1, y0, y1] = extents(cells);
    let left = x0 - 83.;
    let top = y1 + 117.;
    let extent = (x1 - left + 83.).max(top - y0 + 70.);
    let scale = L / extent;
    let mut buf = vec![0f32; N];
    let mut pixels = vec![0; N * 4];
    for &(x, y) in cells {
        let seed = x * 13. + y * 29.;
        let cx = (x - left + (noise(seed) - 0.5) * 24.) * scale;
        let cy = (top - y + (noise(seed + 1.) - 0.5) * 19.) * scale;
        let pulse = (time * (6. + 5. * noise(seed + 2.)) + seed).sin();
        let radius = (35. + noise(seed + 3.) * 17. + pulse * 6.) * scale;
        for y in ((cy - radius * 1.9).floor() as usize)..=((cy + radius) as usize).min(SIZE - 1) {
            let v = (y as f32 - cy) / radius * if (y as f32) < cy { 0.54 } else { 1. };
            for x in ((cx - radius).floor() as usize)..=((cx + radius) as usize).min(SIZE - 1) {
                let u = (x as f32 - cx) / radius;
                let d = (1. - u * u - v * v).max(0.);
                buf[y * SIZE + x] += d * d * (0.86 + pulse * 0.18)
            }
        }
    }
    for (i, p) in pixels.chunks_exact_mut(4).enumerate() {
        let x = (i % SIZE) as f32;
        let y = (i / SIZE) as f32;
        let u = x / scale + left;
        let v = y / scale - top;
        let flow = turbulence(u * 0.35, v * 0.24 + time * 77.);
        let curl = turbulence(u * 0.84 + 8. * flow, v * 0.38 + time * 113.);
        let sx = (x + scale * (flow * 22. + curl * 14.)).round() as i32;
        let sy = (y + scale * (curl * 29. + 5.)).round() as i32;
        if !(0..SIZE as i32).contains(&sx) || !(0..SIZE as i32).contains(&sy) {
            continue;
        }
        let source = buf[sy as usize * SIZE + sx as usize];
        if source == 0. {
            continue;
        }
        let detail = turbulence(u * 1.43 - 13. * curl, v * 1.05 + time * 173.);
        let v = (1. - 1. / (1. + source)) * 1.05 + flow * 0.57 + curl * 0.51 + detail * 0.36;
        let opacity = smooth(source * 2.97) * (0.33 + 0.67 * smooth(v * 2.3));
        pixel(p, heat(v.clamp(0., 1.)), 255. * opacity)
    }
    ((left, top), extent, pixels)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn transition_to_smoke_then_disappear() {
        let p = Pos::default();
        let f = Flight {
            kind: Utility::Smoke,
            id: "a".into(),
            path: vec![(100, p), (156, p), (1420, p)],
        };
        let e = Blast {
            kind: Utility::Smoke,
            id: "a".into(),
            t: 157,
            pos: p,
        };
        let rows = RoundData {
            flights: vec![f],
            blasts: vec![e.clone(), e],
            ..Default::default()
        };
        assert_eq!(at(&rows, 156, 64.).trails.len(), 1);
        let now = at(&rows, 157, 64.);
        assert_eq!(now.bursts.len(), 1);
        assert!(now.trails.is_empty());
        let a = cloud(&at(&rows, 430, 64.).bursts[0]);
        let b = cloud(&at(&rows, 440, 64.).bursts[0]);
        assert_ne!(a, b);
        assert_eq!(a, cloud(&at(&rows, 430, 64.).bursts[0]));
        assert!(at(&rows, 1420, 64.).bursts.is_empty());
    }
    #[test]
    fn inferno_follows_contour() {
        let rows = RoundData {
            fires: vec![Fire {
                z: 0.,
                hulls: vec![
                    (1, vec![(0., 0.), (215., 0.), (220., 130.), (0., 130.)]),
                    (43, vec![]),
                ],
            }],
            ..Default::default()
        };
        let frame = at(&rows, 15, 64.);
        let fire = &frame.fires[0];
        let sources = cells(fire);
        assert!(sources.len() > 5);
        assert!(
            sources
                .iter()
                .all(|&(x, y)| (0.0..=220.).contains(&x) && (0.0..=130.).contains(&y))
        );
        let (_, _, buf) = inferno(fire.age, &sources);
        assert!(buf.chunks_exact(4).any(|p| p[3] > 128));
        assert!(at(&rows, 43, 64.).fires.is_empty());
    }
}
