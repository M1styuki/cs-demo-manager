#![windows_subsystem = "windows"]
mod diagnostics;
mod view;
use anyhow::{Context as _, Result};
use gpui_kit::*;
use std::{borrow::Cow, fs, path::PathBuf};
use take::projects::Store;
fn env_path(key: &str) -> Result<PathBuf> {
    Ok(PathBuf::from(
        std::env::var_os(key).context("找不到用户目录")?,
    ))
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
    if diagnostics::run_if_requested() {
        return;
    }
    let mut args = std::env::args_os().skip(1);
    let command = args.next();
    let check = command
        .as_ref()
        .filter(|s| *s == "--check-startup" || cfg!(feature = "ui-check") && *s == "--ui-check");
    if check.is_none()
        && command
            .as_ref()
            .is_some_and(|c| c.to_string_lossy().starts_with("--"))
    {
        std::process::exit(2)
    }
    #[cfg(feature = "ui-check")]
    let capture = check.is_some_and(|v| v == "--ui-check");
    let test = check.map(|_| {
        let out = args
            .next()
            .map(PathBuf::from)
            .unwrap_or_else(|| std::process::exit(2));
        if fs::create_dir(&out).is_err() {
            std::process::exit(2)
        }
        let folder = out.clone();
        std::panic::set_hook(Box::new(move |e| {
            let _ = fs::write(folder.join("panic.txt"), e.to_string());
        }));
        out
    });
    let start = || -> Result<Store> {
        if let Some(dir) = &test {
            return Store::open(&dir.join("state"), &dir.join("new"));
        }
        Store::open(
            &env_path("LOCALAPPDATA")?.join("TAKE"),
            &env_path("USERPROFILE")?.join(".csdm-pov"),
        )
    };
    let (store, settings) = match start().and_then(|store| {
        let s = store.load_settings()?;
        Ok((store, s))
    }) {
        Ok(v) => v,
        Err(e) => {
            if let Some(d) = test {
                let _ = fs::write(d.join("error.txt"), format!("{e:#}"));
                std::process::exit(1)
            }
            rfd::MessageDialog::new()
                .set_title("TAKE")
                .set_description(format!("{e:#}"))
                .set_level(rfd::MessageLevel::Error)
                .show();
            return;
        }
    };
    let mut dim = |d: f32| {
        args.next()
            .and_then(|v| v.to_str()?.parse::<f32>().ok())
            .filter(|n| n.is_finite() && *n >= 480. && *n <= 5000.)
            .unwrap_or(d)
    };
    let (w, h) = if test.is_some() {
        (dim(1220.), dim(820.))
    } else {
        (1220., 820.)
    };
    let source = if test.is_some() {
        args.next().map(PathBuf::from)
    } else {
        None
    };
    let mica = test.is_none() && use_mica();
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
        let rect = Bounds::centered(None, size(px(w), px(h)), cx);
        let hidden = test.is_some();
        let options = WindowOptions {
            focus: !hidden,
            show: !hidden,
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
            cx.new(move |cx| view::Take::new(store, settings, w, cx, mica, hidden))
        });
        cx.spawn(async move |cx| {
            let result = task.await;
            let (handle, take) = match result {
                Ok(v) => v,
                Err(e) => {
                    if let Some(dir) = test {
                        let _ = fs::write(dir.join("error.txt"), format!("{e:#}"));
                    } else {
                        rfd::MessageDialog::new()
                            .set_title("TAKE")
                            .set_description(format!("无法创建窗口 · {e}"))
                            .show();
                    }
                    cx.update(|app| app.quit());
                    return;
                }
            };
            if let Some(dir) = test {
                let run = async {
                    handle.update(cx, |_, win, _| win.resize(size(px(w), px(h))))?;
                    #[cfg(feature = "ui-check")]
                    if capture {
                        return view::snapshot::export(handle, take, cx, &dir, source).await;
                    }
                    if let Some(path) = source {
                        let report = view::check_open(handle, take, cx, path).await?;
                        fs::write(dir.join("replay.json"), serde_json::to_vec_pretty(&report)?)?;
                    }
                    for _ in 0..3 {
                        cx.background_executor()
                            .timer(std::time::Duration::from_millis(180))
                            .await;
                        handle.update(cx, |_, w, cx| w.draw(cx).clear(cx))?;
                    }
                    fs::write(dir.join("startup.txt"), env!("CARGO_PKG_VERSION"))?;
                    anyhow::Ok(())
                }
                .await;
                if let Err(e) = run {
                    let _ = fs::write(dir.join("error.txt"), format!("{e:#}"));
                    std::process::exit(1)
                }
                cx.update(|app| app.quit());
            }
        })
        .detach();
    });
}
