import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

// O pacote para download no Tutorial tem que ser sempre o conector mais atual.
test("pacote do conector do Chrome está atualizado (rode python3 scripts/zip-conector.py)", () => {
  const root = new URL("../", import.meta.url).pathname;
  const src = path.join(root, "conector-hospub");
  const walk = dir => fs.readdirSync(dir, {withFileTypes:true}).flatMap(e => e.name.startsWith(".") ? [] : e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
  const files = walk(src).map(f => path.relative(src, f).split(path.sep).join("/")).sort();
  const h = crypto.createHash("sha256");
  files.forEach(rel => { h.update(rel); h.update("\0"); h.update(fs.readFileSync(path.join(src, rel))); h.update("\0"); });
  const stamp = JSON.parse(fs.readFileSync(path.join(root, "assets/downloads/conector-chrome.json"), "utf8"));
  const manifest = JSON.parse(fs.readFileSync(path.join(src, "manifest.json"), "utf8"));
  assert.equal(stamp.version, manifest.version);
  assert.equal(stamp.hash, h.digest("hex"));
  assert.ok(fs.existsSync(path.join(root, "assets/downloads/meu-nir-conector-chrome.zip")));
});
