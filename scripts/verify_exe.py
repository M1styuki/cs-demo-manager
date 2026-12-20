"""Check the installed file contract without launching a game or a GPU."""
import hashlib
import re
import struct
import sys
from pathlib import Path

exe = Path(sys.argv[1])
data = exe.read_bytes()
def u16(pos):
    return struct.unpack_from("<H", data, pos)[0]

def u32(pos):
    return struct.unpack_from("<I", data, pos)[0]

pe = u32(60)
header = pe + 24
if data[:2] != b"MZ" or data[pe:pe+4] != b"PE\0\0" or u16(pe + 4) != 0x8664:
    sys.exit("Expected a Windows x64 executable")
if u16(header) != 0x20b or u16(header + 68) != 2:
    sys.exit("Expected the GUI subsystem")
if exe.name != "TAKE.exe" or len(data) > 100 * 1024 * 1024:
    sys.exit("Unexpected filename or package over 100 MiB")

def file_offset(rva):
    for index in range(u16(pe + 6)):
        pos = header + u16(pe + 20) + 40 * index
        relative = rva - u32(pos + 12)
        if 0 <= relative < u32(pos + 16):
            return u32(pos + 20) + relative
    raise ValueError("Import table outside the image")

def imports(slot, size, field):
    address = u32(header + 112 + slot * 8)
    if not address:
        return
    pos = file_offset(address)
    while u32(pos + field):
        start = file_offset(u32(pos + field))
        yield data[start:data.index(0, start)].decode("ascii").lower()
        pos += size

names = set(imports(1, 20, 12)) | set(imports(13, 32, 4))
print("DLL imports:", " ".join(sorted(names)))
for name in names:
    if re.match(r"(vcruntime|msvcp\d|msvcr\d|concrt\d|vcomp\d|libpq|sqlite3|node|ffmpeg|electron)", name):
        sys.exit(f"Unexpected runtime dependency: {name}")
print("File size:", len(data))
print("SHA-256:", hashlib.sha256(data).hexdigest())
