//! Decodes the CSDM export produced by csda 1.16.0. Column order is versioned
//! with the bundled analyzer; binary position columns contain big-endian values.
use crate::model::*;
use anyhow::{Context, Result, bail, ensure};
use csv::{ReaderBuilder, StringRecord};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    path::Path,
};

pub struct Csv<'a> {
    pub dir: &'a Path,
    pub name: &'a str,
}
impl Csv<'_> {
    fn read(
        &self,
        suffix: &str,
        cols: usize,
        mut f: impl FnMut(&StringRecord) -> Result<()>,
    ) -> Result<()> {
        let file = self.dir.join(format!("{}_{}.csv", self.name, suffix));
        let mut reader = ReaderBuilder::new()
            .has_headers(false)
            .from_path(file)
            .with_context(|| format!("解析结果缺少 {suffix}"))?;
        let mut r = StringRecord::new();
        while reader.read_record(&mut r)? {
            ensure!(r.len() >= cols, "{suffix} 数据列不完整");
            f(&r).with_context(|| format!("{suffix} 第 {} 行", reader.position().record()))?;
        }
        Ok(())
    }
}
fn n<T: std::str::FromStr>(r: &StringRecord, i: usize) -> Result<T> {
    r.get(i)
        .and_then(|s| s.parse().ok())
        .with_context(|| format!("无法读取数据列 {}", i + 1))
}
fn pos(r: &StringRecord, i: usize) -> Result<Pos> {
    Ok(Pos {
        x: n(r, i)?,
        y: n(r, i + 1)?,
        z: n(r, i + 2)?,
    })
}
fn bytes(s: &str) -> Result<Vec<u8>> {
    Ok(hex::decode(
        s.strip_prefix("\\x").context("轨迹缺少二进制前缀")?,
    )?)
}
fn unpack<const K: usize>(s: &str) -> Result<Vec<[u8; K]>> {
    let b = bytes(s)?;
    ensure!(b.len() % K == 0, "轨迹长度无效");
    Ok(b.chunks_exact(K).map(|c| c.try_into().unwrap()).collect())
}
fn ints(s: &str) -> Result<Vec<i32>> {
    Ok(unpack(s)?.into_iter().map(i32::from_be_bytes).collect())
}
fn floats(s: &str) -> Result<Vec<f32>> {
    let v: Vec<_> = unpack(s)?.into_iter().map(f32::from_be_bytes).collect();
    ensure!(v.iter().all(|n| n.is_finite()), "坐标无效");
    Ok(v)
}
fn array(s: &str) -> Result<Vec<String>> {
    let raw = s
        .strip_prefix('{')
        .and_then(|s| s.strip_suffix('}'))
        .context("状态数组无效")?;
    if raw.is_empty() {
        return Ok(vec![]);
    }
    let mut list = Vec::new();
    let mut field = String::new();
    let (mut quoted, mut escape) = (false, false);
    for c in raw.chars() {
        if escape {
            field.push(c);
            escape = false
        } else if c == '\\' {
            escape = true
        } else if c == '"' {
            quoted = !quoted
        } else if c == ',' && !quoted {
            list.push(std::mem::take(&mut field))
        } else {
            field.push(c)
        }
    }
    ensure!(!quoted && !escape, "状态数组不完整");
    list.push(field);
    Ok(list)
}
fn path(r: &StringRecord, i: usize) -> Result<Vec<(Tick, Pos)>> {
    let t = ints(&r[i])?;
    let x = floats(&r[i + 1])?;
    let y = floats(&r[i + 2])?;
    let z = floats(&r[i + 3])?;
    ensure!(
        t.is_sorted() && [x.len(), y.len(), z.len()].iter().all(|l| *l == t.len()),
        "轨迹坐标不匹配"
    );
    Ok(t.into_iter()
        .enumerate()
        .map(|(i, t)| {
            (
                t,
                Pos {
                    x: x[i],
                    y: y[i],
                    z: z[i],
                },
            )
        })
        .collect())
}
fn decode_track(r: &StringRecord, rate: f64) -> Result<Track> {
    let movement = path(r, 3)?;
    let yaw = floats(&r[7])?;
    let flash = floats(&r[8])?;
    let duck = bytes(&r[9])?;
    let air = bytes(&r[10])?;
    ensure!(
        [yaw.len(), flash.len(), duck.len(), air.len()]
            .iter()
            .all(|l| *l == movement.len()),
        "动作采样不同步"
    );
    let points = movement
        .into_iter()
        .enumerate()
        .map(|(i, (tick, pos))| Movement {
            tick,
            pos,
            yaw: yaw[i],
            flash: flash[i],
            duck: duck[i] == 1,
            air: air[i] == 1,
        })
        .collect();
    let ticks = ints(&r[11])?;
    let flags = [12, 17, 18, 19, 20, 21, 22, 23]
        .into_iter()
        .map(|j| bytes(&r[j]))
        .collect::<Result<Vec<_>>>()?;
    let nums = (13..=16).map(|j| ints(&r[j])).collect::<Result<Vec<_>>>()?;
    let items = (24..=30)
        .map(|j| array(&r[j]))
        .collect::<Result<Vec<_>>>()?;
    ensure!(
        ticks.is_sorted()
            && flags.iter().all(|v| v.len() == ticks.len())
            && nums.iter().all(|v| v.len() == ticks.len())
            && items.iter().all(|v| v.len() == ticks.len()),
        "装备与血量数据不完整"
    );
    let states = ticks
        .into_iter()
        .enumerate()
        .map(|(i, tick)| State {
            tick,
            alive: flags[0][i] == 1,
            side: nums[0][i] as u8,
            money: nums[1][i],
            hp: nums[2][i],
            armor: nums[3][i],
            helmet: flags[1][i] == 1,
            bomb: flags[2][i] == 1,
            kit: flags[3][i] == 1,
            scope: flags[4][i] == 1,
            defusing: flags[5][i] == 1,
            planting: flags[6][i] == 1,
            hostage: flags[7][i] == 1,
            active: items[0][i].clone(),
            equipment: items[1][i].clone(),
            grenades: items[2][i].clone(),
            pistols: items[3][i].clone(),
            smgs: items[4][i].clone(),
            rifles: items[5][i].clone(),
            heavy: items[6][i].clone(),
        })
        .collect();
    let mut out = Track {
        id: r[1].to_owned(),
        name: r[2].trim().into(),
        points,
        states,
    };
    out.sample(rate);
    Ok(out)
}
type Rows = BTreeMap<u32, RoundData>;
type Delta = (Tick, String, u32, u32, i32);
type Stats = BTreeMap<u32, Vec<Delta>>;
fn finalize_scores(tl: &mut Timeline, stats: &mut Stats, rows: &mut Rows) {
    let mut totals = BTreeMap::<String, Score>::new();
    let mut affiliations = BTreeMap::new();
    for round in &tl.rounds {
        if !opposing(round.team_a, round.team_b) {
            continue;
        }
        for (id, side) in &round.sides {
            let team = if *side == round.team_a { 1 } else { 2 };
            let old = affiliations.entry(id.clone()).or_insert(team);
            if *old != team {
                *old = 0;
            }
        }
    }
    for round in &mut tl.rounds {
        let out = rows.entry(round.n).or_default();
        let changes = stats.entry(round.n).or_default();
        changes.sort_by_key(|v| v.0);
        let mut attending: BTreeSet<_> = round.sides.keys().cloned().collect();
        if attending.is_empty() {
            attending.extend(tl.players.iter().map(|p| p.id.clone()))
        }
        attending.extend(changes.iter().map(|d| d.1.clone()));
        for id in attending.into_iter().filter(|id| valid_id(id)) {
            let score = totals.entry(id.clone()).or_default();
            score.rounds += 1;
            score.t = round.start;
            out.scores.insert(id, vec![*score]);
        }
        for (tick, id, k, d, h) in changes.iter() {
            if let (Some(history), Some(score)) = (out.scores.get_mut(id), totals.get_mut(id)) {
                score.kills += k;
                score.deaths += d;
                score.damage += h;
                score.t = (*tick).max(round.start);
                if history.last().is_some_and(|v| v.t == score.t) {
                    history.pop();
                }
                history.push(*score);
            }
        }
        if opposing(round.team_a, round.team_b) {
            for (id, team) in &affiliations {
                if *team > 0 {
                    round.sides.entry(id.clone()).or_insert(if *team == 1 {
                        round.team_a
                    } else {
                        round.team_b
                    });
                }
            }
        }
        out.shots.sort_by_key(|s| s.t);
        out.blasts.sort_by_key(|a| a.t);
        out.damage.sort_by_key(|d| d.t);
        let mut last: HashMap<String, Damage> = HashMap::new();
        for d in &mut out.damage {
            let hit = d.before.min(100) - d.after.max(0);
            if hit > 0 {
                let carry = last
                    .get(&d.victim)
                    .map_or(0., |old| old.remaining(d.t, tl.rate));
                d.amount = (hit as f32 + carry).min((100 - d.after.max(0)) as f32);
                last.insert(d.victim.clone(), d.clone());
            }
        }
    }
}
fn projectile(r: &StringRecord) -> String {
    if r[3].is_empty() {
        r[2].to_string()
    } else {
        r[3].to_string()
    }
}

pub fn import(
    csv: Csv,
    mut cancelled: impl FnMut() -> bool,
    mut write: impl FnMut(u32, &RoundData) -> Result<()>,
) -> Result<Timeline> {
    let mut tl = Timeline::default();
    let mut rows = Rows::new();
    let mut stats = Stats::new();
    csv.read("demo", 12, |r| {
        ensure!(&r[1] == "CS2", "只支持 CS2 录像");
        tl.map = r[7].to_lowercase();
        tl.ticks = n(r, 10)?;
        tl.rate = n(r, 11)?;
        Ok(())
    })?;
    ensure!(
        tl.ticks > 0 && tl.rate > 0. && tl.rate.is_finite(),
        "缺少有效的回放时长"
    );
    csv.read("players", 2, |r| {
        if valid_id(&r[1]) && tl.player(&r[1]).is_none() {
            tl.players.push(Player {
                id: r[1].into(),
                name: r[0].trim().into(),
            });
        }
        Ok(())
    })?;
    // CSDA emits players from a Go map. Keep the first-run POV stable
    // across cache rebuilds. A stored project always chooses by Steam ID.
    tl.players.sort_by(|a, b| a.id.cmp(&b.id));
    csv.read("rounds", 23, |r| {
        let round = Round {
            n: n(r, 0)?,
            start: n(r, 1)?,
            freeze: n(r, 2)?,
            end: n(r, 3)?,
            official: n(r, 4)?,
            winner: n(r, 22)?,
            team_a: n(r, 9)?,
            team_b: n(r, 10)?,
            ..Default::default()
        };
        ensure!(
            !rows.contains_key(&round.n) && round.start <= tl.ticks,
            "回合数据异常"
        );
        rows.insert(round.n, RoundData::default());
        tl.rounds.push(round);
        Ok(())
    })?;
    tl.rounds.sort_by_key(|r| r.start);
    ensure!(
        !tl.rounds.is_empty() && !tl.players.is_empty(),
        "没有玩家或回合记录"
    );
    csv.read("players_economy", 8, |r| {
        let num: u32 = n(r, 7)?;
        let side = n(r, 2)?;
        if valid_id(&r[0])
            && side_ok(side)
            && let Some(round) = tl.rounds.iter_mut().find(|q| q.n == num)
        {
            round.sides.insert(r[0].into(), side);
        }
        Ok(())
    })?;
    csv.read("kills", 30, |r| {
        let e = Event {
            tick: n(r, 0)?,
            round: n(r, 1)?,
            kind: Kind::Kill,
            player: r[3].into(),
            name: r[2].trim().into(),
            side: n(r, 4)?,
            victim: r[7].into(),
            target: r[6].trim().into(),
            target_side: n(r, 8)?,
            assist: r[10].trim().into(),
            assister: r[11].into(),
            assist_side: n(r, 12)?,
            flash: &r[18] == "1",
            head: &r[16] == "1",
            weapon: r[14].into(),
            from: pos(r, 22)?,
            pos: pos(r, 27)?,
            ..Default::default()
        };
        let history = stats.entry(e.round).or_default();
        history.push((e.tick, e.victim.clone(), 0, 1, 0));
        if e.player != e.victim && opposing(e.side, e.target_side) {
            history.push((e.tick, e.player.clone(), 1, 0, 0))
        }
        tl.events.push(e);
        Ok(())
    })?;
    for (suffix, kind) in [
        ("bombs_planted", Kind::Plant),
        ("bombs_exploded", Kind::Explode),
        ("bombs_defused", Kind::Defuse),
    ] {
        csv.read(suffix, 9, |r| {
            let round = n(r, 1)?;
            let side = if kind == Kind::Defuse { CT } else { T };
            tl.events.push(Event {
                tick: n(r, 0)?,
                round,
                kind,
                player: r[3].into(),
                name: r[4].trim().into(),
                site: r[2].into(),
                pos: pos(r, 6)?,
                side,
                ..Default::default()
            });
            Ok(())
        })?;
    }
    tl.events.sort_by_key(|e| e.tick);
    let mut shots: HashMap<(u32, Tick, String, String), Vec<(String, usize)>> = HashMap::new();
    csv.read("shots", 14, |r| {
        if Utility::parse(&r[2]).is_some()
            || matches!(&r[2], "Knife" | "Unknown" | "World" | "C4" | "Bomb")
        {
            return Ok(());
        }
        let rn = n(r, 1)?;
        let t = n(r, 0)?;
        let rr = rows.entry(rn).or_default();
        shots
            .entry((rn, t, r[9].into(), r[2].into()))
            .or_default()
            .push((r[3].into(), rr.shots.len()));
        rr.shots.push(Shot {
            t,
            id: r[9].into(),
            origin: pos(r, 5)?,
            yaw: n(r, 13)?,
            victims: vec![],
        });
        Ok(())
    })?;
    csv.read("damages", 20, |r| {
        let rn = n(r, 1)?;
        let t = n(r, 0)?;
        let before: i32 = n(r, 4)?;
        let health: i32 = n(r, 2)?;
        if health <= 0 && n::<i32>(r, 3)? <= 0 {
            return Ok(());
        }
        let rr = rows.entry(rn).or_default();
        rr.damage.push(Damage {
            t,
            victim: r[12].into(),
            before,
            after: n(r, 5)?,
            amount: 0.,
        });
        if r[8] != r[12] && opposing(n(r, 9)?, n(r, 13)?) && health.min(before) > 0 {
            stats
                .entry(rn)
                .or_default()
                .push((t, r[8].into(), 0, 0, health.min(before)));
        }
        if let Some(list) = shots.get(&(rn, t, r[8].into(), r[16].into()))
            && valid_id(&r[12])
            && r[8] != r[12]
        {
            let mut matches = list.iter().filter(|(w, _)| {
                w == "0" || w.is_empty() || matches!(&r[19], "0" | "") || w == &r[19]
            });
            if let Some((_, i)) = matches.next()
                && matches.next().is_none()
            {
                let victims = &mut rr.shots[*i].victims;
                if !victims.iter().any(|s| s == &r[12]) {
                    victims.push(r[12].into())
                }
            }
        }
        Ok(())
    })?;
    for (suffix, kind) in [
        ("smokes_start", Utility::Smoke),
        ("flashbangs_explode", Utility::Flash),
        ("he_grenades_explode", Utility::Frag),
        ("decoys_start", Utility::Decoy),
    ] {
        csv.read(suffix, 7, |r| {
            rows.entry(n(r, 1)?).or_default().blasts.push(Blast {
                t: n(r, 0)?,
                id: projectile(r),
                kind,
                pos: pos(r, 4)?,
            });
            Ok(())
        })?;
    }
    csv.read("grenade_positions", 17, |r| {
        if let Some(kind) = Utility::parse(&r[3]) {
            let points = path(r, 13)?;
            if !points.is_empty() {
                rows.entry(n(r, 0)?).or_default().flights.push(Flight {
                    id: if r[2].is_empty() {
                        r[1].into()
                    } else {
                        r[2].into()
                    },
                    kind,
                    path: points,
                })
            }
        }
        Ok(())
    })?;
    csv.read("inferno_positions", 9, |r| {
        let mut hulls = Vec::new();
        for (t, s) in ints(&r[7])?.into_iter().zip(array(&r[8])?) {
            let coords = s
                .split(',')
                .filter(|v| !v.trim().is_empty())
                .map(|s| s.trim().parse::<f32>())
                .collect::<Result<Vec<_>, _>>()?;
            let pts = coords.chunks_exact(2).map(|v| (v[0], v[1])).collect();
            hulls.push((t, pts));
        }
        rows.entry(n(r, 0)?)
            .or_default()
            .fires
            .push(Fire { z: n(r, 6)?, hulls });
        Ok(())
    })?;
    finalize_scores(&mut tl, &mut stats, &mut rows);
    // Rows are normally grouped by round. Preserve arbitrary analyzer order
    // without holding the 100+ MiB CSV or one allocation per input tick.
    csv.read("positions", 31, |r| {
        if cancelled() {
            bail!("已取消解析")
        }
        let track = decode_track(r, tl.rate)?;
        if !track.states.is_empty() {
            rows.entry(n(r, 0)?).or_default().tracks.push(track);
        }
        Ok(())
    })?;
    for round in &tl.rounds {
        if cancelled() {
            bail!("已取消解析")
        }
        let mut data = rows.remove(&round.n).context("回合索引异常")?;
        data.tracks
            .sort_by(|a, b| a.id.cmp(&b.id).then(a.name.cmp(&b.name)));
        write(round.n, &data)?;
    }
    Ok(tl)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn binary_data_and_equipment() {
        assert_eq!(ints("\\x0000000100000100").unwrap(), [1, 256]);
        assert!(ints("\\x01").is_err());
        assert_eq!(
            array(r#"{"","HE Grenade,Smoke Grenade","Flashbang"}"#).unwrap(),
            ["", "HE Grenade,Smoke Grenade", "Flashbang"]
        );
    }
    #[test]
    fn scores_and_swaps() {
        let mut a = Round {
            n: 1,
            team_a: CT,
            team_b: T,
            ..Default::default()
        };
        a.sides.insert("123".into(), CT);
        let b = Round {
            n: 2,
            team_a: T,
            team_b: CT,
            start: 90,
            ..Default::default()
        };
        let mut tl = Timeline {
            rounds: vec![a, b],
            players: vec![Player {
                id: "123".into(),
                name: "A".into(),
            }],
            ..Default::default()
        };
        let mut stats = Stats::new();
        stats.insert(
            1,
            vec![(30, "123".into(), 1, 0, 45), (30, "123".into(), 0, 0, 15)],
        );
        let mut rows = Rows::new();
        finalize_scores(&mut tl, &mut stats, &mut rows);
        assert_eq!(rows[&1].score("123", 29).kills, 0);
        assert_eq!(rows[&1].score("123", 30).kills, 1);
        assert_eq!(rows[&2].score("123", 90).adr(), 30.);
        assert_eq!(tl.rounds[1].side("123"), T);
    }
}
