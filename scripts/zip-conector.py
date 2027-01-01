#!/usr/bin/env python3
"""Gera o pacote do conector do Chrome para download no Tutorial.
Rode sempre que mudar algo em conector-hospub/:  python3 scripts/zip-conector.py
O teste test/conector-download.test.mjs impede publicar com o pacote desatualizado."""
import hashlib, json, os, zipfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "conector-hospub")
OUT = os.path.join(ROOT, "assets", "downloads")
files = sorted(os.path.relpath(os.path.join(d, f), SRC).replace(os.sep, "/") for d, _, fs in os.walk(SRC) for f in fs if not f.startswith("."))
h = hashlib.sha256()
for rel in files:
    h.update(rel.encode()); h.update(b"\0")
    with open(os.path.join(SRC, rel), "rb") as fh: h.update(fh.read())
    h.update(b"\0")
version = json.load(open(os.path.join(SRC, "manifest.json"), encoding="utf-8"))["version"]
os.makedirs(OUT, exist_ok=True)
zpath = os.path.join(OUT, "meu-nir-conector-chrome.zip")
with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as z:
    for rel in files:
        info = zipfile.ZipInfo(f"conector-hospub/{rel}", date_time=(2026, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        with open(os.path.join(SRC, rel), "rb") as fh: z.writestr(info, fh.read())
json.dump({"version": version, "hash": h.hexdigest(), "file": "/assets/downloads/meu-nir-conector-chrome.zip", "size": os.path.getsize(zpath)}, open(os.path.join(OUT, "conector-chrome.json"), "w"), indent=2)
print("Conector", version, "→", zpath)
