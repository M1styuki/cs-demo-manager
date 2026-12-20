use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
};

fn add_assets(dir: &Path, out: &mut String) {
    let mut paths: Vec<_> = fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().path())
        .collect();
    paths.sort();
    for path in paths {
        if path.is_dir() {
            add_assets(&path, out)
        } else if matches!(
            path.extension().and_then(|e| e.to_str()),
            Some("svg" | "png")
        ) {
            let key = path
                .strip_prefix("assets")
                .unwrap()
                .to_str()
                .unwrap()
                .replace('\\', "/");
            out.push_str(&format!(
                "({:?},include_bytes!(concat!(env!(\"CARGO_MANIFEST_DIR\"),\"/assets/\",{:?}))),\n",
                key, key
            ));
        }
    }
}
fn main() {
    println!("cargo:rustc-link-arg-bin=TAKE=/Brepro");
    println!("cargo:rerun-if-changed=assets");
    println!("cargo:rerun-if-changed=build/csda.exe");
    let dest = PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    println!("cargo:rerun-if-changed=build/NOTICES.txt");
    println!("cargo:rerun-if-changed=build/typefaces");
    let notices = fs::read("build/NOTICES.txt").expect("Run scripts/notices.py");
    fs::write(
        dest.join("notices.deflate"),
        miniz_oxide::deflate::compress_to_vec(&notices, 8),
    )
    .unwrap();
    let parser =
        fs::read("build/csda.exe").expect("CS Demo Analyzer missing. See the Windows workflow.");
    assert_eq!(
        format!("{:x}", Sha256::digest(&parser)),
        "13215e6b1a2113012980b3a28c8db0ef1c8a77ddc5c29d015f3a550cb9ff8ccd"
    );
    fs::write(
        dest.join("csda.deflate"),
        miniz_oxide::deflate::compress_to_vec(&parser, 8),
    )
    .unwrap();
    let mut src = "static ASSETS:&[(&str,&[u8])]=&[\n".to_string();
    add_assets(Path::new("assets"), &mut src);
    src.push_str("];\n");
    fs::write(dest.join("assets.rs"), src).unwrap();
    winresource::WindowsResource::new()
        .set_icon("assets/TAKE.ico")
        .set("ProductName", "TAKE")
        .set("FileDescription", "TAKE")
        .set("OriginalFilename", "TAKE.exe")
        .compile()
        .expect("Windows resources");
}
