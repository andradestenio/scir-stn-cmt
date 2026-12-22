import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../conector-hospub/content-whatsapp.js", import.meta.url), "utf8");

test("WhatsApp Web: lê quem enviou, data e hora da mensagem", () => {
  const listeners = [];
  const ctx = {window:{}, document:{documentElement:{}, querySelector:() => null}, setInterval:() => 0, setTimeout:() => 0, clearTimeout:() => {},
    MutationObserver:class{ observe(){} },
    chrome:{storage:{local:{get:(k, cb) => cb({})}, onChanged:{addListener:fn => listeners.push(fn)}}, runtime:{sendMessage:() => {}, onMessage:{addListener:() => {}}}}};
  vm.runInNewContext(source, ctx);
  const {parsePrePlain} = ctx.window.__scirWhatsapp;
  assert.equal(JSON.stringify(parsePrePlain("[14:05, 15/12/2026] Dra. Ana (CRUE): ")), JSON.stringify({time:"14:05", date:"2026-12-15", sender:"Dra. Ana (CRUE)"}));
  assert.equal(parsePrePlain("[9:07, 3/1/27] +55 69 99999-0000: ").date, "2027-01-03");
  assert.equal(parsePrePlain("sem formato"), null);
});

test("WhatsApp Web: sozinho o conector só lê; abrir e enviar só a pedido do SCIR", () => {
  const scanBody = source.slice(source.indexOf("function chatList()"), source.indexOf("function loadConfig()"));
  assert.doesNotMatch(scanBody, /\.click\(|dispatchEvent|execCommand|\.focus\(/, "a leitura automática não interage com a página");
  assert.match(source, /message\.target !== "scir-whatsapp"/);
  assert.match(source, /message\.type === "WA_SEND" \? sendToGroup/);
  const manifest = JSON.parse(fs.readFileSync(new URL("../conector-hospub/manifest.json", import.meta.url), "utf8"));
  assert.ok(manifest.content_scripts.some(c => c.matches.includes("https://web.whatsapp.com/*") && c.js.includes("content-whatsapp.js")));
  const background = fs.readFileSync(new URL("../conector-hospub/background.js", import.meta.url), "utf8");
  assert.match(background, /sender\.url\.startsWith\("https:\/\/web\.whatsapp\.com\/"\)/);
  assert.match(background, /\["WA_OPEN","WA_SEND"\]\.includes\(message\.type\)/);
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /if\(!confirm\(`Enviar no grupo/, "o SCIR confirma antes de enviar");
});

test("SCIR tem a caixa de demandas dos grupos com status por plantão", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /<section id="demandasGrupos"/);
  assert.match(html, /"Regulação JP\/CEMETRON"/);
  assert.match(html, /state\.groupDemands = \{shiftId:state\.shift\.id, items:\{\}\}/);
});

test("demandas dos grupos alertam como o e-mail: som, aviso, contador e atenção imediata", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /async function playGroupNotificationSound\(\)/);
  assert.match(html, /function alertGroupNews\(previousGroups\)/);
  assert.match(html, /const badgeCount = counts\.pendente \+ unreadTotal;/);
  assert.match(html, /kind:"group",/);
});

test("WhatsApp Web: contato por número bate com e sem +55, espaços e hífen", () => {
  const src = fs.readFileSync(new URL("../conector-hospub/content-whatsapp.js", import.meta.url), "utf8");
  const phoneKey = eval(`(${src.match(/const phoneKey = (text => \{[^\n]+\});/)[1]})`);
  assert.equal(phoneKey("+55 69 99224-7249"), phoneKey("69992247249"));
  assert.equal(phoneKey("(69) 9 9224-7249"), "92247249");
  assert.equal(phoneKey("NIR CEMETRON"), "");
});

test("Demandas WhatsApp: mensagens abrem dentro da conversa (lista suspensa) e a lista geral só com filtro", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /const groupExpanded = new Set\(\);/);
  assert.match(html, /<div class="wa-thread-inline">/);
  assert.match(html, /list\.hidden = !groupFilter\.status;/);
});
