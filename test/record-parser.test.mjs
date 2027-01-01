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
  assert.equal(r.origin, "UPA · Zona Leste");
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

test("WhatsApp Web ([hora, data]), emojis, rótulo sozinho na linha, numeração e vários rótulos na mesma linha", () => {
  let r = parse(`[14:32, 27/12/2026] CRUE Plantão: *SOLICITAÇÃO DE LEITO*\n*PACIENTE:* FRANCISCO DAS CHAGAS PEREIRA\n*IDADE:* 58 ANOS\n*UNIDADE SOLICITANTE:* UPA ZONA SUL\n*HD:* SEPSE`);
  assert.equal(r.patient, "FRANCISCO DAS CHAGAS PEREIRA"); assert.equal(r.time, "14:32"); assert.equal(r.age, "58"); assert.equal(r.origin, "UPA · Zona Sul");
  r = parse(`👤 Paciente: Maria José dos Santos - 34 anos\n🏥 Origem: Hospital de Base\n🩺 HD: Neurotoxoplasmose`);
  assert.equal(r.patient, "MARIA JOSÉ DOS SANTOS"); assert.equal(r.age, "34"); assert.equal(r.origin, "HBAP"); assert.equal(r.hd, "Neurotoxoplasmose");
  r = parse(`NOME:\nJOSEFA ALVES DE LIMA\nIDADE:\n71\nPROCEDÊNCIA:\nAMI`);
  assert.equal(r.patient, "JOSEFA ALVES DE LIMA"); assert.equal(r.age, "71"); assert.equal(r.origin, "AMI");
  r = parse(`1. Nome do paciente (completo): Raimundo Nonato Gomes\n4. Diagnóstico principal: Leptospirose\n5. Leito necessário: UTI`);
  assert.equal(r.patient, "RAIMUNDO NONATO GOMES"); assert.equal(r.hd, "Leptospirose"); assert.equal(r.destination, "UTI");
  r = parse(`Paciente: Ana Paula Souza | Idade: 28 | HD: Malária grave`);
  assert.equal(r.patient, "ANA PAULA SOUZA"); assert.equal(r.age, "28"); assert.equal(r.hd, "Malária grave");
  r = parse(`Solicito vaga de UTI para o paciente JOÃO PEDRO OLIVEIRA DA COSTA, 39 anos, internado no HBAP.`);
  assert.equal(r.patient, "JOÃO PEDRO OLIVEIRA DA COSTA"); assert.equal(r.age, "39");
});

test("Redesign: menu agrupado, cabeçalho com saudação, linha do plantão e anotações", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  for(const g of ["Plantão","Relatórios","Escalas","Ferramentas"]) assert.match(html, new RegExp(`<span class="nav-group" aria-hidden="true">${g}</span>`));
  assert.match(html, /class="brand-v2"><img src="favicon\.svg"/);
  assert.match(html, /id="globalSearch"/);
  assert.match(html, /data-goto-view="sbar"/);
  assert.match(html, /id="dashboardTimeline"/);
  assert.match(html, /id="dashboardSticky"/);
  assert.match(html, /function renderDashboardTimeline\(\)/);
  assert.match(html, /state\.stickyNotes/);
  assert.match(html, /href="\/assets\/scir-redesign\.css"/);
});

test("lê idade (ou calcula pela data de nascimento) e Cartão SUS, sem levar o cabeçalho 'Nome do paciente'", async () => {
  await import("../assets/record-parser.js");
  const p = globalThis.scirParseRecordMessage;
  let r = p("NOME DO PACIENTE: JOSE SILVA\nDN: 10/05/1970\nCNS: 700 5021 3456 7890");
  assert.equal(r.patient, "JOSE SILVA");
  assert.ok(Number(r.age) >= 55);
  assert.equal(r.cns, "700502134567890");
  r = p("NOME DO PACIENTE JOSÉ DA SILVA\nIDADE 45");
  assert.equal(r.patient, "JOSÉ DA SILVA");
  assert.equal(r.age, "45");
  r = p("Nome do paciente e idade: JOSE DA SILVA 45 anos");
  assert.equal(r.patient, "JOSE DA SILVA");
  r = p("Paciente: MARIA SOUZA\nUnidade: UPA SUL");
  assert.equal(r.cns, "");
});

test("cabeçalho 'IDENTIFICAÇÃO DO SOLICITANTE' e o nome do médico não viram paciente", async () => {
  await import("../assets/record-parser.js");
  const p = globalThis.scirParseRecordMessage;
  let r = p("PACIENTE:\nIDENTIFICAÇÃO DO SOLICITANTE\nNome: Dr Fulano Tal\nUnidade: PA Ana Adelaide\nIDENTIFICAÇÃO DO PACIENTE\nNome: MARIA TESTE SILVA\nIdade: 15 anos");
  assert.equal(r.patient, "MARIA TESTE SILVA");
  assert.equal(r.age, "15");
  r = p("IDENTIFICAÇÃO DO SOLICITANTE\nNome: Dr Fulano Tal\nUnidade: PA Ana Adelaide");
  assert.equal(r.patient, "");
  r = p("Paciente: IDENTIFICAÇÃO DO SOLICITANTE\nNome do paciente: JOAO TESTE");
  assert.equal(r.patient, "JOAO TESTE");
});

test("sexo: lido da mensagem ou sugerido pelo primeiro nome", async () => {
  await import("../assets/record-parser.js");
  const p = globalThis.scirParseRecordMessage, g = globalThis.scirGuessSexFromName;
  assert.equal(p("Paciente: JOSE TESTE\nSexo: Feminino").sex, "F");
  const r = p("Paciente: MARIA TESTE");
  assert.equal(r.sex, "F"); assert.equal(r.sexGuessed, true);
  assert.equal(g("JOÃO TESTE"), "M");
  assert.equal(g("ELIAS TESTE"), "");
  assert.equal(g("JEAN TESTE"), "");
});
