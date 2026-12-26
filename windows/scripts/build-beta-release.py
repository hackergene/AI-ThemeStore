"""Build the portable Windows beta with pinned Electron and Node runtimes."""

import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import stat
import tempfile
from urllib.request import urlopen
import zipfile


WINDOWS = Path(__file__).resolve().parents[1]
ROOT = WINDOWS.parent
OUTPUT = ROOT / "release" / "windows"
PREFIX = "AI-ThemeStore-Windows/"
APP = "resources/app/"
ELECTRON_VERSION = "45.8.2"
ELECTRON_SHA256 = {
    "x64": "995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3",
    "arm64": "5d12016a128e277d8f765daccd6102ceae349f526b6f77879fb7b75fe8a55e94",
}
WS_VERSION = "8.23.4"
NODE_VERSION = "v24.24.0"
NODE_SHA256 = {
    "x64": "97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc",
    "arm64": "e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f",
}
APP_FILES = (
    "package.json",
    "main.mjs",
    "device.mjs",
    "preload.cjs",
    "icon.png",
    "index.html",
    "ui.js",
    "styles.css",
)
WS_FILES = (
    "LICENSE",
    "package.json",
    "browser.js",
    "index.js",
    "wrapper.mjs",
    "lib/buffer-util.js",
    "lib/constants.js",
    "lib/event-target.js",
    "lib/extension.js",
    "lib/limiter.js",
    "lib/permessage-deflate.js",
    "lib/receiver.js",
    "lib/sender.js",
    "lib/stream.js",
    "lib/subprotocol.js",
    "lib/validation.js",
    "lib/websocket-server.js",
    "lib/websocket.js",
)
ENGINE_FILES = (
    "scripts/codex-shell.mjs",
    "scripts/injector.mjs",
    "scripts/online-themes.mjs",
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
    if "node_modules" in path.parts or path.suffix not in {".txt", ".ps1", ".mjs", ".cjs", ".js", ".css", ".html"}:
        return data
    text = data.decode("utf-8-sig").replace("\r\n", "\n").replace("\r", "\n")
    text = text.replace("\n", "\r\n")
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


def file_hash(stream):
    digest = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        digest.update(block)
    return digest.hexdigest()


def entry_info(name):
    entry = zipfile.ZipInfo(PREFIX + name)
    entry.create_system = 0
    entry.external_attr = 0x20
    entry.compress_type = zipfile.ZIP_DEFLATED
    return entry


def add_electron(archive, arch):
    cache = OUTPUT / "cache" / f"electron-v{ELECTRON_VERSION}-win32-{arch}.zip"
    # Windows treats VERSION and version as the same file.
    rename = {"electron.exe": "AI ThemeStore.exe", "LICENSE": "LICENSE.electron",
              "version": "electron-version.txt"}
    used = {name.casefold() for name in archive.namelist()}
    with cache.open("rb") as source:
        if file_hash(source) != ELECTRON_SHA256[arch]:
            raise ValueError(f"Electron SHA-256 mismatch: {cache.name}")
        with zipfile.ZipFile(source) as electron:
            if electron.read("version").decode("ascii").strip() != ELECTRON_VERSION:
                raise ValueError("Electron version mismatch")
            for required in (*rename, "LICENSES.chromium.html", "resources/default_app.asar"):
                electron.getinfo(required)
            for member in sorted(electron.infolist(), key=lambda item: item.filename):
                name = member.filename
                if member.is_dir() or name == "resources/default_app.asar":
                    continue
                if (stat.S_ISLNK(member.external_attr >> 16) or "\\" in name or ":" in name
                        or any(part in ("", ".", "..") for part in name.split("/"))
                        or name.lower().endswith(".cmd")):
                    raise ValueError(f"Unexpected Electron file: {name}")
                entry = entry_info(rename.get(name, name))
                key = entry.filename.casefold()
                if key in used:
                    raise ValueError(f"Windows filename collision: {name}")
                used.add(key)
                with electron.open(member) as src, archive.open(entry, "w") as dest:
                    shutil.copyfileobj(src, dest, length=1024 * 1024)


def read_app(version):
    app_root = WINDOWS / "app"
    files = {name: read_source(app_root / name) for name in APP_FILES}
    for name in WS_FILES:
        relative = "node_modules/ws/" + name
        files[relative] = read_source(app_root / relative)
    package = json.loads(files["package.json"])
    lock = json.loads(read_source(app_root / "package-lock.json"))
    ws = json.loads(files["node_modules/ws/package.json"])
    if (package["version"] != version or lock["version"] != version
            or lock["packages"][""]["version"] != version or package["main"] != "main.mjs"):
        raise ValueError("App metadata does not match windows/VERSION or main.mjs")
    if (ws["name"] != "ws" or ws["version"] != WS_VERSION
            or package["dependencies"] != {"ws": WS_VERSION}
            or lock["packages"]["node_modules/ws"]["version"] != WS_VERSION):
        raise ValueError(f"Expected ws {WS_VERSION} in app, lockfile and installed dependencies")
    return files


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

    files = {name: read_source(WINDOWS / name) for name in ("README.txt", "NOTICE.txt", "LICENSE")}
    files["VERSION"] = version_bytes
    app = read_app(version)
    app.update({name: read_source(WINDOWS / name) for name in ENGINE_FILES})
    app.update(read_node(arch))
    files.update({APP + name: data for name, data in app.items()})
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUTPUT) as directory:
        staged = Path(directory) / package.name
        with zipfile.ZipFile(staged, "x") as archive:
            for name, data in files.items():
                archive.writestr(entry_info(name), data)
            add_electron(archive, arch)
        with staged.open("rb") as stream:
            digest = file_hash(stream)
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
