//! Decode once off the UI thread. Hover samples reuse the same texture and
//! rounded destination bounds, with independent offsets in source texels.
use super::{art, art::Art, draw::*, motion};
use ::image::{Frame, GrayImage, Luma, RgbaImage, imageops};
use gpui_kit::*;
use std::sync::Arc;
#[derive(Clone, Hash)]
enum Style {
    Tile(String),
    Radar(String),
    Amber,
    Indigo,
    Light(u32, u8),
}
struct Surface;
impl Asset for Surface {
    type Source = Style;
    type Output = Option<Arc<RenderImage>>;
    fn load(style: Style, _cx: &mut App) -> impl Future<Output = Self::Output> + Send + 'static {
        async move {
            let mut out = match &style {
                Style::Tile(file) | Style::Radar(file) => {
                    let data = Art.load(&file).ok()??;
                    let raw = ::image::load_from_memory(&data).ok()?.to_rgba8();
                    if matches!(style, Style::Tile(_)) {
                        shade(raw)
                    } else {
                        radar(raw)
                    }
                }
                Style::Light(c, profile) => {
                    let col = c.to_be_bytes();
                    RgbaImage::from_fn(96, 96, |x, y| {
                        let d = ((x as f32 - 47.5).hypot(y as f32 - 47.5) / 48.).min(1.);
                        let falloff = match profile {
                            1 => (1. - d * d).powf(1.9),
                            2 => 1. - d.powi(5),
                            3 => (1. - ((d - 0.87) * 9.).abs()).max(0.),
                            _ => (1. - d).powf(1.45),
                        };
                        ::image::Rgba([col[1], col[2], col[3], (falloff * 255.).round() as u8])
                    })
                }
                _ => {
                    let warm = matches!(style, Style::Amber);
                    let col = if warm { [237, 170, 64] } else { [84, 124, 226] };
                    RgbaImage::from_fn(400, 300, |x, y| {
                        let x = (x as f32 / 400. - if warm { 1.02 } else { 0.03 })
                            / if warm { 0.76 } else { 0.88 };
                        let y = (y as f32 / 300. + if warm { 0.18 } else { 0.13 })
                            / if warm { 0.62 } else { 0.78 };
                        let a = (1. - x.hypot(y) / if warm { 0.92 } else { 0.86 }).max(0.)
                            * if warm { 16. } else { 36. };
                        ::image::Rgba([col[0], col[1], col[2], a as u8])
                    })
                }
            };
            for p in out.chunks_exact_mut(4) {
                p.swap(0, 2)
            }
            Some(Arc::new(RenderImage::new(vec![Frame::new(out)])))
        }
    }
}
fn shade(mut src: RgbaImage) -> RgbaImage {
    let height = src.height() as f32;
    let visible = (src.width() as f32 / 1.88).min(height);
    let offset = (height - visible) * 0.5;
    for (_, y, p) in src.enumerate_pixels_mut() {
        let v = ((y as f32 + 0.5 - offset) / visible).clamp(0., 1.);
        let a = if v < 0.29 {
            156. * (1. - v / 0.29)
        } else if v < 0.39 {
            0.
        } else if v < 0.61 {
            64. * (v - 0.39) / 0.22
        } else if v < 0.82 {
            64. + 117. * (v - 0.61) / 0.21
        } else {
            181. + 69. * (v - 0.82) / 0.18
        };
        let dark = if v < 0.29 {
            [12., 17., 27.]
        } else if v < 0.71 {
            [16., 20., 28.]
        } else if v < 0.9 {
            [12., 16., 23.]
        } else {
            [9., 12., 18.]
        };
        let avg = p[0] as f32 * 0.213 + p[1] as f32 * 0.715 + p[2] as f32 * 0.072;
        for i in 0..3 {
            let c = ((p[i] as f32 * 1.05 - avg * 0.05 - 127.5) * 1.05 + 127.5).clamp(0., 255.);
            p[i] = (c + (dark[i] - c) * (a / 255.)) as u8;
        }
    }
    src
}
fn radar(src: RgbaImage) -> RgbaImage {
    let (w, h) = src.dimensions();
    let mask = GrayImage::from_fn(w / 4, h / 4, |x, y| {
        Luma([src.get_pixel(x * 4, y * 4).0[3]])
    });
    let blurred = imageops::blur(&mask, 5.8);
    let sample = |x: u32, y: i32| {
        if y >= 0 && y < h as i32 {
            src.get_pixel(x, y as u32)[3] as f32 / 255.
        } else {
            0.
        }
    };
    RgbaImage::from_fn(w, h, |x, y| {
        let [r, g, b, a] = src.get_pixel(x, y).0.map(f32::from);
        let fg = [
            r * 0.72 + g * 0.31 + b * 0.1 + 0.255,
            r * 0.18 + g * 0.83 + b * 0.19 + 3.825,
            r * 0.14 + g * 0.44 + b * 0.73 + 8.925,
        ];
        let mut ta = a / 255.;
        let mut sum = fg.map(|v| ta * v.min(255.));
        let shadow = blurred.get_pixel(
            (x / 4).min(w / 4 - 1),
            (y.saturating_sub(h / 50) / 4).min(h / 4 - 1),
        )[0] as f32
            / 255.;
        for (color, alpha) in [
            ([205., 224., 255.], sample(x, y as i32 + 2) * 0.24),
            ([18., 24., 36.], sample(x, y as i32 - 5) * 0.81),
            ([3., 7., 25.], shadow * 0.49),
        ] {
            let delta = (1. - ta) * alpha;
            ta += delta;
            for i in 0..3 {
                sum[i] += color[i] * delta
            }
        }
        let [r, g, b] = sum.map(|v| (v / ta.max(0.0001)).round() as u8);
        ::image::Rgba([r, g, b, (ta * 255.).round() as u8])
    })
}
impl Board {
    fn surface(&mut self, r: Box2, key: Style, radius: f32, crop: motion::Crop) {
        let opacity = crop.opacity;
        let tile = canvas(
            move |_, w, cx| w.use_asset::<Surface>(&key, cx).flatten(),
            move |bounds, image, win, _| {
                let Some(image) = image else { return };
                let mut region = bounds;
                if crop.x > 0. || crop.y > 0. {
                    let dim = image.size(0);
                    let (sw, sh) = (dim.width.0 as f32, dim.height.0 as f32);
                    let dx = f32::from(bounds.size.width) / (sw - 2. * crop.x).max(1.);
                    let dy = f32::from(bounds.size.height) / (sh - 2. * crop.y).max(1.);
                    region.origin.x += px(-crop.x * dx);
                    region.origin.y += px(-crop.y * dy);
                    region.size = size(px(sw * dx), px(sh * dy));
                }
                let _ = win.paint_image(bounds, region, px(radius).into(), image, 0, false);
            },
        )
        .absolute()
        .left(px(r.x))
        .top(px(r.y))
        .w(px(r.w))
        .h(px(r.h));
        if opacity >= 1. {
            self.push(tile)
        } else {
            self.push(div().absolute().size_full().opacity(opacity).child(tile))
        }
    }
    fn uncropped(&mut self, r: Box2, key: Style, opacity: f32) {
        self.surface(
            r,
            key,
            0.,
            motion::Crop {
                opacity,
                ..Default::default()
            },
        )
    }
    pub fn light(&mut self, r: Box2, color: u32, profile: u8, a: f32) {
        if a > 0.005 && r.w > 0.4 && r.h > 0.4 {
            self.uncropped(r, Style::Light(color, profile), a.min(1.))
        }
    }
    pub fn thumbnail(&mut self, r: Box2, path: String, zoom: f32) {
        let Some(src) = art::thumbnail_size(&path) else {
            return;
        };
        let key = Style::Tile(path);
        for crop in motion::crops(src, (r.w, r.h), zoom) {
            if crop.opacity > 0. {
                self.surface(r, key.clone(), 8., crop);
            }
        }
    }
    pub fn radar(&mut self, r: Box2, path: String) {
        self.uncropped(r, Style::Radar(path), 1.)
    }
    pub fn backdrop(&mut self, r: Box2) {
        self.uncropped(r, Style::Indigo, 1.);
        self.uncropped(r, Style::Amber, 1.)
    }
}
