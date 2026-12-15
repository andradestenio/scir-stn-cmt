import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const ctx = {};
vm.runInNewContext(fs.readFileSync(new URL("../assets/record-parser.js", import.meta.url), "utf8"), ctx);
const parse = ctx.scirParseRecordMessage;

test("mensagem com rótulos: paciente, idade, unidade, HD, perfil e CRUE", () => {
  const r = parse(`*SOLICITAÇÃO DE VAGA - CRUE*
Paciente: João da Silva, 54 anos
Unidade: UPA Zona Leste
HD: Pneumonia comunitária grave / Sepse
Perfil: UTI
SpO2 88% em O2 5L/min`);
  assert.equal(r.patient, "JOÃO DA SILVA");
  assert.equal(r.age, "54");
  assert.equal(r.origin, "UPA ZONA LESTE");
  assert.equal(r.hd, "Pneumonia comunitária grave / Sepse");
  assert.equal([...r.profile].join(","), "uti");
  assert.equal(r.source, "crue");
  assert.ok(r.notes.some(n => /SpO2 88%/.test(n)));
});

test("mensagem copiada do WhatsApp (com [data, hora] Remetente:) e sem rótulos", () => {
  const r = parse(`[15/12, 14:32] Regulação CEREL: Boa tarde
[15/12, 14:32] Regulação CEREL: MARIA APARECIDA SOUZA
[15/12, 14:33] Regulação CEREL: 67a, HJPII
[15/12, 14:33] Regulação CEREL: Hipótese diagnóstica: TB pulmonar bacilífera
[15/12, 14:34] Regulação CEREL: Necessita leito de isolamento infecto`);
  assert.equal(r.patient, "MARIA APARECIDA SOUZA");
  assert.equal(r.time, "14:32");
  assert.equal(r.age, "67");
  assert.equal(r.origin, "HEPSJPII");
  assert.equal(r.hd, "TB pulmonar bacilífera");
  assert.equal(r.source, "cerel");
  assert.deepEqual([...r.profile], ["isolamento","infectologia"]);
});

test("procedência Hospital de Base vira HBAP; destino rotulado vai para o destino", () => {
  const r = parse(`Pcte: Raimundo Nonato\nIdade: 40\nProcedência: Hospital de Base\nDx: HIV/AIDS + neurotoxo\nDestino: CEMETRON > UTI Infectologia`);
  assert.equal(r.origin, "HBAP");
  assert.equal(r.destination, "CEMETRON > UTI Infectologia");
  assert.equal(r.age, "40");
});

test("Novo registro tem o 'Colar mensagem do WhatsApp'", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /<details class="census-paste record-paste" id="recordPaste">/);
  assert.match(html, /<script src="\/assets\/record-parser\.js" defer><\/script>/);
  assert.match(html, /function applyRecordPaste\(\)/);
});

test("botão Colar e ler; resumo de e-mails também no dashboard", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /id="recordPasteClipboard"/);
  assert.match(html, /navigator\.clipboard\.readText\(\)/);
  assert.match(html, /id="dashboardEmailSummary"/);
});
