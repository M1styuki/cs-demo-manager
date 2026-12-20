use super::*;
fn dialog(b: &mut Board, width: f32, height: f32, icon: &str, title: &str) -> Box2 {
    let r = b
        .clip
        .centered(width.min(b.w * 0.94), height.min(b.h * 0.88));
    b.push(
        r.elem()
            .rounded(px(8.))
            .bg(rgb(0x1e2025))
            .shadow_xl()
            .border_1()
            .border_color(rgba(0xe1ebff19)),
    );
    b.zone(r, Act::Swallow, "");
    b.icon(r.local(21., 13., 24., 32.), icon, 19., MINT);
    b.txt(
        r.local(54., 13., r.w - 108., 32.),
        title.to_owned(),
        16.,
        640.,
        INK,
        -1,
    );
    b.btn(
        r.local(r.w - 51., 13., 32., 32.),
        Act::Dismiss,
        "x",
        18.,
        DIM,
        "关闭",
    );
    b.tint(r.local(0., 57., r.w, 1.), EDGE, 0.);
    r
}
fn anchor(b: &Board, p: &Popup, width: f32, height: f32) -> Box2 {
    let x = p.at.x.clamp(8., b.w - width - 8.);
    let y = if p.at.bottom() + 6. + height < b.h - 7. {
        p.at.bottom() + 6.
    } else {
        (p.at.y - height - 6.).max(7.)
    };
    rect(x, y, width, height)
}
fn dropdown(
    b: &mut Board,
    p: &mut Popup,
    count: usize,
    width: f32,
    row: f32,
    mut item: impl FnMut(&mut Board, usize, Box2),
) {
    let content = row * count as f32;
    let space = (b.h - p.at.bottom()).max(p.at.y) - 22.;
    let height = content.min((b.h * 0.575).min(space).min(420.));
    let side = anchor(b, p, width, height + 10.);
    b.pop(side);
    b.zone(side, Act::Swallow, "");
    let v = side.inset(5.);
    p.max = (content - height).max(0.);
    p.scroll = p.scroll.clamp(0., p.max);
    b.layer(v, |b| {
        for i in 0..count {
            let y = v.y + i as f32 * row - p.scroll;
            if y > v.bottom() {
                break;
            }
            if y + row <= v.y {
                continue;
            }
            item(b, i, rect(v.x, y, v.w, row))
        }
    });
    b.scrollbar(v, p.scroll, p.max)
}
fn menu_button(b: &mut Board, r: Box2, action: Act, title: String) {
    let event = matches!(action, Act::ChooseEvent(_));
    b.tint(r, if b.over(r) { 0x2c2f38ff } else { 0xffffff05 }, 0.);
    b.tint(r.local(0., r.h - 1., r.w, 1.), 0xe1ebff19, 0.);
    b.txt(
        r.local(12., 0., r.w - 36., r.h),
        title,
        13.,
        440.,
        if event { 0xb5bacb } else { INK },
        -1,
    );
    if event {
        b.icon(r.local(r.w - 29., 0., 20., r.h), "chevron-down", 15., DIM)
    } else {
        b.icon(r.local(r.w - 20., 0., 14., r.h), "caret", 8., DIM)
    }
    b.zone(r, action, "")
}
pub(super) fn show(
    b: &mut Board,
    r: &Session,
    p: &mut Popup,
    fields: &[Entity<InputState>],
    editing: Option<usize>,
) {
    let t = r.tl();
    if r.pick {
        form(b, r, fields, editing);
        if p.menu != Menu::EventForm {
            b.hits.clear();
            b.zone(b.clip, Act::Dismiss, "");
        }
    }
    match p.menu.clone() {
        Menu::Unit => dropdown(b, p, 2, 104., 36., |b, i, v| {
            b.option(
                v,
                Act::Unit(i),
                if i == 0 { "时间" } else { "Tick" },
                "",
                r.ticks == (i == 1),
                INK,
            )
        }),
        Menu::Speed => dropdown(b, p, SPEEDS.len(), 104., 35., |b, i, v| {
            b.option(
                v,
                Act::Rate(i),
                format!("{}×", SPEEDS[i]),
                "",
                i == r.speed,
                INK,
            )
        }),
        Menu::Players | Menu::Default => {
            let default = p.menu == Menu::Default;
            let id = if default {
                &r.project.player
            } else {
                &r.cut.player
            };
            let team = r.home_side();
            let mut players: Vec<_> = t.players.iter().enumerate().collect();
            players.sort_by_key(|(_, a)| {
                let n = r.round().side(&a.id);
                (n != team, !side_ok(n), a.id.clone())
            });
            dropdown(b, p, players.len(), p.at.w.max(232.), 37., |b, i, v| {
                let (idx, pl) = players[i];
                let side_id = r.round().side(&pl.id);
                let active = pl.id == *id;
                if b.over(v) {
                    b.fill(v, HOVER)
                }
                if active {
                    b.tint(v, TINT, 0.)
                }
                if i > 0 && side_id != r.round().side(&players[i - 1].1.id) {
                    b.tint(v.local(0., 0., v.w, 1.), EDGE, 0.)
                }
                b.game(
                    v.local(8., 0., 22., v.h).centered(16., 16.),
                    insignia(side_id),
                    side(side_id),
                    1.,
                    false,
                );
                b.txt(
                    v.local(37., 0., v.w - 64., v.h),
                    pl.name.clone(),
                    13.,
                    520.,
                    side(side_id),
                    -1,
                );
                if active {
                    b.icon(v.local(v.w - 28., 0., 21., v.h), "check", 15., MINT)
                }
                b.zone(
                    v,
                    if default {
                        Act::SetDefault(idx)
                    } else {
                        Act::Focus(idx)
                    },
                    pl.name.clone(),
                )
            })
        }
        Menu::Help => help(b, p),
        Menu::Symbols => legend(b, p),
        Menu::Queue => queue(b, r, p),
        Menu::Rounds => rounds(b, r, p),
        Menu::Markers(ids) => {
            let cols = ids.len().min(4);
            if cols == 0 {
                return;
            }
            let width = cols as f32 * 88. + 12.;
            let height = ids.len().div_ceil(cols) as f32 * 29. + 12.;
            let v = rect(
                (p.at.cx() - width / 2.).clamp(8., b.w - width - 8.),
                (p.at.y - height - 4.).max(8.),
                width,
                height,
            );
            b.pop(v);
            b.zone(v, Act::Swallow, "");
            for (j, &i) in ids.iter().enumerate() {
                let row = v.local(
                    6. + (j % cols) as f32 * 88.,
                    6. + (j / cols) as f32 * 29.,
                    88.,
                    29.,
                );
                if b.over(row) {
                    b.tint(row, FAINT, 3.)
                }
                b.icon(row.local(1., 0., 17., 29.), "crosshair", 14., MINT);
                b.txt(
                    row.local(19., 0., 68., 29.),
                    t.tick_time(t.events[i].tick),
                    11.5,
                    470.,
                    INK,
                    0,
                );
                b.zone(row, Act::Event(i), feed::describe(t, i))
            }
        }
        Menu::PickRound => dropdown(
            b,
            p,
            t.rounds.len() + 1,
            p.at.w.max(171.),
            36.,
            |b, i, v| {
                if i == 0 {
                    b.option(
                        v,
                        Act::SetPickRound(None),
                        "全部回合",
                        "",
                        r.pick_round.is_none(),
                        INK,
                    )
                } else {
                    let rd = &t.rounds[i - 1];
                    let c = match rd.won(&r.project.player) {
                        Some(true) => WIN,
                        Some(false) => RED,
                        None => INK,
                    };
                    b.option(
                        v,
                        Act::SetPickRound(Some(rd.n)),
                        format!("第 {} 回合", rd.n),
                        "",
                        r.pick_round == Some(rd.n),
                        c,
                    )
                }
            },
        ),
        Menu::PickSide => dropdown(b, p, 2, p.at.w.max(164.), 37., |b, i, v| {
            b.option(
                v,
                Act::Filter(i == 1),
                if i == 0 {
                    "当前玩家"
                } else {
                    "全部玩家"
                },
                if i == 0 { "user-round" } else { "users-round" },
                r.all == (i == 1),
                INK,
            )
        }),
        Menu::Events(first) => {
            let ids = r.options();
            if ids.is_empty() {
                dropdown(b, p, 1, p.at.w, 38., |b, _, v| {
                    b.center(v, "本回合没有符合条件的事件", DIM)
                });
                return;
            }
            let current = r.chosen[usize::from(!first)];
            dropdown(b, p, ids.len() + 1, p.at.w, 39., |b, j, v| {
                if j == 0 {
                    return b.option(
                        v,
                        Act::ClearEvent(first),
                        "请选择事件",
                        "",
                        current.is_none(),
                        DIM,
                    );
                }
                let i = ids[j - 1];
                if b.over(v) {
                    b.fill(v, HOVER)
                } else if Some(i) == current {
                    b.tint(v, TINT, 0.)
                }
                feed::entry(b, r, i, v);
                b.zone(v, Act::ApplyEvent(first, i), feed::describe(t, i));
            })
        }
        _ => {}
    }
}
fn legend(b: &mut Board, p: &Popup) {
    let v = anchor(b, p, 232., 172.);
    b.pop(v);
    b.zone(v, Act::Swallow, "");
    for (i, (icon, label, c)) in [
        ("crosshair", "开火", 0xffde88),
        ("Smoke Grenade", "烟雾", 0xb8d9f3),
        ("Flashbang", "闪光", 0xfff4b2),
        ("HE Grenade", "高爆", 0xff8977),
        ("Molotov", "燃烧", 0xffab57),
        ("Decoy Grenade", "诱饵", 0xc1adff),
        ("blind", "已致盲", WHITE),
        ("bomb", "安放炸弹", GOLD),
        ("defuser", "拆弹", BLUE),
        ("flashbangassist", "闪光助攻", WHITE),
    ]
    .into_iter()
    .enumerate()
    {
        let area = v.local(
            12. + (i % 2) as f32 * 105.,
            9. + (i / 2) as f32 * 31.,
            102.,
            30.,
        );
        let glyph = area.local(2., 0., 20., 30.).centered(17., 17.);
        if i == 0 {
            b.icon(glyph, icon, 17., c)
        } else {
            b.game(glyph, icon, c, 1., false)
        }
        b.body(area.local(30., 0., 72., 30.), label, INK);
    }
}
fn help(b: &mut Board, p: &mut Popup) {
    let rows: [(&str, &[&str]); 12] = [
        ("播放或暂停", &["空格"]),
        ("按住临时隐藏地图上的事件", &["H"]),
        ("前后跳转 5 秒", &["←", "→"]),
        ("逐 Tick 微调", &["Shift", "+", "←", "→"]),
        ("设为开始", &["I"]),
        ("设为结束", &["O"]),
        ("清除选段", &["右键时间轴"]),
        ("时间轴缩放", &["滚轮", "−", "+"]),
        ("浏览时间轴图标或回合", &["↑", "↓"]),
        ("平移时间轴", &["Shift", "+", "滚轮"]),
        ("缩至全场", &["0"]),
        ("还原地图", &["Esc"]),
    ];
    let line_h = 22. + 2. * (b.h * 0.016 - 3.).clamp(6., 12.);
    let height = line_h * rows.len() as f32;
    let v = dialog(b, 440., height + 83., "keyboard", "快捷键");
    let list = v.local(23., 64., v.w - 46., v.h - 82.);
    p.max = (height - list.h).max(0.);
    p.scroll = p.scroll.clamp(0., p.max);
    b.layer(list, |b| {
        for (i, (action, keys)) in rows.into_iter().enumerate() {
            let line = list.local(0., line_h * i as f32 - p.scroll, list.w, line_h);
            if i > 0 {
                b.tint(line.local(0., 0., line.w, 1.), 0xe1ebff0c, 0.)
            }
            b.txt(line, action, 14., 440., INK, -1);
            let mut x = line.right();
            for &key in keys.iter().rev() {
                let separator = key == "+" && keys.first() == Some(&"Shift");
                let sz = if separator {
                    9.
                } else {
                    (b.measure(key, 12., 440.) + 10.).max(22.)
                };
                let k = rect(x - sz, line.cy() - 10.5, sz, 21.);
                if !separator {
                    b.tint(k, 0x242734ff, 5.)
                }
                b.txt(k, key, 12., 440., 0xd2d7e4, 0);
                x -= sz + 5.;
            }
        }
    });
    b.scrollbar(list, p.scroll, p.max);
}
fn rounds(b: &mut Board, r: &Session, p: &mut Popup) {
    let tl = r.tl();
    let n = tl.rounds.len();
    let cols = if b.w < 775. { 2 } else { 3 };
    let rows = n.div_ceil(cols);
    let h = (b.h * 0.0475).clamp(33., 44.);
    let area = dialog(b, 874., rows as f32 * h + 121., "layout-grid", "跳转到回合");
    let header = area.local(18., 56., area.w - 36., 32.);
    b.body(header, "本段视角", DIM);
    let name = tl.player(&r.cut.player).map_or("—", |p| p.name.as_str());
    b.txt(
        header.local(64., 0., header.w - 180., header.h),
        name.to_string(),
        13.,
        590.,
        MINT,
        -1,
    );
    b.txt(
        header.local(header.w - 106., 0., 106., header.h),
        format!("{n} 回合"),
        13.,
        510.,
        DIM,
        1,
    );
    let grid = area.local(18., 101., area.w - 36., area.h - 121.);
    let gap = (b.w * 0.013).clamp(12., 20.);
    let width = (grid.w + gap) / cols as f32 - gap;
    let size = (14. + (r.view.scale(tl) as f32 - 1.) / 3.).min(17.);
    p.max = (rows as f32 * h - grid.h).max(0.);
    if p.scroll < 0. {
        p.scroll = (((r.idx() % rows) as f32 + 0.5) * h - grid.h * 0.5).clamp(0., p.max)
    }
    p.scroll = p.scroll.clamp(0., p.max);
    b.layer(grid, |b| {
        for (i, rd) in tl.rounds.iter().enumerate() {
            let v = grid.local(
                (i / rows) as f32 * (width + gap),
                (i % rows) as f32 * h - p.scroll,
                width,
                h,
            );
            if v.y > grid.bottom() || v.bottom() < grid.y {
                continue;
            }
            let hot = b.over(v);
            let current = i == r.idx();
            let win = rd.won(&r.project.player);
            let color = match win {
                Some(true) => 0x97f3bb,
                Some(false) => 0xff8e93,
                None => DIM,
            };
            let tint = side(rd.winner);
            if side_ok(rd.winner) {
                b.grad(
                    v,
                    180.,
                    op(tint, if current { 18 } else { 8 }),
                    op(tint, if hot || current { 62 } else { 42 }),
                );
                b.game(
                    v.local(98., 0., 24., v.h).centered(17., 17.),
                    insignia(rd.winner),
                    tint,
                    0.84,
                    false,
                )
            }
            if hot {
                b.tint(v, FAINT, 0.)
            }
            b.tint(v.local(0., v.h - 1., v.w, 1.), 0xe1ebff15, 0.);
            if current {
                b.fill(v.local(0., 0., 2., v.h), color)
            }
            if let Some(won) = win {
                b.icon(
                    v.local(8., 0., 15., v.h),
                    if won { "check" } else { "x" },
                    14.,
                    color,
                )
            }
            b.txt(
                v.local(27., 0., 27., v.h),
                rd.n.to_string(),
                14.,
                660.,
                color,
                -1,
            );
            b.txt(
                v.local(55., 0., 45., v.h),
                stamp(rd.start as f64 / tl.rate),
                12.,
                500.,
                DIM,
                -1,
            );
            let summary = tl
                .events
                .iter()
                .filter(|e| e.round == rd.n && rail::player_event(e, &r.cut.player));
            let deaths = summary.clone().any(|e| e.victim == r.cut.player);
            let kills = summary.filter(|e| e.victim != r.cut.player).count();
            if deaths {
                b.icon(v.local(v.w - 27., 0., 18., v.h), "death", size, DEATH)
            }
            let gap = size.min((width - 154.) / kills.max(1) as f32);
            for j in 0..kills {
                b.icon(
                    v.local(v.w - 32. - (j + 1) as f32 * gap, 0., gap, v.h),
                    "crosshair",
                    size,
                    0x77e4c8,
                )
            }
            b.zone(
                v,
                Act::Round(i),
                format!(
                    "第 {} 回合 · {} · {} – {}",
                    rd.n,
                    side_name(rd.winner),
                    tl.tick_time(rd.start),
                    tl.tick_time(rd.end)
                ),
            )
        }
    });
    b.scrollbar(grid, p.scroll, p.max);
}
fn form(b: &mut Board, r: &Session, fields: &[Entity<InputState>], editing: Option<usize>) {
    let rect = dialog(b, 620., 351., "scissors", "按事件选段");
    let w = rect.w - 46.;
    let v = rect.local(23., 79., w, rect.h - 79.);
    let n = r.options().len();
    let count = format!("{n} 条事件");
    let count_w = b.measure(&count, 13., 440.) + 2.;
    let sw = (w - count_w - 24.) / 2.;
    let label = r
        .pick_round
        .map_or_else(|| "全部回合".to_owned(), |n| format!("第 {n} 回合"));
    menu_button(b, v.local(0., 0., sw, 34.), Act::PickRound, label);
    menu_button(
        b,
        v.local(sw + 12., 0., sw, 34.),
        Act::PickSide,
        if r.all {
            "全部玩家".into()
        } else {
            "当前玩家".into()
        },
    );
    b.txt(
        v.local(w - count_w, 0., count_w, 34.),
        count,
        13.,
        440.,
        DIM,
        1,
    );
    for (i, (title, label)) in [("开始事件", "提前（秒）"), ("结束事件", "延后（秒）")]
        .into_iter()
        .enumerate()
    {
        let row = v.local(0., 50. + i as f32 * 56., w, 40.);
        b.txt(
            row.local(0., 0., 60., row.h),
            title,
            13.,
            440.,
            0xb5bacb,
            -1,
        );
        let box2 = row.local(64., 0., w - 64., row.h);
        menu_button(
            b,
            box2,
            Act::ChooseEvent(i == 0),
            if r.chosen[i].is_none() {
                "请选择事件".into()
            } else {
                String::new()
            },
        );
        if let Some(idx) = r.chosen[i] {
            feed::entry(b, r, idx, box2.local(2., 0., box2.w - 34., box2.h))
        }
        let col = v.local(i as f32 * (w + 16.) / 2., 162., (w - 16.) / 2., 34.);
        b.txt(col, label, 13., 440., 0xb5bacb, -1);
        let inp = col.local(77., 0., col.w - 77., col.h);
        b.tint(inp, 0xffffff05, 0.);
        b.field(inp.inset(6.), &fields[i + 3], 14., INK);
        b.zone(inp, Act::Field(i + 3), "");
        b.tint(
            inp.local(0., inp.h - 1., inp.w, 1.),
            if editing == Some(i + 3) {
                op(MINT, 255)
            } else {
                0xe1ebff19
            },
            0.,
        );
    }
    let opt = r.event_range();
    let area = v.local(0., 215., w - 151., 34.);
    if let Some((a, z)) = opt {
        b.txt(
            area,
            format!("{} – {}", r.tl().tick_time(a), r.tl().tick_time(z)),
            13.,
            550.,
            MINT,
            -1,
        );
    } else if !r.chosen.contains(&None) && r.padding.iter().all(|s| !s.is_empty()) {
        b.txt(
            area,
            "时间必须在 Demo 范围内，结束时间应晚于开始时间。",
            12.,
            440.,
            RED,
            -1,
        )
    }
    b.zone(area, Act::Swallow, "选段范围");
    b.button(
        v.local(w - 139., 215., 139., 34.),
        Act::UseRange,
        "应用事件区间",
        "check",
        true,
    )
}
fn queue(b: &mut Board, r: &Session, p: &mut Popup) {
    let n = r.project.clips.len();
    let done = r
        .project
        .clips
        .iter()
        .filter(|c| c.status == Status::Done)
        .count();
    let detail = if r.output_info { 40. } else { 0. };
    let editing = r.cut.edit.is_some();
    let busy = r.capture.is_some();
    let w = (b.w * 0.94).min(810.) - 46.;
    let mut expanded = vec![];
    if let Some(error) = r
        .project
        .clips
        .iter()
        .find(|c| r.detail.as_ref() == Some(&c.id))
        .and_then(|c| c.error.as_ref())
    {
        let mut line = String::new();
        let mut used = 0.;
        for c in error.chars().take(4096) {
            let advance = if c.is_ascii() {
                if c.is_ascii_uppercase() { 9. } else { 7.5 }
            } else {
                13.
            };
            if c == '\n' || used + advance > w - 45. {
                expanded.push(std::mem::take(&mut line));
                used = 0.;
            }
            if !c.is_control() {
                line.push(c);
                used += advance
            }
        }
        if !line.is_empty() {
            expanded.push(line)
        }
    }
    let lines_h = if expanded.is_empty() {
        0.
    } else {
        expanded.len() as f32 * 20. + 18.
    };
    let size_of = |c: &take::projects::Clip| {
        65. + if c.error.is_none() {
            0.
        } else {
            27. + if r.detail.as_ref() == Some(&c.id) {
                lines_h
            } else {
                0.
            }
        }
    };
    let content = if n == 0 {
        165.
    } else {
        r.project.clips.iter().map(size_of).sum::<f32>() - 8.
    };
    let header = 180. + detail + if editing { 62. } else { 0. } + if busy { 58. } else { 0. };
    let area = dialog(b, 810., header + content + 22., "list-video", "录制队列");
    let v = area.local(23., 79., w, area.h - 79.);
    b.txt(v.local(0., 0., 44., 34.), "已完成", 13., 540., DIM, -1);
    let count = format!("{done} / {n}");
    let tw = b.measure(&count, 13., 660.) + 1.;
    b.txt(v.local(49., 0., tw, 34.), count, 13., 660., INK, -1);
    let mut label_x = 49. + tw + 14.;
    if n > 0 {
        let line = v.local(label_x, 14.5, 115., 5.);
        b.tint(line, 0x2a3441ff, 3.);
        if done > 0 {
            b.tint(
                line.local(0., 0., line.w * done as f32 / n as f32, 5.),
                op(MINT, 255),
                3.,
            )
        }
        label_x += 131.;
    }
    if r.project.revision > 0 {
        b.txt(
            v.local(label_x, 0., 135., 34.),
            "已自动保存",
            12.,
            440.,
            DIM,
            -1,
        )
    }
    if let Some(current) = &r.capture {
        let pausing = current.pause.load(Ordering::Acquire);
        b.button(
            v.local(w - 150., 0., 150., 34.),
            if pausing { Act::None } else { Act::Pause },
            if pausing {
                "本段结束后暂停…"
            } else {
                "本段结束后暂停"
            },
            "",
            false,
        )
    } else {
        b.button(
            v.local(w - 110., 0., 110., 34.),
            if !editing && r.project.next().is_some() {
                Act::Record
            } else {
                Act::None
            },
            "开始录制",
            "play",
            true,
        );
    }
    let folder = v.local(0., 48., w, 39.);
    if b.over(folder) {
        b.tint(folder, FAINT, 0.)
    }
    for y in [48., 86. + detail] {
        b.tint(v.local(0., y, w, 1.), 0xe1ebff0c, 0.)
    }
    b.icon(folder.local(2., 0., 18., 39.), "folder-open", 16., MINT);
    b.txt(
        folder.local(27., 0., 55., 39.),
        "录制输出",
        13.,
        440.,
        0xb6bbca,
        -1,
    );
    b.txt(
        folder.local(86., 0., w - 125., 39.),
        r"D:\Videos\CS",
        13.,
        540.,
        0xeeedf6,
        -1,
    );
    b.icon(
        folder.local(w - 18., 0., 16., 39.),
        if r.output_info {
            "chevron-up"
        } else {
            "chevron-down"
        },
        14.,
        DIM,
    );
    b.zone(folder, Act::Output, "录制参数");
    if r.output_info {
        b.tint(v.local(0., 86., w, 1.), 0xe1ebff0c, 0.);
        b.body(
            v.local(36., 87., w - 52., 40.),
            "HLAE · 600 FPS · HEVC AMF · QP 12 · MP4 + WAV",
            0xbbc1cf,
        )
    }
    if let Some(active) = &r.capture {
        let value = active.progress.clamp(0., 1.);
        let title = if active.checking {
            "正在核验素材"
        } else {
            "录制中"
        };
        b.body(v.local(0., 98. + detail, w - 80., 25.), title, INK);
        b.txt(
            v.local(w - 80., 98. + detail, 80., 25.),
            format!("{:.0}%", value * 100.),
            13.,
            540.,
            MINT,
            1,
        );
        b.tint(v.local(0., 132. + detail, w, 5.), 0x2a3441ff, 3.);
        if value > 0. {
            b.tint(v.local(0., 132. + detail, w * value, 5.), op(MINT, 255), 3.)
        }
    }
    if editing {
        let msg = v.local(0., 101. + detail, w, 48.);
        b.tint(msg, TINT, 8.);
        b.center(msg, "请先保存或取消正在编辑的片段。", MINT)
    }
    let list = area.local(23., header, w, area.h - header - 22.);
    if n == 0 {
        b.icon(
            list.centered(36., 36.).shift(0., -35.),
            "scissors",
            24.,
            MINT,
        );
        b.txt(
            list.centered(w, 26.).shift(0., 4.),
            "队列里还没有片段",
            15.,
            610.,
            INK,
            0,
        );
        b.txt(
            list.centered(w, 26.).shift(0., 34.),
            "在时间轴拖出选区，点击「加入队列」。",
            13.,
            440.,
            DIM,
            0,
        );
        return;
    }
    p.max = (content - list.h).max(0.);
    p.scroll = p.scroll.clamp(0., p.max);
    b.layer(list, |b| {
        let mut y = list.y - p.scroll;
        for (i, c) in r.project.clips.iter().enumerate() {
            let h = size_of(c);
            let v = rect(list.x, y, list.w, h - 8.);
            y += h;
            if v.bottom() < list.y || v.y > list.bottom() {
                continue;
            }
            b.tint(v.local(0., 0., w, 1.), 0xe1ebff0c, 0.);
            if r.cut.edit.as_deref() == Some(&c.id) {
                b.tint(v, TINT, 0.)
            }
            let name = r
                .tl()
                .player(&c.player)
                .map_or(c.player.as_str(), |pl| pl.name.as_str());
            let row = v.local(4., 11., w - 8., 35.);
            let title = row.local(0., 0., w - 530., 35.);
            if b.over(title) {
                b.tint(title, FAINT, 4.)
            }
            b.txt(
                title.local(4., 0., 24., 35.),
                format!("{:02}", i + 1),
                12.,
                450.,
                0x979bac,
                -1,
            );
            b.txt(
                title.local(32., 0., title.w - 36., 35.),
                name.to_owned(),
                14.,
                610.,
                MINT,
                -1,
            );
            b.zone(
                title,
                if busy { Act::None } else { Act::Locate(i) },
                format!("定位片段 · {name}"),
            );
            let tc = row.local(w - 516., 0., 188., 35.);
            b.txt(
                tc,
                format!(
                    "{} – {}",
                    r.tl().tick_time(c.start),
                    r.tl().tick_time(c.end)
                ),
                13.,
                530.,
                0xe1e3ec,
                -1,
            );
            b.zone(
                tc,
                if busy { Act::None } else { Act::Locate(i) },
                format!("{} — {}", c.start, c.end),
            );
            b.txt(
                row.local(w - 314., 0., 80., 35.),
                format!("{:.2} s", (c.end - c.start) as f64 / r.tl().rate),
                12.,
                440.,
                DIM,
                -1,
            );
            let state = match c.status {
                Status::Done => 0x7edeb6,
                Status::Interrupted | Status::Recording => RED,
                Status::Checking => GOLD,
                _ => 0xb6bdcd,
            };
            b.tint(row.local(w - 220., 14.5, 6., 6.), op(state, 255), 3.);
            b.txt(
                row.local(w - 206., 0., 68., 35.),
                c.status.text(),
                12.,
                470.,
                state,
                -1,
            );
            let show_file = c.take.is_some();
            let action_start = if show_file { w - 41. } else { w - 82. };
            if let Some(path) = &c.take {
                let file = row.local(
                    w - 126.,
                    1.,
                    if c.status == Status::Done {
                        116.
                    } else if c.unsettled() {
                        82.
                    } else {
                        36.
                    },
                    33.,
                );
                b.icon(file.local(0., 0., 18., 33.), "folder-open", 15., MINT);
                if file.w > 40. {
                    b.txt(
                        file.local(21., 0., file.w - 20., 33.),
                        path.file_name()
                            .unwrap_or_default()
                            .to_string_lossy()
                            .into_owned(),
                        12.,
                        510.,
                        MINT,
                        -1,
                    )
                }
                b.zone(file, Act::Reveal(i), path.display().to_string())
            }
            let edit = row.local(
                if c.unsettled() { action_start } else { w - 82. },
                1.,
                33.,
                33.,
            );
            match c.status {
                _ if busy => {}
                _ if c.unsettled() => b.btn(
                    edit,
                    Act::RetryRecovery,
                    "refresh-cw",
                    16.,
                    GOLD,
                    "重新检查素材",
                ),
                Status::Pending => b.btn(edit, Act::Edit(i), "pencil-line", 16., DIM, "编辑"),
                Status::Interrupted => b.btn(edit, Act::Retry(i), "undo-2", 16., DIM, "重新排队"),
                _ => {}
            }
            if !busy && !c.unsettled() && c.status != Status::Done {
                b.btn(
                    row.local(w - 41., 1., 33., 33.),
                    Act::Remove(i),
                    "trash-2",
                    16.,
                    DIM,
                    "移除",
                )
            }
            if let Some(err) = &c.error {
                let problem = v.local(4., 46., w - 8., 27.);
                let open = r.detail.as_ref() == Some(&c.id);
                b.txt(
                    problem.local(0., 0., problem.w - 123., 27.),
                    "请检查异常原因后手动重新排队。",
                    13.,
                    440.,
                    RED,
                    -1,
                );
                let toggle = problem.local(problem.w - 85., 0., 85., 27.);
                b.icon(
                    toggle.local(4., 0., 19., 27.),
                    if open { "chevron-up" } else { "chevron-down" },
                    14.,
                    RED,
                );
                b.txt(
                    toggle.local(24., 0., 61., 27.),
                    "技术详情",
                    13.,
                    440.,
                    RED,
                    1,
                );
                b.zone(
                    toggle,
                    Act::Details(i),
                    if open { "收起" } else { "展开详情" },
                );
                if open {
                    let detail = v.local(4., 76., w - 8., lines_h);
                    b.fill(detail, 0x1b1c20);
                    for (i, line) in expanded.iter().enumerate() {
                        b.body(
                            detail.local(12., 9. + i as f32 * 20., detail.w - 24., 20.),
                            line.to_string(),
                            0xcdd1dc,
                        )
                    }
                    b.zone(detail, Act::Swallow, err.clone());
                }
            }
        }
    });
    b.scrollbar(list, p.scroll, p.max)
}
