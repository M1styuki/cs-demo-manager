"""Generate reproducible, deduplicated dependency notices from the locked registry."""
import json
import re
import subprocess
from collections import defaultdict
from pathlib import Path

target = "x86_64-pc-windows-msvc"
args = ["cargo", "metadata", "--locked", "--format-version=1", "--filter-platform", target]
metadata = json.loads(subprocess.check_output(args))
ids = {node["id"] for node in metadata["resolve"]["nodes"]}
deps = sorted((pkg for pkg in metadata["packages"] if pkg["id"] in ids and pkg["source"]),
              key=lambda pkg: (pkg["name"], pkg["version"]))

def text(path):
    return path.read_text(encoding="utf-8-sig", errors="replace").strip()

def files(pkg):
    root = Path(pkg["manifest_path"]).parent
    paths = set(root.glob("*"))
    for child in root.iterdir():
        if child.is_dir() and re.fullmatch(r"(?i)licen[cs]es?", child.name):
            paths.update(child.glob("*"))
    if pkg["license_file"]:
        paths.add(root / pkg["license_file"])
    for path in sorted(paths):
        if not path.is_file() or not path.resolve().is_relative_to(root.resolve()):
            continue
        if path.suffix.lower() in {".rs", ".png", ".pdf", ".o"}:
            continue
        if re.search(r"(?i)licen[cs]e|copying|notice|copyright|unlicense", path.name) or (
            pkg["license_file"] and path == root / pkg["license_file"]
        ):
            value = text(path)
            if value and "\x00" not in value:
                yield value

sections = ["TAKE\n" + text(Path("LICENSE"))]
for path in sorted(Path("licenses").glob("*.txt")):
    sections.append(path.stem + "\n\n" + text(path))
groups = defaultdict(list)
for pkg in deps:
    title = f'{pkg["name"]} {pkg["version"]}   {pkg["license"] or "see below"}'
    url = pkg["repository"] or f'https://crates.io/crates/{pkg["name"]}/{pkg["version"]}'
    entry = title + "\n" + url
    terms = sorted(set(files(pkg)))
    if not terms:
        # Some registry packages specify only an SPDX expression. Common
        # license texts are included with the other packages in this file.
        entry += "\n" + ", ".join(pkg["authors"])
        print("SPDX only:", title)
    groups["\n\n".join(terms)].append(entry.strip())
sections.append("Rust dependencies for " + target + "\n"
                "License texts shared by multiple packages are included once.")
for body, packages in groups.items():
    sections.append("\n\n".join(packages) + "\n\n" + body)
out = Path("build/NOTICES.txt")
out.write_text(("\n\n" + "=" * 72 + "\n\n").join(sections) + "\n", encoding="utf-8", newline="\n")
print(f"{len(deps)} dependencies, {out.stat().st_size} bytes of notices")
