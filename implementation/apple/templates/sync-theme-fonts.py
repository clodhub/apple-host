"""Verify and install only declared theme fonts and licences into an application bundle."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import tempfile


def directory(path, create=False):
    path = Path(os.path.abspath(path))
    for entry in (*reversed(path.parents), path):
        if create and not os.path.lexists(entry):
            entry.mkdir()
        if entry.is_symlink() or not entry.is_dir():
            raise ValueError("Font directories must be ordinary directories")
    return path


def relative(value):
    return isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_./-]*", value) and all(
        part not in ("", ".", "..") and not part.endswith(".")
        and not re.fullmatch(r"(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?", part, re.I)
        for part in value.split("/"))


def sources(root, records):
    if not isinstance(records, list) or not records:
        raise ValueError("Expected declared font files")
    result, spellings, leaves = [], {}, set()
    for item in records:
        if not isinstance(item, dict) or set(item) != {"source", "destination", "digest", "licence"}:
            raise ValueError("Invalid font record")
        source, destination, expected, licence = (item[key] for key in ("source", "destination", "digest", "licence"))
        if not relative(source) or not relative(destination) or not destination.startswith("fonts/") \
                or not isinstance(expected, str) or not re.fullmatch(r"[0-9a-f]{64}", expected) or type(licence) is not bool:
            raise ValueError("Invalid font paths or digest")
        if licence:
            valid = re.search(r"(\.(txt|md)|(^|/)(licen[cs]e|copying|ofl|notice))$", destination, re.I)
        else:
            valid = re.search(r"\.(ttf|otf)$", destination, re.I)
        if not valid:
            raise ValueError("Invalid font or licence format")
        parts = destination.split("/")
        for count in range(1, len(parts) + 1):
            prefix = "/".join(parts[:count])
            key = prefix.lower()
            if key in spellings and (spellings[key] != prefix or key in leaves or count == len(parts)):
                raise ValueError("Font destinations overlap or use aliases")
            spellings[key] = prefix
            if count == len(parts):
                leaves.add(key)
        path = root / source
        directory(path.parent)
        if path.is_symlink() or not path.is_file():
            raise ValueError("Font sources must be ordinary files")
        data = path.read_bytes()
        if not data or licence and not data.decode("utf-8").strip():
            raise ValueError("Font files and licences must not be empty")
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError("Font source digest differs")
        result.append((destination, data))
    return result


def install(root, output, records):
    files = sources(directory(root), records)
    output = directory(output, create=True)
    target = output / "clod-theme-assets"
    if target.is_symlink() or target.exists() and not target.is_dir():
        raise ValueError("Font output must be an ordinary directory")
    stage = Path(tempfile.mkdtemp(prefix=".clod-theme-assets-", dir=output))
    backup = stage / "previous"
    moved = False
    try:
        for name, data in files:
            path = stage / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        if target.exists():
            target.rename(backup)
            moved = True
        try:
            stage.rename(target)
        except BaseException:
            if moved:
                backup.rename(target)
            raise
        if moved:
            shutil.rmtree(target / "previous")
    finally:
        if stage.exists():
            shutil.rmtree(stage)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    records = json.loads(Path(__file__).with_name("theme-fonts.json").read_text())
    install(args.root, args.output, records)
