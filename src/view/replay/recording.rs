use super::*;
use take::capture::{self, Update};
pub(super) struct Capture {
    pub pause: Arc<AtomicBool>,
    pub progress: f32,
    pub checking: bool,
}
impl Take {
    pub(in crate::view) fn active(&self) -> bool {
        self.replay.as_ref().is_some_and(|r| r.capture.is_some())
    }
    pub(in crate::view) fn recheck(&mut self) {
        if self.offline || self.stage.is_some() || self.active() {
            return;
        }
        self.stage = Some("正在检查上次录制…".into());
        let store = self.store.clone();
        let tx = self.tx.clone();
        std::thread::spawn(move || {
            let res = capture::recover(&store, |message| {
                let _ = tx.send(Msg::Capture(message));
            });
            let _ = tx.send(Msg::Checked(res));
        });
    }
    pub(in crate::view) fn update_record(&mut self, event: Update) {
        let Some(r) = &mut self.replay else { return };
        if let Update::Saved(p) = event {
            if p.key == r.data.key && p.revision >= r.project.revision {
                r.project = p
            }
            return;
        }
        let Some(current) = &mut r.capture else {
            return;
        };
        match event {
            Update::Progress(progress) => {
                current.progress = progress;
                current.checking = false
            }
            Update::Checking => {
                current.progress = 1.;
                current.checking = true
            }
            _ => (),
        }
    }
    pub(in crate::view) fn finish_record(&mut self, result: Result<usize>) {
        let Some(r) = &mut self.replay else { return };
        let paused = r
            .capture
            .take()
            .is_some_and(|job| job.pause.load(Ordering::Acquire));
        match result {
            Ok(n) if paused && r.project.next().is_some() => {
                self.tip(format!("录制已暂停 · 本次完成 {n} 段"))
            }
            Ok(n) => self.tip(format!("本次完成 {n} 段录制")),
            Err(e) => {
                self.menu(Menu::Queue, Box2::default());
                self.warn(format!("录制已停止 · {e:#}"))
            }
        }
    }
    pub(super) fn begin_record(&mut self) {
        if self.offline || self.active() || self.stage.is_some() {
            return;
        }
        let Some(r) = &mut self.replay else { return };
        if r.cut.edit.is_some() || r.project.next().is_none() {
            return;
        }
        r.pause();
        let pause = Arc::new(AtomicBool::new(false));
        r.capture = Some(Capture {
            pause: pause.clone(),
            progress: 0.,
            checking: false,
        });
        let project = r.project.clone();
        let demo = r.demo.clone();
        let timeline = r.tl().clone();
        let store = self.store.clone();
        let tx = self.tx.clone();
        self.stop = Arc::new(AtomicBool::new(false));
        let stop = self.stop.clone();
        self.menu(Menu::Queue, Box2::default());
        std::thread::spawn(move || {
            let result = capture::record(&store, &demo, &timeline, project, &pause, &stop, |u| {
                let _ = tx.send(Msg::Capture(u));
            });
            let _ = tx.send(Msg::Recorded(result));
        });
    }
}
