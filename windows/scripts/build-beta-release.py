"""Build the portable Windows beta using only allowlisted files and a pinned Node runtime."""

import argparse
import hashlib
import io
import os
from pathlib import Path
import re
import tempfile
from urllib.request import urlopen
import zipfile


WINDOWS = Path(__file__).resolve().parents[1]
ROOT = WINDOWS.parent
OUTPUT = ROOT / "release" / "windows"
PREFIX = "AI-ThemeStore-Windows/"
NODE_VERSION = "v24.24.0"
NODE_SHA256 = {
    "x64": "97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc",
    "arm64": "e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f",
}
FILES = (
    "Start.cmd",
    "Restore.cmd",
    "Verify.cmd",
    "README.txt",
    "NOTICE.txt",
    "VERSION",
    "scripts/codex-shell.mjs",
    "scripts/injector.mjs",
    "scripts/common-windows.ps1",
    "scripts/config-utf8.ps1",
    "scripts/start-ai-themestore.ps1",
    "scripts/restore-ai-themestore.ps1",
    "scripts/verify-ai-themestore.ps1",
    "assets/ai-themestore.css",
    "assets/renderer-inject.js",
    "themes/pink-future-city/hero.png",
    "themes/minimal-glass/hero.png",
    "themes/cyber-neon/hero.png",
)


def read_source(path):
    if path.resolve(strict=True) != path or not path.is_file():
        raise ValueError(f"Expected a regular source file without symlinks: {path}")
    data = path.read_bytes()
    if not data:
        raise ValueError(f"Empty source file: {path}")
    if path.suffix not in {".cmd", ".txt", ".ps1", ".mjs", ".js", ".css"}:
        return data
    text = data.decode("utf-8-sig").replace("\r\n", "\n").replace("\r", "\n")
    text = text.replace("\n", "\r\n")
    if path.suffix == ".cmd":
        return text.encode("ascii")
    if path.suffix == ".ps1" and not text.isascii():
        return text.encode("utf-8-sig")
    return text.encode("utf-8")


def read_node(arch):
    stem = f"node-{NODE_VERSION}-win-{arch}"
    cache = OUTPUT / "cache" / f"{stem}.zip"
    cached = cache.exists()
    if cached:
        data = cache.read_bytes()
    else:
        url = f"https://nodejs.org/dist/{NODE_VERSION}/{cache.name}"
        with urlopen(url, timeout=90) as response:
            data = response.read(128 * 1024 * 1024)
    if hashlib.sha256(data).hexdigest() != NODE_SHA256[arch]:
        raise ValueError(f"Node.js SHA-256 mismatch: {cache.name}")
    if not cached:
        cache.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=cache.parent) as directory:
            staged = Path(directory) / cache.name
            staged.write_bytes(data)
            os.link(staged, cache)
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        return {
            f"runtime/{name}": archive.read(f"{stem}/{name}")
            for name in ("node.exe", "LICENSE")
        }


def build(arch):
    version_bytes = read_source(WINDOWS / "VERSION")
    version = version_bytes.decode("ascii").strip()
    if not re.fullmatch(r"\d+\.\d+\.\d+-beta\.\d+", version):
        raise ValueError("Expected a beta version in windows/VERSION")
    package = OUTPUT / f"AI-ThemeStore-{version}-windows-{arch}.zip"
    checksum = package.with_suffix(".zip.sha256")
    for path in (package, checksum):
        if path.exists() or path.is_symlink():
            raise FileExistsError(f"Refusing to overwrite {path}")

    files = {name: version_bytes if name == "VERSION" else read_source(WINDOWS / name)
             for name in FILES}
    files["LICENSE"] = read_source(WINDOWS / "LICENSE")
    files.update(read_node(arch))
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUTPUT) as directory:
        staged = Path(directory) / package.name
        with zipfile.ZipFile(staged, "x") as archive:
            for name, data in files.items():
                entry = zipfile.ZipInfo(PREFIX + name)
                entry.create_system = 0
                entry.external_attr = 0x20
                archive.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED)
        digest = hashlib.sha256(staged.read_bytes()).hexdigest()
        staged_sum = Path(directory) / checksum.name
        staged_sum.write_bytes(f"{digest}  {package.name}\n".encode("ascii"))
        # Hard links publish complete files and fail if another build won the race.
        os.link(staged, package)
        try:
            os.link(staged_sum, checksum)
        except OSError:
            if staged.samefile(package):
                package.unlink()
            raise
    print(package)
    print(f"{digest}  {package.name}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--arch", choices=NODE_SHA256, required=True)
    build(parser.parse_args().arch)
