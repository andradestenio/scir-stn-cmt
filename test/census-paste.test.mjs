import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const ctx = {};
vm.runInNewContext(fs.readFileSync(new URL("../assets/census-parser.js", import.meta.url), "utf8"), ctx);
const parse = ctx.scirParseCensus;

test("lê a mensagem da enfermagem: setores, quantidade e leitos", () => {
  const r = parse(`*CENSO 15/12*
INFECTOLOGIA
Masc 2: 02 leitos (31/74, 37/85)
Masc 2 PPL: sem vagas
Masc 3: 01 - 40/90
Feminina: 0
UTI coletivo: 1 leito - 39/82
UTI isolamento: lotado
CLÍNICA MÉDICA
Feminina: 03
UTI geral: 107/34, 108/39
Previsão de alta na masc 3 à tarde`);
  const get = id => r.items.find(i => i.id === id);
  assert.equal(get("infectologia.masc2").count, 2);
  assert.deepEqual([...get("infectologia.masc2").beds], ["31/74","37/85"]);
  assert.equal(get("infectologia.masc2Ppl").count, 0);
  assert.equal(get("infectologia.masc3").count, 1);
  assert.deepEqual([...get("infectologia.masc3").beds], ["40/90"]);
  assert.equal(get("infectologia.fem").count, 0);
  assert.equal(get("clinica.fem").count, 3, "Feminina depois de CLÍNICA MÉDICA é da Clínica");
  assert.equal(get("clinica.utiGeral").count, 2, "conta pelos leitos listados quando não há número");
  assert.equal(get("infectologia.utiIsolamento").count, 0);
  assert.deepEqual([...r.notes], ["Previsão de alta na masc 3 à tarde"]);
});

test("formatos alternativos: algarismo romano, enf/leito por extenso, DIP", () => {
  const r = parse(`Boa tarde, segue leitos disponíveis:
MASCULINA II - enf 12 leito 3 e enf 14 leito 2
FEM DIP 1 vaga
UTI GERAL 2 vagas
TB nenhum`);
  const get = id => r.items.find(i => i.id === id);
  assert.equal(get("infectologia.masc2").count, 2);
  assert.deepEqual([...get("infectologia.masc2").beds], ["12/3","14/2"]);
  assert.equal(get("infectologia.fem").count, 1);
  assert.equal(get("clinica.utiGeral").count, 2);
  assert.equal(get("infectologia.tb").count, 0);
  assert.equal(r.unrecognized.length, 0);
});

test("dashboard do censo: gráfico por perfil e colar mensagem", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.doesNotMatch(html,/id="openBedCensusPaste"/);
  assert.match(html,/id="censusPasteText"/);
  assert.match(html,/class="census4-card infecto"/);
  assert.match(html,/const CENSUS_PROFILE_GROUPS = \[/);
  assert.match(html,/<script src="\/assets\/census-parser\.js" defer><\/script>/);
});

test("autorização usa leito do censo: baixa ao salvar, devolve ao excluir ou trocar", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html,/<input id="authorizationWardBed" list="authorizationBedList"/);
  assert.doesNotMatch(html,/<select id="authorizationCensusBed"/);
  assert.match(html,/censusBed: \$\("module"\)\.value === "green" \? resolveAuthorizationCensusBed\(/);
  assert.match(html,/applyAuthorizationCensusBed\(previousRecord, record\);/);
  assert.match(html,/if\(before\) moveCensusBed\(before, \+1, previousRecord\);\s*if\(after\) moveCensusBed\(after, -1, record\);/);
  assert.match(html,/removing\.censusBed\) moveCensusBed\(removing\.censusBed, \+1, removing\)/);
  assert.match(html,/o censo novo traz como disponível leito\(s\) que você já autorizou/);
});

test("caixa de entrada do plantão: status por e-mail, aviso no menu e sigla do setor na autorização", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const inbox = fs.readFileSync(new URL("../assets/email-inbox.js", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../assets/scir-header.css", import.meta.url), "utf8");
  assert.match(css,/\[data-email-notifications-toggle\]\{display:none!important\}/, "sino sai do topo");
  assert.match(html,/id="navInboxBadge"/);
  assert.match(html,/window\.scirInbox = \{/);
  assert.match(html,/const items = combinedShiftEmails\(notifications\);/, "produtividade do SBAR inclui a caixa de entrada");
  assert.match(html,/const allEmails = combinedShiftEmails\(\);/, "painel do dashboard usa os e-mails da caixa de entrada");
  assert.match(html,/if\(inboxItemKey\(eventKey\)\)\{\s*window\.scirInbox\.setStatus\(eventKey, action\);/, "status marcado no dashboard volta para a caixa de entrada");
  assert.match(inbox,/function shiftFilter\(list\)/);
  assert.match(inbox,/data-inbox-action="acknowledged"/);
  assert.match(inbox,/data-inbox-action="responded"/);
  assert.match(html,/"clinica\.masc1":"CMM1"/);
  assert.match(html,/function censusBedText\(bed\)\{ return bed \? `\$\{censusSectorShort\(bed\)\}/);
  assert.doesNotMatch(html,/"UTI Geral - Coletivo"/);
});

test("censo no formato da enfermagem (CM1/CM2/CM3/CMF com subitens, 'sem vagas', data no cabeçalho)", () => {
  const msg = `VAGAS DISPONÍVEIS 🏥 15/12/2026

✔️ CM1 Coletivo Clinico/ Geral :JPII:   sem vagas
✔️ CM1 isolamento infecto/clinico:  sem vagas
✔️ CM1 isolamento/COVID /Influenza/ Mpox: 111/31

✔️ CM2:  sem vagas

✔️ CM3:  20/52

✔️ CMF:
* LEITOS CLINICOS/JPII:     12/04
* ⁠LEITOS INFECTO:  sem vagas

✔️ ISOLAMENTO TB:  28/67, 30/71, 32/75, 37/85

✔️  UTI INFECTO COLETIVO:  43/88

✔️  UTI INFECTO ISOLAMENTO:  sem vagas

✔️ UTI CLINICA:  sem vagas`;
  const r = parse(msg);
  assert.equal(r.unrecognized.length, 0);
  assert.equal(r.warnings.length, 0);
  assert.equal(r.clinica.masc1, "0");
  assert.equal(r.clinica.masc1Isolamento, "1");
  assert.equal(r.availableBeds.clinica.masc1Isolamento, "111/31");
  assert.equal(r.infectologia.masc2, "0");
  assert.equal(r.infectologia.masc3, "1");
  assert.equal(r.availableBeds.infectologia.masc3, "20/52");
  assert.equal(r.clinica.fem, "1");
  assert.equal(r.availableBeds.clinica.fem, "12/04");
  assert.equal(r.infectologia.fem, "0");
  assert.equal(r.infectologia.tb, "4");
  assert.equal(r.infectologia.utiColetivo, "1");
  assert.equal(r.infectologia.utiIsolamento, "0");
  assert.equal(r.clinica.utiGeral, "0");
});
