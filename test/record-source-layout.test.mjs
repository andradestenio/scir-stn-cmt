import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const root = new URL("../",import.meta.url);
const html = fs.readFileSync(new URL("index.html",root),"utf8");

test("seletores usam seta alinhada e botões centralizam o conteúdo",() => {
  assert.match(html,/select\{[\s\S]*?appearance:none;[\s\S]*?background-position:right 13px center;/);
  assert.match(html,/\.btn\{[\s\S]*?display:inline-flex;[\s\S]*?align-items:center;[\s\S]*?justify-content:center;/);
});

test("novo registro permite selecionar uma única origem da solicitação",() => {
  assert.match(html,/<legend class="request-source-title">Origem da solicitação:<\/legend>/);
  for(const source of ["crue","cerel","interna","direta","na"]){
    assert.match(html,new RegExp(`type="radio" name="requestSource" value="${source}"`));
  }
  assert.match(html,/name="requestSource" value="na" checked/);
  assert.match(html,/requestSource: selectedRequestSource\(\)/);
  assert.match(html,/return normalizeRequestSource\(document\.querySelector\('input\[name="requestSource"\]:checked'\)\?\.value\);/);
});

test("origens da solicitação aparecem como tags coloridas e permanecem editáveis",() => {
  for(const source of ["crue","cerel","interna","direta","na"]){
    assert.match(html,new RegExp(`\\.request-source-tag\\.${source}`));
  }
  assert.match(html,/request-source-tag\.crue\{border-color:#f87171;background:#fef2f2;color:#991b1b/);
  assert.match(html,/request-source-tag\.cerel\{border-color:#fb923c;background:#fff7ed;color:#9a3412/);
  assert.match(html,/request-source-tag\.interna\{border-color:#4ade80;background:#f0fdf4;color:#166534/);
  assert.match(html,/request-source-tag\.direta\{border-color:#60a5fa;background:#eff6ff;color:#1d4ed8/);
  assert.match(html,/request-source-tag\.na\{border-color:#94a3b8;background:#f1f5f9;color:#475569/);
  assert.match(html,/requestSourceTagHtml\(record\.requestSource\)/);
  assert.match(html,/setSelectedRequestSource\(record\.requestSource \|\| ""\)/);
  assert.match(html,/statisticsRequestSource/);
  assert.match(html,/statisticsRequestSources/);
});

test("novo registro inclui perfil do paciente com tags coloridas e integração completa",() => {
  assert.match(html,/<legend class="patient-profile-title">Perfil do paciente: <small>pode marcar mais de um<\/small><\/legend>/);
  for(const profile of ["enfermaria","uti","pronto_atendimento","isolamento","infectologia","clinica_medica"]){
    assert.match(html,new RegExp(`type="checkbox" name="patientProfile" value="${profile}"`));
  }
  assert.match(html,/\.patient-profile-tag\.enfermaria\{border-color:#4ade80;background:#f0fdf4;color:#166534/);
  assert.match(html,/\.patient-profile-tag\.isolamento\{border-color:#c084fc;background:#faf5ff;color:#7e22ce/);
  assert.match(html,/\.patient-profile-tag\.uti\{border-color:#f87171;background:#fef2f2;color:#991b1b/);
  assert.match(html,/\.patient-profile-tag\.pronto-atendimento\{border-color:#fb923c;background:#fff7ed;color:#9a3412/);
  assert.match(html,/patientProfile: selectedPatientProfile\(\)/);
  assert.match(html,/setSelectedPatientProfile\(record\.patientProfile \|\| ""\)/);
  assert.match(html,/Selecione ao menos um perfil do paciente/);
  assert.match(html,/\.patient-profile-tag\.infectologia\{/);
  assert.match(html,/\.patient-profile-tag\.clinica-medica\{/);
  assert.match(html,/statisticsPatientProfile/);
  assert.match(html,/statisticsPatientProfiles/);
  assert.match(html,/patientProfileLabel\(record\.patientProfile\)/);
  assert.match(html,/PERFIL DO PACIENTE: \$\{patientProfileLabel\(r\.patientProfile\)\}/);
  assert.match(html,/const SCIR_VERSION = "1\.27\.0"/);
});

test("perfil do paciente aceita mais de um e continua lendo registros antigos", async () => {
  const src = html.slice(html.indexOf("  function patientProfileKeys(value){"), html.indexOf("  function selectedPatientProfile(){"));
  const metaSrc = html.slice(html.indexOf("  const PATIENT_PROFILE_META = Object.freeze({"), html.indexOf("  const PATIENT_PROFILE_ORDER"));
  const orderSrc = /const PATIENT_PROFILE_ORDER = \[[^\]]+\];/.exec(html)[0];
  const fn = new Function(`const escapeHtml = s => String(s); ${metaSrc} ${orderSrc} ${src}; return {patientProfileKeys, patientProfileLabel, patientProfileTagHtml};`)();
  assert.deepEqual(fn.patientProfileKeys(["isolamento","uti"]), ["uti","isolamento"]);
  assert.equal(fn.patientProfileLabel(["isolamento","uti"]), "UTI + Isolamento");
  assert.equal(fn.patientProfileLabel("pronto_atendimento"), "Pronto Atendimento", "registro antigo (texto) continua legível");
  assert.equal(fn.patientProfileLabel(""), "Não informado");
  assert.match(fn.patientProfileTagHtml(["clinica_medica","infectologia"]), /infectologia[\s\S]*clinica-medica/);
});
