//! Export only our own GPU scene to an offscreen texture. No desktop capture.
use super::*;
pub(super) async fn draw(
    handle: AnyWindowHandle,
    cx: &mut AsyncApp,
    dir: &Path,
    label: &str,
) -> Result<()> {
    for _ in 0..4 {
        cx.background_executor()
            .timer(Duration::from_millis(180))
            .await;
        handle.update(cx, |_, w, cx| {
            if let Some(s) = std::env::var("TAKE_CHECK_SCALE")
                .ok()
                .and_then(|s| s.parse::<f32>().ok())
                .filter(|s| (1.0..=2.0).contains(s))
            {
                w.set_scale_factor(s)
            }
            w.draw(cx).clear(cx)
        })?;
    }
    let image = handle.update(cx, |_, w, _| -> Result<_> {
        let image = w.render_to_image()?;
        let viewport = w.viewport_size();
        let scale = w.scale_factor();
        let width = (f32::from(viewport.width) * scale).round() as u32;
        let height = (f32::from(viewport.height) * scale).round() as u32;
        anyhow::ensure!(
            image.width() >= width && image.height() >= height,
            "scene is clipped"
        );
        Ok(::image::imageops::crop_imm(&image, 0, 0, width, height).to_image())
    })??;
    image.save(dir.join(format!("{label}.png")))?;
    Ok(())
}
pub async fn export(
    handle: AnyWindowHandle,
    t: Entity<Take>,
    cx: &mut AsyncApp,
    dir: &Path,
    source: Option<PathBuf>,
) -> Result<()> {
    if let Some(scale) = std::env::var("TAKE_CHECK_SCALE")
        .ok()
        .and_then(|s| s.parse::<f32>().ok())
        .filter(|s| (1.0..=2.0).contains(s))
    {
        handle.update(cx, |_, w, _| w.set_scale_factor(scale))?;
    }
    let fonts = handle.update(cx, |_, w, cx| {
        let names = cx
            .text_system()
            .all_font_names()
            .into_iter()
            .filter(|s| s.contains("Take"))
            .collect::<Vec<_>>();
        let ids = [
            "Take Sans 440 Text",
            "Take Sans 520 Text",
            "Take Sans 600 Text",
            "Take Sans 660 Text",
            "Take Sans 770 Text",
            "Segoe UI",
        ]
        .map(|name| cx.text_system().resolve_font(&font(name)));
        format!(
            "{names:?} {ids:?} {:?} {}",
            w.viewport_size(),
            w.scale_factor()
        )
    })?;
    std::fs::write(dir.join("metrics.txt"), fonts)?;
    draw(handle, cx, dir, "welcome").await?;
    let Some(path) = source else { return Ok(()) };
    let demo = library::inspect(path)?;
    let state = handle.update(cx, |_, _, cx| {
        t.update(cx, |s, cx| {
            s.settings.folders.push(Folder {
                path: demo.path.parent().unwrap().to_owned(),
                include_sub_folders: false,
            });
            s.catalog.demos.push(demo.clone());
            cx.notify();
            s.store.clone()
        })
    })?;
    draw(handle, cx, dir, "home").await?;
    handle.update(cx, |_, _, cx| {
        t.update(cx, |s, cx| {
            s.settings.list_view = true;
            cx.notify()
        })
    })?;
    draw(handle, cx, dir, "list").await?;
    let data = analyzer::open(&state.root, &demo, &AtomicBool::new(false), |_| {})?;
    let preferred = std::env::var("TAKE_CHECK_PLAYER").unwrap_or_default();
    let player = data
        .timeline
        .player(&preferred)
        .unwrap_or(&data.timeline.players[0]);
    let p = state.load(&data.key, &player.id)?;
    let first = data.timeline.rounds[0].n;
    let rd = analyzer::round(&data.path, first)?;
    handle.update(cx, |_, w, cx| {
        t.update(cx, |s, cx| {
            let mut r = Session::new(demo, data, p, None);
            r.received(first, Ok(rd));
            s.replay = Some(r);
            s.sync_fields(w, cx);
            cx.notify()
        })
    })?;
    draw(handle, cx, dir, "replay").await?;
    let size = handle.update(cx, |_, w, _| {
        format!("{:?} @ {}", w.viewport_size(), w.scale_factor())
    })?;
    std::fs::write(dir.join("dimensions.txt"), size)?;
    for v in std::env::var("TAKE_CHECK_TICKS")
        .unwrap_or_default()
        .split(',')
        .filter_map(|s| s.parse::<i32>().ok())
        .take(60)
    {
        handle.update(cx, |_, _, cx| {
            t.update(cx, |s, cx| -> Result<()> {
                s.popup = None;
                let r = s.replay.as_mut().unwrap();
                r.hide = true;
                r.seek(v);
                let n = r.data.timeline.rounds[r.data.timeline.round_index(r.tick)].n;
                let rows = analyzer::round(&r.data.path, n)?;
                r.received(n, Ok(rows));
                cx.notify();
                Ok(())
            })
        })??;
        draw(handle, cx, dir, &format!("tick-{v}")).await?;
    }
    if std::env::var_os("TAKE_CHECK_FLOW").is_some() {
        replay::checks::verify(handle, t.clone(), cx, dir).await?;
    }
    if std::env::var_os("TAKE_CHECK_MENUS").is_some() {
        for (menu, label) in [
            (Menu::Rounds, "rounds"),
            (Menu::Help, "help"),
            (Menu::Queue, "queue"),
            (Menu::Symbols, "symbols"),
        ] {
            handle.update(cx, |_, _, cx| {
                t.update(cx, |s, cx| {
                    s.menu(menu, Box2::default());
                    cx.notify()
                })
            })?;
            draw(handle, cx, dir, label).await?;
        }
    }
    Ok(())
}
