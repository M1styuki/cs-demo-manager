//! All artwork resolves against the embedded catalog, never an untrusted file path.
use gpui_kit::{AssetSource, SharedString};
use std::borrow::Cow;
include!(concat!(env!("OUT_DIR"), "/assets.rs"));
pub struct Art;
impl AssetSource for Art {
    fn load(&self, path: &str) -> anyhow::Result<Option<Cow<'static, [u8]>>> {
        // CSS :target hides the outer discs when the original SVG is used
        // as an emblem mask. The native SVG renderer does not set :target.
        if matches!(path, "icons/ct-mask.svg" | "icons/t-mask.svg") {
            let file = if path.ends_with("/ct-mask.svg") {
                "icons/counter-terrorist-icon.svg"
            } else {
                "icons/terrorist-icon.svg"
            };
            let bytes = self.load(file)?.unwrap();
            let svg = std::str::from_utf8(&bytes)?
                .lines()
                .filter(|s| !s.trim_start().starts_with("<ellipse"))
                .collect::<Vec<_>>()
                .join("\n");
            return Ok(Some(Cow::Owned(svg.into_bytes())));
        }
        if let Some((_, bytes)) = ASSETS.iter().find(|(name, _)| *name == path) {
            Ok(Some(Cow::Borrowed(*bytes)))
        } else {
            gpui_kit::assets::Assets.load(path)
        }
    }
    fn list(&self, path: &str) -> anyhow::Result<Vec<SharedString>> {
        let mut values = gpui_kit::assets::Assets.list(path)?;
        values.extend(
            ASSETS
                .iter()
                .filter(|(s, _)| s.starts_with(path))
                .map(|(s, _)| SharedString::from(*s)),
        );
        Ok(values)
    }
}
pub fn has(path: &str) -> bool {
    ASSETS.iter().any(|(s, _)| *s == path)
}
/// Dimensions in the IHDR of a bundled PNG, without decoding its pixels.
pub fn thumbnail_size(path: &str) -> Option<(f32, f32)> {
    let bytes = Art.load(path).ok()??;
    let w = u32::from_be_bytes(bytes.get(16..20)?.try_into().ok()?);
    let h = u32::from_be_bytes(bytes.get(20..24)?.try_into().ok()?);
    (w > 0 && h > 0).then_some((w as f32, h as f32))
}

pub fn thumbnail(map: &str) -> String {
    let name = format!("thumbnails/{map}.png");
    if has(&name) {
        name
    } else {
        "thumbnails/unknown.png".into()
    }
}
pub fn glyph(name: &str) -> Option<&'static str> {
    let id: String = name
        .bytes()
        .filter(u8::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_lowercase() as char)
        .collect();
    let s = match id.as_str() {
        "ak47" => "ak47",
        "aug" => "aug",
        "awp" => "awp",
        "bizon" | "ppbizon" => "bizon",
        "bomb" | "c4" | "plantedc4" => "bomb",
        "cz75" | "cz75auto" | "cz75a" => "cz75a",
        "deagle" | "deserteagle" => "deagle",
        "decoy" | "decoygrenade" => "decoy",
        "defuser" | "defusekit" => "defuser",
        "dualelite" | "dualberettas" | "elite" => "dual-elite",
        "famas" => "famas",
        "fiveseven" => "five-seven",
        "flashbang" | "flash" => "flashbang",
        "g3sg1" => "g3sg1",
        "galil" | "galilar" => "galilar",
        "glock" | "glock18" => "glock",
        "he" | "hegrenade" | "highexplosivegrenade" => "he-grenade",
        "incendiary" | "incendiarygrenade" | "incgrenade" => "incendiary-grenade",
        "m249" => "m249",
        "m4a1s" | "m4a1" | "m4a1silencer" => "m4a1",
        "m4a4" => "m4a4",
        "mac10" => "mac10",
        "mag7" => "mag7",
        "molotov" | "inferno" | "molotovcocktail" => "molotov",
        "mp5sd" => "mp5sd",
        "mp7" => "mp7",
        "mp9" => "mp9",
        "negev" => "negev",
        "nova" => "nova",
        "p2000" | "hkp2000" => "p2000",
        "p250" => "p250",
        "p90" => "p90",
        "r8" | "revolver" | "r8revolver" => "revolver",
        "sawedoff" => "sawed-off",
        "scar20" => "scar20",
        "sg556" | "sg553" => "sg553",
        "smokegrenade" | "smoke" => "smoke-grenade",
        "ssg08" => "ssg08",
        "tec9" => "tec9",
        "ump45" => "ump45",
        "usps" | "usp" | "uspsilencer" => "usps",
        "world" | "worldspawn" => "world",
        "xm1014" => "xm1014",
        "zeus" | "zeusx27" | "taser" => "zeus",
        "helmet" | "armorwithhelmet" => return Some("icons/armor-with-helmet-icon.svg"),
        "kevlar" | "armor" => return Some("icons/armor-icon.svg"),
        "blind" => return Some("icons/blind-icon.svg"),
        "counterterrorist" | "ct" => return Some("icons/ct-mask.svg"),
        "terrorist" | "t" => return Some("icons/t-mask.svg"),
        "headshot" => return Some("icons/headshot-icon.svg"),
        "explosion" => return Some("icons/explosion-icon.svg"),
        "flashbangassist" => return Some("icons/flashbang-assist-icon.svg"),
        v if v.contains("knife") || v.contains("bayonet") || v == "karambit" => "knife",
        _ => return None,
    };
    let key = format!("weapons/{s}-icon.svg");
    ASSETS.iter().find(|(k, _)| *k == key).map(|a| a.0)
}
pub fn aspect(path: &str) -> f32 {
    ASSETS
        .iter()
        .find(|(p, _)| *p == path)
        .and_then(|(_, data)| {
            let prefix = std::str::from_utf8(data.get(..data.len().min(340))?).ok()?;
            let mut it = prefix
                .split_once("viewBox=\"")?
                .1
                .split('"')
                .next()?
                .split_ascii_whitespace()
                .skip(2);
            Some(it.next()?.parse::<f32>().ok()? / it.next()?.parse::<f32>().ok()?)
        })
        .unwrap_or(1.)
}
