use super::{Act, art};
use gpui_kit::base::input::{Input, InputState};
use gpui_kit::*;
pub const INK: u32 = 0xf0f2f6;
pub const DIM: u32 = 0xa9b0bf;
pub const MINT: u32 = 0x89e4d3;
pub const LIGHT: u32 = 0xdefff8;
pub const RED: u32 = 0xff948e;
pub const DEATH: u32 = 0xff767c;
pub const BLUE: u32 = 0x8acbff;
pub const GOLD: u32 = 0xffca85;
pub const WIN: u32 = 0x8bf0b4;
pub const WHITE: u32 = 0xffffff;
pub const PANEL: u32 = 0x1e2025;
pub const POPUP: u32 = 0x141518;
pub const FIELD: u32 = 0x292c33;
pub const HOVER: u32 = 0x27292e;
pub const DARK: u32 = 0x15171b;
pub const EDGE: u32 = 0xe1ebff19;
pub const TINT: u32 = 0x72e7cc12;
pub const FAINT: u32 = 0xe2e9ff10;
pub const INACTIVE: u32 = 0x636875;
pub const fn op(c: u32, a: u32) -> u32 {
    (c << 8) | a
}
pub fn side(c: u8) -> u32 {
    match c {
        3 => BLUE,
        2 => GOLD,
        _ => DIM,
    }
}
pub fn insignia(c: u8) -> &'static str {
    match c {
        3 => "ct",
        2 => "t",
        _ => "",
    }
}
pub fn side_name(c: u8) -> &'static str {
    match c {
        3 => "防守方",
        2 => "进攻方",
        _ => "未分配",
    }
}
pub fn stamp(seconds: f64) -> String {
    let s = seconds.floor().max(0.) as u64;
    format!("{:02}:{:02}", s / 60, s % 60)
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Box2 {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}
pub fn rect(x: f32, y: f32, w: f32, h: f32) -> Box2 {
    Box2 {
        x,
        y,
        w: w.max(0.),
        h: h.max(0.),
    }
}
impl Box2 {
    pub fn right(self) -> f32 {
        self.x + self.w
    }
    pub fn bottom(self) -> f32 {
        self.y + self.h
    }
    pub fn cx(self) -> f32 {
        self.x + self.w / 2.
    }
    pub fn cy(self) -> f32 {
        self.y + self.h / 2.
    }
    pub fn hit(self, (x, y): (f32, f32)) -> bool {
        x >= self.x && x < self.right() && y >= self.y && y < self.bottom()
    }
    pub fn inset(self, g: f32) -> Self {
        rect(self.x + g, self.y + g, self.w - 2. * g, self.h - 2. * g)
    }
    pub fn shift(self, x: f32, y: f32) -> Self {
        Self {
            x: self.x + x,
            y: self.y + y,
            ..self
        }
    }
    pub fn centered(self, w: f32, h: f32) -> Self {
        rect(self.cx() - w / 2., self.cy() - h / 2., w, h)
    }
    pub fn local(self, x: f32, y: f32, w: f32, h: f32) -> Self {
        rect(self.x + x, self.y + y, w, h)
    }
    pub fn intersect(self, b: Box2) -> Self {
        let x = self.x.max(b.x);
        let y = self.y.max(b.y);
        rect(
            x,
            y,
            self.right().min(b.right()) - x,
            self.bottom().min(b.bottom()) - y,
        )
    }
    pub fn elem(self) -> Div {
        div()
            .absolute()
            .left(px(self.x))
            .top(px(self.y))
            .w(px(self.w))
            .h(px(self.h))
    }
}
pub struct Hit {
    pub r: Box2,
    pub act: Act,
    pub hint: String,
}
pub fn estimate(s: &str, f: f32) -> f32 {
    f * s
        .chars()
        .map(|c| match c {
            ' '..='!' | ',' | '.' | ':' | ';' | '|' | 'l' | 'I' | 'j' | 'i' | 't' => 0.32,
            'm' | 'w' | 'M' | 'W' | '@' => 0.87,
            '0'..='9' => 0.627,
            'A'..='Z' => 0.703,
            _ if c.is_ascii() => 0.55,
            _ if c as u32 > 0x2fff => 1.,
            _ => 0.67,
        })
        .sum::<f32>()
}
pub fn wash(angle: f32, a: u32, b: u32) -> Background {
    linear_gradient(
        angle,
        linear_color_stop(rgba(a), 0.),
        linear_color_stop(rgba(b), 1.),
    )
}
pub struct Board {
    text: std::rc::Rc<WindowTextSystem>,
    pub scene: Vec<AnyElement>,
    pub hits: Vec<Hit>,
    pub pointer: (f32, f32),
    pub clip: Box2,
    pub w: f32,
    pub h: f32,
    pub mica: bool,
    pub hot: Option<Act>,
    pub mouse_age: f32,
}
impl Board {
    pub fn new(
        window: &Window,
        w: f32,
        h: f32,
        pointer: (f32, f32),
        mica: bool,
        hot: Option<Act>,
        mouse_age: f32,
    ) -> Self {
        Self {
            text: window.text_system().clone(),
            scene: Vec::with_capacity(380),
            hits: Vec::with_capacity(120),
            pointer,
            w,
            h,
            clip: rect(0., 0., w, h),
            mica,
            hot,
            mouse_age,
        }
    }
    pub fn over(&self, r: Box2) -> bool {
        r.hit(self.pointer) && self.clip.hit(self.pointer)
    }
    pub fn push(&mut self, e: impl IntoElement) {
        self.scene.push(e.into_any_element())
    }
    pub fn layer(&mut self, r: Box2, draw: impl FnOnce(&mut Self)) {
        let mark = self.scene.len();
        let prev = self.clip;
        self.clip = prev.intersect(r);
        draw(self);
        self.clip = prev;
        let content = self.scene.split_off(mark);
        self.push(
            r.elem()
                .overflow_hidden()
                .child(rect(-r.x, -r.y, self.w, self.h).elem().children(content)),
        )
    }
    pub fn zone(&mut self, r: Box2, act: Act, hint: impl Into<String>) {
        let r = r.intersect(self.clip);
        if r.w > 0. && r.h > 0. {
            self.hits.push(Hit {
                r,
                act,
                hint: hint.into(),
            })
        }
    }
    pub fn tint(&mut self, r: Box2, c: u32, rad: f32) {
        if r.w > 0. && r.h > 0. {
            self.push(r.elem().bg(rgba(c)).rounded(px(rad)))
        }
    }
    pub fn fill(&mut self, r: Box2, c: u32) {
        self.tint(r, op(c, 255), 0.)
    }
    pub fn grad(&mut self, r: Box2, angle: f32, a: u32, b: u32) {
        if r.w > 0. && r.h > 0. {
            self.push(r.elem().bg(wash(angle, a, b)))
        }
    }
    pub fn pop(&mut self, r: Box2) {
        self.push(
            r.elem()
                .rounded(px(7.))
                .bg(rgb(POPUP))
                .shadow_lg()
                .border_1()
                .border_color(rgba(0xffffff0b)),
        )
    }
    pub fn type_at(
        &mut self,
        r: Box2,
        s: impl Into<SharedString>,
        size: f32,
        weight: f32,
        c: u32,
        align: i8,
    ) {
        if r.w < 1. || r.h < 1. {
            return;
        }
        let s = s.into();
        if s.chars()
            .any(|c| matches!(c, '\u{1f000}'..='\u{1faff}' | '\u{fe0f}'))
            && self.emoji_text(r, &s, size, weight, c, align)
        {
            return;
        }
        self.plain(r, s, size, weight, c, align)
    }
    fn emoji_text(
        &mut self,
        r: Box2,
        text: &SharedString,
        sz: f32,
        weight: f32,
        c: u32,
        align: i8,
    ) -> bool {
        let mut face = font(Self::family(weight));
        face.weight = FontWeight(weight);
        face.fallbacks = Some(FontFallbacks::from_fonts(vec![
            "Microsoft YaHei UI".into(),
            "Microsoft YaHei".into(),
            "Segoe UI Emoji".into(),
        ]));
        let style = TextRun {
            len: text.len(),
            font: face,
            color: rgb(WHITE).into(),
            background_color: None,
            underline: None,
            strikethrough: None,
        };
        let line = self.text.shape_line(text.clone(), px(sz), &[style], None);
        let width = f32::from(line.width);
        if width > r.w + 0.25 {
            return false;
        }
        let x = r.x
            + match align {
                -1 => 0.,
                1 => r.w - width,
                _ => (r.w - width) / 2.,
            };
        let glyphs: Vec<_> = line.runs.iter().flat_map(|run| &run.glyphs).collect();
        if !glyphs.windows(2).all(|p| p[0].index <= p[1].index) {
            return false;
        }
        let mut pictures = vec![];
        for (n, glyph) in glyphs.iter().enumerate() {
            if !glyph.is_emoji {
                continue;
            }
            let i = glyph.index;
            let j = glyphs.get(n + 1).map_or(text.len(), |g| g.index);
            if i == j {
                continue;
            }
            let Some(cluster) = text.get(i..j) else {
                return false;
            };
            let Some(img) = super::emoji::texture(cluster) else {
                return false;
            };
            pictures.push((i, j, img));
        }
        if pictures.is_empty() {
            return false;
        }
        let offset = |i| x + f32::from(line.x_for_index(i));
        let mut cursor = 0;
        for (i, j, image) in pictures {
            if cursor < i {
                self.plain(
                    rect(offset(cursor), r.y, offset(i) - offset(cursor) + 1., r.h),
                    text[cursor..i].to_owned().into(),
                    sz,
                    weight,
                    c,
                    -1,
                )
            }
            if !matches!(c >> 8, 0x030610 | 0x070c13) {
                let d = sz * (64. / 48.);
                self.push(
                    img(image)
                        .absolute()
                        .left(px((offset(i) + offset(j) - d) / 2.))
                        .top(px(r.cy() - d / 2.))
                        .w(px(d))
                        .h(px(d))
                        .opacity((c & 255) as f32 / 255.),
                )
            }
            cursor = j;
        }
        if cursor < text.len() {
            self.plain(
                rect(offset(cursor), r.y, x + width - offset(cursor) + 1., r.h),
                text[cursor..].to_owned().into(),
                sz,
                weight,
                c,
                -1,
            );
        }
        true
    }
    fn plain(&mut self, r: Box2, s: SharedString, size: f32, weight: f32, c: u32, align: i8) {
        let family = Self::family(weight);
        let mut face = font(family);
        face.weight = FontWeight(weight);
        face.fallbacks = Some(FontFallbacks::from_fonts(vec![
            "Microsoft YaHei UI".into(),
            "Microsoft YaHei".into(),
        ]));
        let label = |bounds: Box2, text: SharedString, color: u32| {
            bounds
                .elem()
                .font(face.clone())
                .text_size(px(size))
                .line_height(px(r.h))
                .text_align(match align {
                    -1 => TextAlign::Left,
                    1 => TextAlign::Right,
                    _ => TextAlign::Center,
                })
                .text_color(rgba(color))
                .truncate()
                .child(text)
        };
        // DirectWrite's regular CJK fallback has much thinner stems than Inter
        // at our label sizes. Keep the advances intact (including ellipsis).
        if weight < 590.
            && c >> 24 > 72
            && s.chars()
                .any(|ch| matches!(ch,'\u{3000}'..='\u{9fff}'|'\u{ac00}'..='\u{d7af}'))
        {
            self.push(label(
                r.shift(0.32, 0.),
                s.clone(),
                (c & 0xffffff00) | (c & 255) * 3 / 5,
            ))
        }
        self.push(label(r, s, c))
    }
    fn family(weight: f32) -> &'static str {
        if weight < 485. {
            "Take Sans 440 Text"
        } else if weight < 558. {
            "Take Sans 520 Text"
        } else if weight < 631. {
            "Take Sans 600 Text"
        } else if weight < 730. {
            "Take Sans 660 Text"
        } else {
            "Take Sans 770 Text"
        }
    }
    pub fn measure(&self, text: &str, size: f32, weight: f32) -> f32 {
        let mut face = font(Self::family(weight));
        face.weight = FontWeight(weight);
        face.fallbacks = Some(FontFallbacks::from_fonts(vec![
            "Microsoft YaHei UI".into(),
            "Microsoft YaHei".into(),
        ]));
        let s = text.replace(['\n', '\r'], " ");
        let len = s.len();
        let style = TextRun {
            len,
            font: face,
            color: rgb(WHITE).into(),
            background_color: None,
            underline: None,
            strikethrough: None,
        };
        self.text
            .shape_line(SharedString::from(s), px(size), &[style], None)
            .width
            .into()
    }
    pub fn txt(
        &mut self,
        r: Box2,
        s: impl Into<SharedString>,
        size: f32,
        weight: f32,
        c: u32,
        align: i8,
    ) {
        self.type_at(r, s, size, weight, op(c, 255), align)
    }
    pub fn shadow(
        &mut self,
        r: Box2,
        s: impl Into<SharedString>,
        size: f32,
        weight: f32,
        c: u32,
        align: i8,
    ) {
        let s = s.into();
        for (x, y, a) in [(0., 1.65, 49), (-0.62, 0.8, 40), (0.62, 0.8, 40)] {
            self.type_at(
                r.shift(x, y),
                s.clone(),
                size,
                weight,
                op(0x0a0e18, a),
                align,
            );
        }
        self.txt(r, s, size, weight, c, align)
    }
    pub fn body(&mut self, r: Box2, s: impl Into<SharedString>, c: u32) {
        self.txt(r, s, 13., 500., c, -1)
    }
    pub fn center(&mut self, r: Box2, s: impl Into<SharedString>, c: u32) {
        self.txt(r, s, 13., 540., c, 0)
    }
    pub fn icon(&mut self, r: Box2, name: &str, sz: f32, c: u32) {
        self.vector(r, &format!("ui/{name}.svg"), sz, sz, c, 1., false)
    }
    pub fn vector(&mut self, r: Box2, path: &str, w: f32, h: f32, c: u32, alpha: f32, flip: bool) {
        if w <= 0. || h <= 0. {
            return;
        }
        let area = r.centered(w, h);
        self.push(
            svg()
                .path(SharedString::from(path.to_owned()))
                .absolute()
                .left(px(area.x))
                .top(px(area.y))
                .w(px(w))
                .h(px(h))
                .text_color(rgb(c))
                .with_transformation(
                    Transformation::scale(size(if flip { -1. } else { 1. }, 1.)).with_alpha(alpha),
                ),
        )
    }
    pub fn game(&mut self, r: Box2, name: &str, c: u32, alpha: f32, flip: bool) {
        if let Some(path) = art::glyph(name) {
            let aspect = art::aspect(path);
            let h = r.h.min(r.w / aspect);
            self.vector(r, path, h * aspect, h, c, alpha, flip)
        }
    }
    pub fn photo(&mut self, r: Box2, path: impl Into<String>, radius: f32) {
        self.push(
            img(path.into())
                .absolute()
                .left(px(r.x))
                .top(px(r.y))
                .w(px(r.w))
                .h(px(r.h))
                .object_fit(ObjectFit::Cover)
                .rounded(px(radius)),
        )
    }
    pub fn brand(&mut self, r: Box2, sz: f32) {
        self.photo(r.centered(sz, sz), "icons/take.svg", 0.)
    }
    pub fn field(&mut self, r: Box2, state: &Entity<InputState>, sz: f32, c: u32) {
        self.push(
            r.elem()
                .text_color(rgb(c))
                .text_size(px(sz))
                .line_height(px(r.h))
                .overflow_hidden()
                .child(Input::new(state)),
        )
    }
    pub fn btn(&mut self, r: Box2, act: Act, ico: &str, sz: f32, c: u32, hint: impl Into<String>) {
        let active = act != Act::None;
        let hover = active && self.over(r);
        if hover {
            self.tint(r, FAINT, 4.)
        }
        self.icon(
            r,
            ico,
            sz,
            if !active {
                INACTIVE
            } else if hover {
                WHITE
            } else {
                c
            },
        );
        self.zone(r, act, hint)
    }
    pub fn option(
        &mut self,
        r: Box2,
        act: Act,
        label: impl Into<SharedString>,
        ico: &str,
        on: bool,
        c: u32,
    ) {
        if self.over(r) {
            self.fill(r, HOVER)
        }
        if on {
            self.tint(r, TINT, 0.)
        }
        let color = if on { MINT } else { c };
        if !ico.is_empty() {
            self.icon(r.local(11., 0., 19., r.h), ico, 16., color)
        }
        let start = if ico.is_empty() { 13. } else { 39. };
        self.body(r.local(start, 0., r.w - start - 18., r.h), label, color);
        if on {
            self.icon(r.local(r.w - 25., 0., 20., r.h), "check", 14., MINT)
        }
        self.zone(r, act, "")
    }
    pub fn button(&mut self, r: Box2, act: Act, label: &str, ico: &str, primary: bool) {
        let active = act != Act::None;
        let hover = active && self.over(r);
        let bg = if primary && active {
            if hover { 0xa2f2e3 } else { MINT }
        } else if hover {
            0x343840
        } else {
            FIELD
        };
        self.tint(r, op(bg, 255), 5.);
        let c = if !active {
            INACTIVE
        } else if primary {
            0x112420
        } else {
            INK
        };
        let w = if !ico.is_empty() {
            (estimate(label, 13.) + 22.).min(r.w)
        } else {
            r.w
        };
        if !ico.is_empty() {
            self.icon(r.local((r.w - w) / 2. - 1., 0., 18., r.h), ico, 16., c)
        }
        let bound = if ico.is_empty() {
            r
        } else {
            rect(r.x + 20., r.y, r.w - 20., r.h)
        };
        self.txt(bound, label.to_string(), 13., 590., c, 0);
        self.zone(r, act, "")
    }
    pub fn scrollbar(&mut self, r: Box2, offset: f32, max: f32) {
        if max > 0. {
            let h = (r.h * r.h / (max + r.h)).max(23.).min(r.h);
            self.tint(
                rect(r.right() - 5., r.y + (r.h - h) * offset / max, 4., h),
                0x686c7b96,
                2.,
            )
        }
    }
}
