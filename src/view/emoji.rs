//! DirectWrite's legacy COLR layers only contain the silhouette of some
//! Segoe UI Emoji glyphs. Let the system's colour text renderer resolve those
//! glyphs, retaining GPUI's shaping, advances and bidi fallback for names.
use super::*;
use ::image::{Frame, RgbaImage};
use ::windows::{
    Win32::{
        Foundation::RPC_E_CHANGED_MODE,
        Graphics::{
            Direct2D::{Common::*, *},
            DirectWrite::*,
            Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM,
            Imaging::*,
        },
        System::Com::*,
    },
    core::{Result as WinResult, w},
};
use std::cell::RefCell;

const D: u32 = 64;
struct Apartment(bool);
impl Drop for Apartment {
    fn drop(&mut self) {
        if self.0 {
            unsafe { CoUninitialize() }
        }
    }
}
fn glyph(text: &str) -> WinResult<Arc<RenderImage>> {
    // SAFETY: all COM calls and releases happen in this apartment. Existing
    // GPUI initialization is balanced only if our own initialization succeeds.
    // WIC writes exactly D scanlines into the BGRA frame below.
    unsafe {
        let init = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        if init != RPC_E_CHANGED_MODE {
            init.ok()?
        }
        let _guard = Apartment(init.is_ok());
        let wic: IWICImagingFactory =
            CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)?;
        let surface =
            wic.CreateBitmap(D, D, &GUID_WICPixelFormat32bppPBGRA, WICBitmapCacheOnLoad)?;
        let factory: ID2D1Factory = D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None)?;
        let dw: IDWriteFactory = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED)?;
        let props = D2D1_RENDER_TARGET_PROPERTIES {
            r#type: D2D1_RENDER_TARGET_TYPE_SOFTWARE,
            pixelFormat: D2D1_PIXEL_FORMAT {
                format: DXGI_FORMAT_B8G8R8A8_UNORM,
                alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED,
            },
            dpiX: 96.,
            dpiY: 96.,
            ..Default::default()
        };
        let target = factory.CreateWicBitmapRenderTarget(&surface, &props)?;
        let format = dw.CreateTextFormat(
            w!("Segoe UI Emoji"),
            None,
            DWRITE_FONT_WEIGHT_NORMAL,
            DWRITE_FONT_STYLE_NORMAL,
            DWRITE_FONT_STRETCH_NORMAL,
            48.,
            w!("en-US"),
        )?;
        format.SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP)?;
        format.SetTextAlignment(DWRITE_TEXT_ALIGNMENT_CENTER)?;
        format.SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER)?;
        let white = target.CreateSolidColorBrush(
            &D2D1_COLOR_F {
                r: 1.,
                g: 1.,
                b: 1.,
                a: 1.,
            },
            None,
        )?;
        let bounds = D2D_RECT_F {
            left: 0.,
            top: 0.,
            right: D as f32,
            bottom: D as f32,
        };
        target.SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
        target.BeginDraw();
        target.Clear(None);
        target.DrawText(
            &text.encode_utf16().collect::<Vec<_>>(),
            &format,
            &bounds,
            &white,
            D2D1_DRAW_TEXT_OPTIONS_ENABLE_COLOR_FONT,
            DWRITE_MEASURING_MODE_NATURAL,
        );
        target.EndDraw(None, None)?;
        let mut frame = RgbaImage::new(D, D);
        surface.CopyPixels(std::ptr::null(), D * 4, frame.as_mut())?;
        for pixel in frame.pixels_mut() {
            let a = pixel.0[3];
            if a > 0 && a < 255 {
                for c in &mut pixel.0[..3] {
                    *c = ((*c as u32 * 255 + a as u32 / 2) / a as u32).min(255) as u8
                }
            }
        }
        Ok(Arc::new(RenderImage::new(vec![Frame::new(frame)])))
    }
}
thread_local! {
    static CACHE:RefCell<BTreeMap<String,Option<Arc<RenderImage>>>>=const{RefCell::new(BTreeMap::new())};
}
pub(super) fn texture(text: &str) -> Option<Arc<RenderImage>> {
    if text.len() > 64 {
        return None;
    }
    CACHE.with(|cache| {
        let mut cache = cache.borrow_mut();
        if let Some(prev) = cache.get(text) {
            return prev.clone();
        }
        if cache.len() >= 160 {
            return None;
        }
        let img = glyph(text).ok();
        cache.insert(text.to_string(), img.clone());
        img
    })
}
