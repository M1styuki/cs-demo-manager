//! These tests use a private loopback socket and synthetic files only.
//! There is intentionally no launch path to either CS2 or HLAE in the tests.
use super::*;
use crate::model::Player;
const CFG: &str = "bind f quit\nexec other\nexec ffmpeg;\nmirv_streams record start;\nmirv_streams record fps 30\nalias focus_on \"mirv_deathmsg filter add attackerMatch=!xTrace\";\nalias mute \"mute\"\ncl_drawhud 1 // keep";
const ENC: &str =
    "mirv_streams settings add ffmpeg a1 \"-c:v hevc_amf -qp 12 -pix_fmt yuv420p xyz.mp4\"";
fn clip() -> Clip {
    Clip {
        id: "a".into(),
        start: 984,
        end: 1232,
        player: "123".into(),
        status: Status::Recording,
        attempt: Some("session".into()),
        ..Default::default()
    }
}
#[test]
fn profile_and_configuration_are_read_only() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let root = tmp.path();
    let cfg = root.join("game/csgo/cfg");
    for dir in ["x64", "ffmpeg/bin", "game/bin/win64", "game/csgo/cfg"] {
        fs::create_dir_all(root.join(dir))?
    }
    let game = root.join("game/bin/win64/cs2.exe");
    fs::write(cfg.join("demo.cfg"), CFG)?;
    fs::write(cfg.join("ffmpeg.cfg"), ENC)?;
    for path in [
        &game,
        &root.join("HLAE.exe"),
        &root.join("x64/AfxHookSource2.dll"),
        &root.join("ffmpeg/bin/ffmpeg.exe"),
        &root.join("ffmpeg/bin/ffprobe.exe"),
    ] {
        assert!(preflight(&game, root).is_err());
        fs::write(path, b"synthetic")?;
    }
    let settings = preflight(&game, root)?;
    for cmd in [
        "exec ffmpeg",
        "cl_drawhud 1",
        "a1",
        "mirv_weather 1",
        "mirv_weather lightning both",
        "mirv_weather rainsound 1.0",
        "mirv_weather thunder 1.0",
        "mirv_streams record fps 600",
        "mirv_streams record startMovieWav 1",
    ] {
        assert!(settings.iter().any(|s| s == cmd))
    }
    for cmd in [
        "bind f quit",
        "exec other",
        "mirv_streams record start",
        "mirv_streams record fps 30",
    ] {
        assert!(!settings.iter().any(|s| s == cmd))
    }
    assert_eq!(fs::read_to_string(cfg.join("demo.cfg"))?, CFG);
    for missing in ["focus_on", "!xTrace", "exec ffmpeg"] {
        assert!(config(&CFG.replace(missing, ""), ENC).is_err())
    }
    for missing in ["a1", "hevc_amf", "-qp 12", ".mp4"] {
        assert!(config(CFG, &ENC.replace(missing, "")).is_err())
    }
    let body = guest(
        "ws://127.0.0.1:9000/abc",
        &clip(),
        Path::new(r"D:\中文 目录\X.dem"),
        64.,
        &settings,
    )?;
    assert!(body.contains("d:/中文 目录/x.dem"));
    assert!(body.contains("job.start - Math.round(job.rate*4)"));
    assert!(quoted(Path::new(r"D:\a;quit.dem")).is_err());
    Ok(())
}
#[test]
fn strict_acknowledgments() {
    let c = clip();
    let ready = br#"{"type":"ready","data":"123"}"#;
    for t in [1231, 1232, 1233, 1234] {
        let mut channel = Channel::default();
        assert!(
            channel
                .read(br#"{"type":"ready","data":"000"}"#, &c)
                .is_err()
        );
        assert!(
            channel
                .read(br#"{"type":"progress","data":1}"#, &c)
                .is_err()
        );
        assert!(channel.read(ready, &c).is_ok());
        assert!(channel.read(ready, &c).is_err());
        let end = json!({"type":"end","data":t}).to_string();
        assert!(channel.read(end.as_bytes(), &c).is_err());
        assert!(
            channel
                .read(br#"{"type":"take","data":"directory"}"#, &c)
                .is_ok()
        );
        assert!(
            channel
                .read(br#"{"type":"take","data":"next"}"#, &c)
                .is_err()
        );
        assert_eq!(
            channel.read(end.as_bytes(), &c).is_ok(),
            matches!(t, 1232 | 1233)
        );
        assert!(channel.read(end.as_bytes(), &c).is_err());
    }
}
#[test]
fn real_loopback_simulated_recorder() -> Result<()> {
    for disconnect in [false, true] {
        let root = tempfile::tempdir_in(std::env::temp_dir().canonicalize()?)?;
        let mut c = clip();
        let token = "/test";
        let before = material::snapshot(root.path())?;
        let dir = root.path().join("take0000");
        fs::create_dir(&dir)?;
        fs::write(dir.join("screen.mp4"), b"video")?;
        fs::write(dir.join("audio.wav"), b"audio")?;
        let server = TcpListener::bind(("127.0.0.1", 0))?;
        let addr = server.local_addr()?;
        let client = thread::spawn(move || -> Result<()> {
            let s = TcpStream::connect(addr)?;
            let (mut ws, _) = tungstenite::client(format!("ws://{addr}{token}"), s)?;
            for (k, v) in [
                ("ready", json!("123")),
                ("take", json!(dir)),
                ("progress", json!(1108)),
                ("end", json!(1233)),
            ] {
                if disconnect && k == "end" {
                    break;
                }
                ws.send(Message::Text(json!({"type":k,"data":v}).to_string().into()))?;
            }
            Ok(())
        });
        let stream = handshake(server.accept()?.0, token)?;
        let mut writes = vec![];
        let result = communicate(
            stream,
            root.path(),
            &before,
            &mut c,
            &mut |c| {
                writes.push(c.clone());
                Ok(())
            },
            &|msg| {
                if let Update::Progress(v) = msg {
                    assert_eq!(v, 0.5)
                }
            },
            |last| {
                ensure!(last.elapsed() < Duration::from_secs(3), "test timeout");
                Ok(())
            },
        );
        client.join().unwrap()?;
        assert_eq!(result.is_err(), disconnect);
        assert_eq!(writes[0].files.len(), 0);
        assert!(writes[0].directory_id.is_some());
        assert_eq!(c.files.len(), 2);
        assert_eq!(
            c.status,
            if disconnect {
                Status::Recording
            } else {
                Status::Checking
            }
        );
    }
    Ok(())
}
fn scenario() -> Result<(tempfile::TempDir, Store, Project, Timeline)> {
    let dir = tempfile::tempdir()?;
    let store = Store::open(&dir.path().join("current"), &dir.path().join("legacy"))?;
    let mut p = Project {
        key: "a".repeat(64),
        player: "123".into(),
        ..Default::default()
    };
    for (i, status) in [Status::Done, Status::Interrupted, Status::Pending]
        .into_iter()
        .enumerate()
    {
        let mut c = clip();
        c.status = status;
        c.id = i.to_string();
        c.take = Some("take0000".into());
        c.error = Some("stale".into());
        c.directory_id = Some("old".into());
        c.files.insert("audio.wav".into(), "old".into());
        p.clips.push(c)
    }
    let tl = Timeline {
        players: vec![Player {
            id: p.player.clone(),
            name: "User".into(),
        }],
        rate: 64.,
        ticks: 3000,
        ..Default::default()
    };
    store.persist(&mut p)?;
    Ok((dir, store, p, tl))
}
#[test]
fn queue_never_skips_and_only_pauses_at_a_boundary() -> Result<()> {
    let (_d, s, mut p, tl) = scenario()?;
    let first = p.clips[0].clone();
    assert!(p.next().is_none());
    p.change_clip("1", true)?;
    assert_eq!(p.clips[1].status, Status::Pending);
    assert!(
        p.clips[1].files.is_empty()
            && p.clips[1].attempt.is_none()
            && p.clips[1].error.is_none()
            && p.clips[1].take.is_none()
            && p.clips[1].directory_id.is_none()
    );
    let paused = AtomicBool::new(false);
    let key = p.key.clone();
    let n = queue(
        &s,
        &mut p,
        &tl,
        &paused,
        &|_| {},
        || Ok(()),
        |c, write| {
            assert_eq!(s.load(&key, "")?.clips[1].status, Status::Recording);
            assert_eq!(c.duration, Some(3.875));
            c.take = Some("take0001".into());
            write(c)?;
            paused.store(true, Ordering::Release);
            c.status = Status::Checking;
            write(c)
        },
        |c| finalize(c, Ok(())),
    )?;
    assert_eq!(n, 1);
    assert_eq!(p.clips[0], first);
    assert_eq!(p.clips[1].status, Status::Done);
    assert_eq!(p.next(), Some(2));
    let result = queue(
        &s,
        &mut p,
        &tl,
        &AtomicBool::new(false),
        &|_| {},
        || Ok(()),
        |_, _| bail!("disconnect"),
        |_| panic!(),
    );
    assert!(result.is_err());
    assert_eq!(p.clips[2].status, Status::Interrupted);
    assert!(p.next().is_none());
    Ok(())
}
#[test]
fn recovery_checks_only_unfinished_attempts() -> Result<()> {
    for (state, bound, review) in [
        (Status::Recording, false, false),
        (Status::Recording, true, false),
        (Status::Checking, true, false),
        (Status::Interrupted, true, true),
        (Status::Done, true, false),
    ] {
        let (_d, s, mut p, _) = scenario()?;
        let c = &mut p.clips[1];
        c.needs_inspection = review;
        c.status = state;
        if !bound {
            c.take = None
        }
        s.persist(&mut p)?;
        let mut p = s.load(&p.key, "")?;
        let first = p.clips[0].clone();
        let last = p.clips[2].clone();
        recheck_project(&s, &mut p, &|_| {}, |c| {
            assert_ne!(state, Status::Done);
            let verdict = if c.take.is_some() {
                Ok(())
            } else {
                Err(anyhow::anyhow!("unbound"))
            };
            finalize(c, verdict)
        })?;
        assert_eq!(p.clips[0], first);
        assert_eq!(p.clips[2], last);
        assert_eq!(
            p.clips[1].status,
            if bound {
                Status::Done
            } else {
                Status::Interrupted
            }
        );
    }
    Ok(())
}
