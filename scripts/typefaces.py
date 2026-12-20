"""Freeze a few weights for DirectWrite legacy family matching."""
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
out = Path("build/typefaces")
out.mkdir(exist_ok=True, parents=True)
for weight in [440, 520, 600, 660, 770]:
    face = TTFont("assets/Inter.ttf", recalcTimestamp=False)
    instantiateVariableFont(face, {"wght":weight, "opsz":14}, inplace=True, optimize=True)
    family = f"Take Sans {weight}"
    names=face["name"]
    for record in names.names:
        if record.nameID in [1,4,16,21]:
            record.string=family.encode(record.getEncoding())
        if record.nameID in [6]:
            record.string=family.replace(" ", "").encode(record.getEncoding())
        if record.nameID in [2,17]:
            record.string="Regular".encode(record.getEncoding())
    face.save(out / f"{weight}.ttf")
