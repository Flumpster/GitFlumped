#!/usr/bin/env python3
"""
Builds the git userland that ships inside the APK.

  termux_usr.py stage   <staging-dir>            download Termux aarch64 packages and unpack them
  termux_usr.py package <staging-dir> <assets>   zip the staged tree + write the manifest

Termux packages are compiled for the prefix /data/data/com.termux/files/usr. This app's id is
"app.flumpd", which is exactly as long as "com.termux", so every occurrence of the old path is
rewritten to /data/data/app.flumpd/files/usr in place, byte for byte, in binaries and scripts alike.
"""
import hashlib
import io
import lzma
import os
import re
import stat
import sys
import tarfile
import time
import urllib.request
import zipfile

MIRRORS = [
    "https://packages.termux.dev/apt/termux-main",
    "https://packages-cf.termux.dev/apt/termux-main",
]
ARCH = "aarch64"
WANT = ["git", "openssh", "dash", "ca-certificates", "less", "git-lfs",
        "bash", "coreutils", "ncurses", "grep", "sed", "findutils", "nano"]
# packages that only make sense inside Termux itself
SKIP = {
    "termux-tools", "termux-am", "termux-am-socket", "termux-keyring", "termux-licenses",
    "termux-exec", "termux-core", "apt", "dpkg", "bash-completion", "command-not-found",
}
OLD = b"/data/data/com.termux"
NEW = b"/data/data/app.flumpd"
assert len(OLD) == len(NEW)


def fetch(path, tries=4):
    last = None
    for mirror in MIRRORS:
        for attempt in range(tries):
            try:
                with urllib.request.urlopen(f"{mirror}/{path}", timeout=120) as r:
                    return r.read()
            except Exception as e:  # noqa: BLE001
                last = e
                time.sleep(2 * (attempt + 1))
    raise SystemExit(f"could not download {path}: {last}")


def parse_index(text):
    pkgs = {}
    for block in text.split("\n\n"):
        fields = {}
        key = None
        for line in block.splitlines():
            if line[:1] in (" ", "\t") and key:
                fields[key] += "\n" + line.strip()
            elif ":" in line:
                key, _, value = line.partition(":")
                fields[key] = value.strip()
        if "Package" in fields:
            pkgs[fields["Package"]] = fields
    return pkgs


def deps_of(fields):
    out = []
    for part in fields.get("Depends", "").split(","):
        part = part.strip()
        if not part:
            continue
        first = part.split("|")[0].strip()  # first alternative
        name = re.split(r"[ (]", first, maxsplit=1)[0]
        if name:
            out.append(name)
    return out


def ar_members(data):
    assert data[:8] == b"!<arch>\n", "not a .deb"
    pos = 8
    while pos < len(data):
        header = data[pos:pos + 60]
        name = header[:16].decode().strip().rstrip("/")
        size = int(header[48:58].decode().strip())
        pos += 60
        yield name, data[pos:pos + size]
        pos += size + (size & 1)


def rewrite(data):
    return data.replace(OLD, NEW) if OLD in data else data


def stage(out):
    index = parse_index(fetch(f"dists/stable/main/binary-{ARCH}/Packages").decode())
    todo, seen = list(WANT), set()
    while todo:
        name = todo.pop()
        if name in seen or name in SKIP:
            continue
        seen.add(name)
        if name not in index:
            print(f"  (no such package: {name}, skipping)")
            continue
        todo.extend(deps_of(index[name]))
    print("packages:", ", ".join(sorted(seen)))

    os.makedirs(out, exist_ok=True)
    root = "./data/data/com.termux/files/usr/"
    links = {}
    for name in sorted(seen):
        if name not in index:
            continue
        info = index[name]
        deb = fetch(info["Filename"])
        if info.get("SHA256") and hashlib.sha256(deb).hexdigest() != info["SHA256"]:
            raise SystemExit(f"checksum mismatch for {name}")
        for member, blob in ar_members(deb):
            if not member.startswith("data.tar"):
                continue
            if member.endswith(".xz"):
                blob = lzma.decompress(blob)
            with tarfile.open(fileobj=io.BytesIO(blob)) as tar:
                for ti in tar:
                    if not ti.name.startswith(root) or ti.name == root:
                        continue
                    rel = ti.name[len(root):].rstrip("/")
                    dest = os.path.join(out, rel)
                    if ti.isdir():
                        os.makedirs(dest, exist_ok=True)
                    elif ti.issym():
                        target = rewrite(ti.linkname.encode()).decode()
                        os.makedirs(os.path.dirname(dest), exist_ok=True)
                        if os.path.lexists(dest):
                            os.remove(dest)
                        os.symlink(target, dest)
                    elif ti.isreg():
                        os.makedirs(os.path.dirname(dest), exist_ok=True)
                        data = rewrite(tar.extractfile(ti).read())
                        if os.path.lexists(dest):
                            os.remove(dest)
                        with open(dest, "wb") as f:
                            f.write(data)
                        os.chmod(dest, ti.mode & 0o7777 or 0o644)
                    elif ti.islnk():
                        links[dest] = os.path.join(out, ti.linkname[len(root):])
    for dest, src in links.items():  # hard links become copies
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        if os.path.lexists(dest):
            os.remove(dest)
        with open(src, "rb") as a, open(dest, "wb") as b:
            b.write(a.read())
        os.chmod(dest, os.stat(src).st_mode & 0o7777)

    # /bin/sh scripts expect "sh"
    sh = os.path.join(out, "bin", "sh")
    if not os.path.lexists(sh):
        os.symlink("dash", sh)
    # git must trust repositories on shared storage, which belong to another uid
    etc = os.path.join(out, "etc")
    os.makedirs(etc, exist_ok=True)
    with open(os.path.join(etc, "gitconfig"), "a") as f:
        f.write("\n[safe]\n\tdirectory = *\n")
    os.makedirs(os.path.join(out, "tmp"), exist_ok=True)

    leftovers = 0
    for dirpath, _, files in os.walk(out):
        for fn in files:
            p = os.path.join(dirpath, fn)
            if os.path.islink(p):
                continue
            with open(p, "rb") as f:
                if b"com.termux" in f.read():
                    leftovers += 1
                    print("  still mentions com.termux:", os.path.relpath(p, out))
    print(f"staged into {out} ({leftovers} files still mention com.termux)")


def package(staging, assets):
    os.makedirs(assets, exist_ok=True)
    manifest = []
    zpath = os.path.join(assets, "usr.zip")
    with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for dirpath, dirnames, files in os.walk(staging):
            dirnames.sort()
            rel_dir = os.path.relpath(dirpath, staging)
            for d in list(dirnames):
                p = os.path.join(dirpath, d)
                rel = os.path.normpath(os.path.join(rel_dir, d))
                if os.path.islink(p):
                    manifest.append(f"L\t{rel}\t{os.readlink(p)}")
                    dirnames.remove(d)
                else:
                    z.writestr(rel + "/", b"")
            for fn in sorted(files):
                p = os.path.join(dirpath, fn)
                rel = os.path.normpath(os.path.join(rel_dir, fn))
                if os.path.islink(p):
                    manifest.append(f"L\t{rel}\t{os.readlink(p)}")
                    continue
                z.write(p, rel)
                mode = os.stat(p).st_mode
                top = rel.split(os.sep)[0]
                if mode & stat.S_IXUSR or top in ("bin", "libexec") or rel.endswith(".so") or ".so." in rel:
                    manifest.append(f"X\t{rel}")
    with open(os.path.join(assets, "usr.manifest"), "w") as f:
        f.write("\n".join(manifest) + "\n")
    print(f"wrote {zpath} ({os.path.getsize(zpath) // 1024} KiB), {len(manifest)} manifest lines")


if __name__ == "__main__":
    if len(sys.argv) >= 3 and sys.argv[1] == "stage":
        stage(sys.argv[2])
    elif len(sys.argv) >= 4 and sys.argv[1] == "package":
        package(sys.argv[2], sys.argv[3])
    else:
        raise SystemExit(__doc__)
