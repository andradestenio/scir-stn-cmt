import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const root = new URL("../",import.meta.url);

test("novo módulo Hospub calcula ocupação e funciona somente com plantão ativo",() => {
  const html = fs.readFileSync(new URL("index.html",root),"utf8");
  assert.match(html,/data-view="ocupacaoHospub"/);
  assert.match(html,/Ocupação Hospitalar — Visual Hospub/);
  assert.match(html,/Leitos operacionais/);
  assert.match(html,/Pacientes internados/);
  assert.match(html,/Leitos disponíveis/);
  assert.match(html,/Taxa de ocupação/);
  assert.match(html,/HOSPUB_POLL_INTERVAL_MS = 5 \* 60 \* 1000/);
  assert.match(html,/if\(!state\.shift \|\| isShiftClosed\(\)\)/);
  assert.match(html,/hospubSectors:hospubHistorySnapshot/);
  assert.match(html,/Nenhum nome, prontuário, CID, diagnóstico/);
});

test("conector limita o acesso aos endereços do Hospub, do webmail e do SCIR",() => {
  const manifest = JSON.parse(fs.readFileSync(new URL("conector-hospub/manifest.json",root),"utf8"));
  assert.equal(manifest.manifest_version,3);
  assert.deepEqual(manifest.host_permissions,[
    "https://cemetron-hospub.sesau.ro.gov.br/*",
    "https://webmail.sesau.ro.gov.br/*",
    "https://scir-stn-cmt.vercel.app/*",
    "https://web.whatsapp.com/*"
  ]);
  // "cookies" só vale para os endereços acima: usado para o token do webmail ao enviar respostas (1.4).
  assert.deepEqual(manifest.permissions,["tabs","scripting","alarms","storage","cookies"]);
});

test("conector ativa a leitura na aba e no quadro interno corretos",() => {
  const manifest = JSON.parse(fs.readFileSync(new URL("conector-hospub/manifest.json",root),"utf8"));
  const background = fs.readFileSync(new URL("conector-hospub/background.js",root),"utf8");
  const hospub = fs.readFileSync(new URL("conector-hospub/content-hospub.js",root),"utf8");
  assert.equal(manifest.version,"1.8.4");
  assert.match(background,/allFrames:true/);
  assert.match(background,/files:\["content-hospub\.js"\]/);
  assert.match(background,/\{frameId:target\.frameId\}/);
  assert.match(background,/inspections\.find\(item => item\.hasClinicSelect\)/);
  assert.match(hospub,/__SCIR_HOSPUB_CONNECTOR_ACTIVE__/);
});

test("conector reconhece setor vazio sem nome no título e não interrompe os próximos",() => {
  const content = fs.readFileSync(new URL("conector-hospub/content-hospub.js",root),"utf8");
  const html = fs.readFileSync(new URL("index.html",root),"utf8");
  assert.match(content,/NENHUM PACIENTE ENCONTRADO/);
  assert.match(content,/unnamedEmpty:true/);
  assert.match(content,/skippedSectors\.push/);
  assert.match(content,/continuando…/);
  assert.match(content,/seguindo para o próximo setor…/);
  assert.match(content,/findPatientTable/);
  assert.match(content,/payload:\{sectors:results,capturedAt,skippedSectors\}/);
  assert.match(html,/rawOccupied === "" \|\| rawOccupied === null \|\| rawOccupied === undefined/);
  assert.match(html,/Atualização parcial/);
});

test("indicadores Hospub mantêm ícones centralizados e proporcionais",() => {
  const html = fs.readFileSync(new URL("index.html",root),"utf8");
  assert.match(html,/\.hospub-summary-card>\.hospub-summary-icon\{display:grid;place-items:center;/);
  assert.match(html,/\.hospub-summary-card>\.hospub-summary-icon svg\{display:block;width:24px;height:24px;/);
  assert.match(html,/\.hospub-summary-card>div>span\{display:block;/);
  assert.doesNotMatch(html,/\.hospub-summary-card span\{display:block;/);
});

test("tabela Hospub exibe totais consolidados no rodapé",() => {
  const html = fs.readFileSync(new URL("index.html",root),"utf8");
  assert.match(html,/<tfoot id="hospubSectorTableFoot"><\/tfoot>/);
  assert.match(html,/const operationalTotal = operationalMetrics\.reduce/);
  assert.match(html,/const occupiedTotal = occupiedMetrics\.reduce/);
  assert.match(html,/const availableTotal = configuredMetrics\.reduce/);
  assert.match(html,/configuredOccupiedTotal \/ comparableOperationalTotal/);
  assert.match(html,/<td>TOTAL<\/td>/);
});

test("censo diário totaliza os leitos disponíveis ao final de cada coluna",() => {
  const html = fs.readFileSync(new URL("index.html",root),"utf8");
  assert.match(html,/id="bedCensusInfectologiaTotal"/);
  assert.match(html,/id="bedCensusClinicaTotal"/);
  assert.match(html,/function bedCensusSectionTotal\(census, sectionKey\)/);
  assert.match(html,/filter\(value => value !== "" && value !== null && value !== undefined\)/);
  assert.match(html,/const infectologiaTotal = bedCensusSectionTotal\(census,"infectologia"\)/);
  assert.match(html,/const clinicaTotal = bedCensusSectionTotal\(census,"clinica"\)/);
  assert.match(html,/renderBedCensusTotal\("bedCensusInfectologiaTotal", infectologiaTotal\)/);
  assert.match(html,/renderBedCensusTotal\("bedCensusClinicaTotal", clinicaTotal\)/);
  assert.match(html,/renderBedCensusTotal\("bedCensusGrandTotal", grandTotal\)/);
  assert.match(html,/\.bed-census-entry-table tfoot td\{height:37px;border-top:3px solid #60758f/);
});

test("censo diário inclui Masculina 2 - PPL em todos os fluxos",() => {
  const html = fs.readFileSync(new URL("index.html",root),"utf8");
  assert.match(html,/<input id="bedInfMasc2Ppl" type="number" min="0" step="1" inputmode="numeric">/);
  assert.match(html,/bedInfMasc2Ppl:\["infectologia","masc2Ppl"\]/);
  assert.match(html,/\["masc2Ppl","Masculina 2 - PPL",uiIcon\("bed-single"\),"male-bed"\]/);
  assert.match(html,/add\("Infectologia - Masculina 2 - PPL", inf\.masc2Ppl, infBeds\.masc2Ppl\)/);
  assert.match(html,/\["INFECTO\/PPL","Masculina 2 - PPL",inf\.masc2Ppl,infBeds\.masc2Ppl\]/);
  assert.match(html,/tag\.includes\("PPL"\) \? "ppl"/);
  assert.match(html,/\.sbar-sector-tag\.infecto,\.sbar-sector-tag\.ppl\{background:#dcfce7;color:#166534;border:1px solid #86efac\}/);
  assert.match(html,/\.sbar-sector-tag\.cm\{background:#dbeafe;color:#1e40af;border:1px solid #93c5fd\}/);
  assert.match(html,/const SCIR_VERSION = "1\.27\.0"/);
});

test("SBAR usa tags claras e o rótulo HD/Problemas",() => {
  const html = fs.readFileSync(new URL("index.html",root),"utf8");
  assert.match(html,/\.sbar-sector-tag\.infecto,\.sbar-sector-tag\.ppl\{background:#dcfce7;color:#166534;border:1px solid #86efac\}/);
  assert.match(html,/\.sbar-sector-tag\.cm\{background:#dbeafe;color:#1e40af;border:1px solid #93c5fd\}/);
  assert.match(html,/\["HD\/Problemas", record\.hd \|\| ""\]/);
  assert.match(html,/`HD\/Problemas: \$\{r\.hd\}`/);
  assert.doesNotMatch(html,/HD \/ PROBLEMAS/);
});

test("cabeçalho Hospub é simétrico e setores exibem as tags assistenciais",() => {
  const html = fs.readFileSync(new URL("index.html",root),"utf8");
  assert.match(html,/\.hospub-module-actions\{display:grid;width:min\(760px,100%\);grid-template-columns:repeat\(3,minmax\(190px,1fr\)\);align-items:stretch;/);
  assert.match(html,/\.hospub-module-actions>\.bed-census-meta\{display:flex;min-height:56px;/);
  assert.match(html,/\.hospub-module-actions>\.btn\{min-height:56px;/);
  assert.match(html,/\.hospub-connection-status\{display:inline-flex;align-items:center;justify-content:center;min-height:56px;/);
  assert.match(html,/key:"clinica-feminina",label:"Clínica Feminina",careArea:"INFECTO\/CM"/);
  assert.match(html,/key:"masculina-1",label:"Masculina 1",careArea:"CM"/);
  assert.match(html,/key:"uti-geral",label:"UTI Clínica\/Geral",careArea:"CM"/);
  assert.match(html,/key:"uti-infecto",label:"UTI Infecto",careArea:"INFECTO"/);
  assert.match(html,/class="hospub-sector-name"/);
  assert.match(html,/class="hospub-care-tag \$\{careClass\}"/);
});

test("linhas críticas do Hospub recebem cores por prioridade assistencial",() => {
  const html = fs.readFileSync(new URL("index.html",root),"utf8");
  assert.match(html,/tr\.hospub-row-pa td\{background:#fffbeb\}/);
  assert.match(html,/tr\.hospub-row-red td\{background:#fef2f2\}/);
  assert.match(html,/tr\.hospub-row-uti td\{background:#fff7ed\}/);
  assert.match(html,/if\(key\.includes\("sala-vermelha"\)\) return "hospub-row-red"/);
  assert.match(html,/if\(key\.startsWith\("uti-"\)\) return "hospub-row-uti"/);
  assert.match(html,/if\(key\.startsWith\("pa-"\)\) return "hospub-row-pa"/);
});

test("ocupação máxima exibe alerta e tags assistenciais são configuráveis",() => {
  const html = fs.readFileSync(new URL("index.html",root),"utf8");
  assert.match(html,/metrics\.occupancyRate !== null && metrics\.occupancyRate >= 100/);
  assert.match(html,/aria-label="Ocupação máxima atingida"/);
  assert.match(html,/>\$\{uiIcon\("warning"\)\}<\/span>/);
  assert.match(html,/HOSPUB_CARE_AREA_OPTIONS = \["","INFECTO","CM","INFECTO\/CM","INFECTO\/PPL","PPL"\]/);
  assert.match(html,/key:"masculina-2",label:"Masculina 2",careArea:"INFECTO\/PPL"/);
  assert.match(html,/data-hospub-care-key/);
  assert.match(html,/careAreas:\{\.\.\.hospubCareAreaDraft\}/);
  assert.match(html,/Configurar leitos e tags/);
});

test("Sala Vermelha com pacientes exibe alerta vermelho na coluna de internados",() => {
  const html = fs.readFileSync(new URL("index.html",root),"utf8");
  assert.match(html,/includes\("sala-vermelha"\) && metrics\.occupied !== null && metrics\.occupied > 0/);
  assert.match(html,/class="hospub-rate-alert" role="img" aria-label="Paciente internado em Sala Vermelha"/);
  assert.match(html,/aria-label="Paciente internado em Sala Vermelha"/);
  assert.match(html,/redRoomOccupied \? "full" : "available"/);
  assert.match(html,/\$\{occupiedAlert\}\$\{occupiedText\}/);
});

test("conector inclui setores PA e transmite apenas totais consolidados",() => {
  const content = fs.readFileSync(new URL("conector-hospub/content-hospub.js",root),"utf8");
  assert.match(content,/labels\.some\(label => label\.startsWith\("PA\/"\)\)/);
  assert.match(content,/label\.includes\("TESTE HOSPUB"\)/);
  assert.match(content,/\^X\+\$/);
  assert.match(content,/payload:\{sectors:results,capturedAt,skippedSectors\}/);
  assert.match(content,/occupied:Math\.max/);
  assert.doesNotMatch(content,/payload:\{[^}]*patient/i);
  assert.doesNotMatch(content,/payload:\{[^}]*prontuario/i);
  assert.doesNotMatch(content,/payload:\{[^}]*cid/i);
});

test("conector detecta listas repetidas sem transmitir dados identificáveis",() => {
  const content = fs.readFileSync(new URL("conector-hospub/content-hospub.js",root),"utf8");
  assert.match(content,/crypto\.subtle\.digest\("SHA-256"/);
  assert.match(content,/previousSignatures\.has\(signature\)/);
  assert.match(content,/slice\(0,3\)/);
  assert.match(content,/results\.push\(\{/);
  assert.doesNotMatch(content,/results\.push\(\{[\s\S]{0,220}(name|prontuario|cid|diagnosis):/i);
});

test("Hospub só é consultado quando o usuário clica em Atualizar", () => {
  const html = fs.readFileSync(new URL("index.html",root),"utf8");
  const start = html.slice(html.indexOf("function startHospubCensusPolling(){"), html.indexOf("function startHospubCensusPolling(){") + 400);
  assert.doesNotMatch(start, /setInterval|requestHospubCensusUpdate\(\)/);
  assert.match(html,/\$\("hospubRefreshNow"\)\?\.addEventListener\("click", \(\) => requestHospubCensusUpdate\(\{manual:true\}\)\)/);
});
