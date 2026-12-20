#![windows_subsystem = "windows"]
mod view;
use gpui_kit::*;
use std::{borrow::Cow, fs, path::PathBuf};
use take::projects::Store;

// Explicit third-party license export is the sole non-GUI command.
fn export_licenses() -> anyhow::Result<()> {
    let mut args = std::env::args_os().skip(2);
    let Some(dir) = args.next().map(PathBuf::from) else {
        std::process::exit(2)
    };
    if args.next().is_some() {
        std::process::exit(2)
    }
    let compressed = include_bytes!(concat!(env!("OUT_DIR"), "/notices.deflate"));
    let text = miniz_oxide::inflate::decompress_to_vec_with_limit(compressed, 64 * 1024 * 1024)
        .map_err(|_| anyhow::anyhow!("许可文件损坏"))?;
    fs::create_dir(&dir)?;
    fs::write(dir.join("NOTICES.txt"), text)?;
    Ok(())
}

fn use_mica() -> bool {
    use winreg::{RegKey, enums::*};
    let build = RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion")
        .and_then(|k| k.get_value::<String, _>("CurrentBuildNumber"))
        .ok()
        .and_then(|v| v.parse::<u32>().ok())
        .unwrap_or_default();
    let enabled = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize")
        .and_then(|k| k.get_value::<u32, _>("EnableTransparency"))
        .unwrap_or(1);
    build >= 22621 && enabled != 0
}
fn main() {
    if let Some(arg) = std::env::args_os().nth(1) {
        if arg == "--licenses" {
            std::process::exit(if export_licenses().is_ok() { 0 } else { 1 })
        }
        if arg.to_string_lossy().starts_with("--") {
            std::process::exit(2)
        }
    }
    let (store, settings) = match Store::portable().and_then(|store| {
        let s = store.load_settings()?;
        Ok((store, s))
    }) {
        Ok(v) => v,
        Err(e) => {
            rfd::MessageDialog::new()
                .set_title("TAKE")
                .set_description(format!("{e:#}"))
                .set_level(rfd::MessageLevel::Error)
                .show();
            return;
        }
    };
    let mica = use_mica();
    application().with_assets(view::art::Art).run(move |cx| {
        gpui_kit::init(cx);
        let _ = cx.text_system().add_fonts(vec![
            Cow::Borrowed(include_bytes!("../build/typefaces/440.ttf")),
            Cow::Borrowed(include_bytes!("../build/typefaces/520.ttf")),
            Cow::Borrowed(include_bytes!("../build/typefaces/600.ttf")),
            Cow::Borrowed(include_bytes!("../build/typefaces/660.ttf")),
            Cow::Borrowed(include_bytes!("../build/typefaces/770.ttf")),
        ]);
        cx.on_window_closed(|cx, _| {
            if cx.windows().is_empty() {
                cx.quit()
            }
        })
        .detach();
        let rect = Bounds::centered(None, size(px(1220.), px(820.)), cx);
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(rect)),
            window_min_size: Some(size(px(840.), px(580.))),
            window_background: if mica {
                WindowBackgroundAppearance::MicaAltBackdrop
            } else {
                WindowBackgroundAppearance::Opaque
            },
            titlebar: Some(TitlebarOptions {
                title: Some("TAKE".into()),
                appears_transparent: true,
                ..Default::default()
            }),
            ..Default::default()
        };
        let task = gpui_kit::open_window(options, cx, move |w, cx| {
            cx.new(move |cx| view::Take::new(store, settings, w, cx, mica))
        });
        cx.spawn(async move |cx| {
            if let Err(e) = task.await {
                rfd::MessageDialog::new()
                    .set_title("TAKE")
                    .set_description(format!("无法创建窗口 · {e}"))
                    .show();
                cx.update(|app| app.quit());
            }
        })
        .detach();
    });
}
