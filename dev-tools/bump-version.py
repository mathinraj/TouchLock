#!/usr/bin/env python3
"""Bump the TouchLock version everywhere it is shown.

Run: python3 dev-tools/bump-version.py   (or pass the version: ... 1.9.5)

Release notes (README history, docs/changelog.html, docs/feedback-data.js,
whats-new.html) describe a specific release, so they are NOT touched here.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# (file, text with {v} for the version). Each must match exactly once.
TARGETS = [
    ("chrome/manifest.json", '"version": "{v}"'),
    ("firefox/manifest.json", '"version": "{v}"'),
    ("README.md", "badge/version-{v}-"),
    ("docs/index.html", '"softwareVersion": "{v}"'),
]
for base in ("chrome/src", "firefox/src"):
    TARGETS += [
        (f"{base}/pages/options.html", "TouchLock v{v} ·"),
        (f"{base}/pages/welcome.html", "v{v} · Free"),
        (f"{base}/pages/welcome.html", "v{v} · Made"),
    ]

VERSION_RE = re.compile(r"^\d+(\.\d+){0,3}$")  # what Chrome/Firefox accept


def current_version():
    m = re.search(r'"version":\s*"([^"]+)"', (ROOT / "chrome/manifest.json").read_text())
    if not m:
        sys.exit("Could not read the current version from chrome/manifest.json")
    return m.group(1)


def main():
    cur = current_version()
    print(f"Current version: {cur}")
    new = sys.argv[1] if len(sys.argv) > 1 else input("New version (blank to cancel): ").strip()
    if not new:
        sys.exit("Cancelled.")
    if not VERSION_RE.match(new):
        sys.exit(f"'{new}' is not a valid version (use numbers like 1.9.5).")
    if new == cur:
        sys.exit(f"Already at {cur}. Nothing to do.")

    # Check every place first so a failure never leaves a half-bumped tree.
    edits = {}
    for rel, tpl in TARGETS:
        path = ROOT / rel
        text = edits.get(rel) or path.read_text()
        old = tpl.format(v=cur)
        if text.count(old) != 1:
            sys.exit(f"{rel}: expected exactly one '{old}', found {text.count(old)}. Nothing changed.")
        edits[rel] = text.replace(old, tpl.format(v=new))

    if input(f"Update {len(edits)} files from {cur} to {new}? [y/N] ").strip().lower() != "y":
        sys.exit("Cancelled.")

    for rel, text in edits.items():
        (ROOT / rel).write_text(text)
        print(f"  updated {rel}")
    print(f"\nDone: {cur} -> {new}")
    print("Not changed (release notes, edit by hand): README version history, "
          "docs/changelog.html, docs/feedback-data.js, whats-new.html")


if __name__ == "__main__":
    main()
