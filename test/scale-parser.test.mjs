import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const ctx = {};
vm.runInNewContext(fs.readFileSync(new URL("../assets/scale-parser.js", import.meta.url), "utf8"), ctx);
const {parseScale, whoAt} = ctx.scirScale;

// Escala fictícia no mesmo formato do PDF do SEI (texto + posição).
function fixture(){
  const items = [{p:1, s:"MÊS: DEZEMBRO/2026", x:42, y:218, w:80}];
  const colX = day => 299 + (day - 1) * 15.3;
  for(let d = 1; d <= 31; d++) items.push({p:1, s:String(d), x:colX(d), y:218, w:d < 10 ? 4 : 8});
  const row = (y, nameLines, reg, crm, shifts) => {
    nameLines.forEach((n, i) => items.push({p:1, s:n, x:55.4, y:y - 6 + i * 6, w:60}));
    items.push({p:1, s:reg, x:112.9, y, w:35}, {p:1, s:"40h", x:151.5, y, w:12}, {p:1, s:crm, x:171.3, y, w:25}, {p:1, s:"Clinico Geral", x:211, y, w:40}, {p:1, s:"NIR", x:271, y, w:12});
    Object.entries(shifts).forEach(([day, code]) => items.push({p:1, s:code, x:colX(Number(day)) - 2, y, w:9}));
  };
  row(284, ["ANA", "PAULA SOUZA"], "300000001", "1111/RO", {15:"M5", 16:"N3"});
  row(320, ["BRUNO", "LIMA COSTA"], "300000002", "2222/RO", {15:"T5"});
  row(356, ["CARLA", "DIAS ROCHA"], "300000003", "3333/RO", {15:"N3", 20:"FR"});
  items.push({p:3, s:"Ana Souza", x:600, y:100, w:40}, {p:3, s:"99999-0001", x:660, y:100, w:40});
  return items;
}

test("escala: lê profissionais, plantões por dia, CRM e contato", () => {
  const r = parseScale(fixture());
  assert.equal(r.month, 12);
  assert.equal(r.year, 2026);
  assert.equal(r.people.length, 3);
  const ana = r.people[0];
  assert.equal(ana.name, "ANA PAULA SOUZA");
  assert.equal(ana.shortName, "Ana Souza");
  assert.equal(ana.phone, "99999-0001");
  assert.equal(ana.crm, "1111/RO");
  assert.equal(ana.shifts.map(s => `${s.day}:${s.code}:${s.start}-${s.end}`).join(" "), "15:M5:07:00-13:00 16:N3:19:00-07:00");
  assert.equal(r.people[2].shifts.find(s => s.code === "FR").absence, "Férias");
});

test("escala: quem passou e quem recebe o plantão da tarde (13h–19h)", () => {
  const r = parseScale(fixture());
  const start = new Date(2026, 11, 15, 13, 0).getTime();
  const end = new Date(2026, 11, 15, 19, 0).getTime();
  assert.equal(whoAt(r, end)[0].person.shortName, "Carla Rocha");
  assert.equal(whoAt(r, start, {ending:true})[0].person.shortName, "Ana Souza");
});

test("Consultar escalas tem o envio do PDF e as listas de passagem/recepção usam a escala", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /id="nirScaleFile" accept="application\/pdf,\.pdf"/);
  assert.match(html, /<input id="sbarReceivedBy" type="text" list="nirScalePeople"/);
  assert.match(html, /import\("\/assets\/vendor\/pdfjs\/pdf\.min\.mjs"\)/);
  assert.ok(fs.existsSync(new URL("../assets/vendor/pdfjs/pdf.worker.min.mjs", import.meta.url)));
});

test("escala: lê a legenda do PDF, as horas do mês e o quadro de situação", () => {
  const items = fixture();
  items.push({p:1, s:"SITUAÇÃO", x:576, y:560, w:30}, {p:1, s:"300000001", x:184, y:600, w:31}, {p:1, s:"1111/RO", x:272, y:600, w:25}, {p:1, s:"Férias de 20 a 29/12/2026 (10 dias).", x:384, y:600, w:120});
  items.push({p:2, s:"M5", x:49, y:100, w:9}, {p:2, s:"07h30m as 13h30m", x:65, y:100, w:55});
  items.push({p:1, s:"78", x:783, y:284, w:8});
  const r = parseScale(items);
  const ana = r.people[0];
  assert.equal(ana.shifts[0].start, "07:30");
  assert.equal(ana.totalHours, 78);
  assert.equal(ana.notes.join(" "), "Férias de 20 a 29/12/2026 (10 dias).");
});

test("escala: tabela que continua na página seguinte sem repetir os dias", () => {
  const items = fixture();
  const colX = day => 299 + (day - 1) * 15.3;
  items.push({p:2, s:"DIEGO", x:55.4, y:44, w:40}, {p:2, s:"NUNES ALVES", x:55.4, y:53, w:40}, {p:2, s:"300000009", x:112.9, y:58, w:35}, {p:2, s:"9999/RO", x:171.3, y:58, w:25},
    {p:2, s:"D3", x:colX(15) - 2, y:58, w:9}, {p:2, s:"N3", x:colX(20) - 2, y:58, w:9}, {p:2, s:"ALVES", x:55.4, y:62, w:40});
  const r = parseScale(items);
  const diego = r.people.find(p => p.matricula === "300000009");
  assert.ok(diego, "profissional da página 2 lido");
  assert.equal(diego.name, "DIEGO NUNES ALVES ALVES");
  assert.equal(diego.shifts.map(s => `${s.day}:${s.code}`).join(" "), "15:D3 20:N3");
});

test("escala do NIR cadastra meus plantões que faltam em Meus plantões", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /function importMyShiftsFromScale\(\)/);
  assert.match(html, /item\.date === date && \(item\.sector \|\| "NIR"\) === "NIR"/);
  assert.match(html, /<option>Dia \(12h\)<\/option>/);
});
