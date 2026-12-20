//! Dialog backdrop. GPUI exposes rendering the *previous TAKE scene* offscreen
//! through its test-support feature. No screen capture and no files on disk.
//! One small texture lives for the modal's lifetime, including nested pickers.
use super::*;
use ::image::{Frame, imageops};

pub(super) struct Frost {
    started: Instant,
    texture: Option<Arc<RenderImage>>,
    size: (f32, f32),
}
impl Frost {
    fn new(w: &Window, width: f32, height: f32) -> Self {
        let scale = w.scale_factor();
        let texture = w.render_to_image().ok().and_then(|pixels| {
            let real_w = ((width * scale).round() as u32).min(pixels.width());
            let real_h = ((height * scale).round() as u32).min(pixels.height());
            if real_w < 32 || real_h < 32 {
                return None;
            }
            let scene = imageops::crop_imm(&pixels, 0, 0, real_w, real_h);
            let reduced = imageops::thumbnail(
                &*scene,
                (width / 3.).ceil() as u32,
                (height / 3.).ceil() as u32,
            );
            let mut blurred = imageops::blur(&reduced, 1.30);
            for pixel in blurred.pixels_mut() {
                pixel.0.swap(0, 2)
            }
            Some(Arc::new(RenderImage::new(vec![Frame::new(blurred)])))
        });
        Self {
            texture,
            started: Instant::now(),
            size: (width, height),
        }
    }
}
impl Take {
    pub(super) fn modal(&self) -> bool {
        self.review.is_some()
            || self.popup.as_ref().is_some_and(|p| {
                matches!(
                    p.menu,
                    Menu::Rounds
                        | Menu::Help
                        | Menu::Queue
                        | Menu::EventForm
                        | Menu::Events(_)
                        | Menu::PickRound
                        | Menu::PickSide
                )
            })
    }
    pub(super) fn blur_scene(&mut self, b: &mut Board, w: &mut Window) -> bool {
        if !self.modal() {
            if let Some(f) = self.frost.take()
                && let Some(image) = f.texture
            {
                let _ = w.drop_image(image);
            }
            return false;
        }
        let state = self.frost.get_or_insert_with(|| Frost::new(w, b.w, b.h));
        if state.size != (b.w, b.h) {
            return false;
        }
        let Some(image) = state.texture.clone() else {
            return false;
        };
        let canvas = canvas(
            |_, _, _| (),
            move |bounds, _, w, _| {
                let _ = w.paint_image(bounds, bounds, px(0.).into(), image, 0, false);
            },
        )
        .absolute()
        .size_full();
        b.push(canvas);
        true
    }
    pub(super) fn show_modal(&self, b: &mut Board, start: usize, w: &mut Window) {
        let Some(f) = &self.frost else { return };
        let t = f.started.elapsed().as_secs_f32() / 0.16;
        if t >= 1. {
            return;
        }
        let fade = 1. - (1. - t).powi(4);
        let contents = b.scene.split_off(start);
        b.push(
            div()
                .absolute()
                .top(px(5. * (1. - fade)))
                .left_0()
                .size_full()
                .opacity(fade)
                .children(contents),
        );
        w.request_animation_frame();
    }
}
