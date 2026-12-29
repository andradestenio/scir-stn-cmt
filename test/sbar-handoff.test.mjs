import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("SBAR traz quadro de atenção imediata com alerta a partir de 1 hora", () => {
  assert.match(html,/const SBAR_ALERT_MINUTES = 60;/);
  assert.match(html,/\$\{sbarAttentionMarkup\(attention, reportState\)\}\s*<div class="sbar-sections">/);
  assert.match(html,/title:`\$\{overdue\} e-mail\$\{overdue > 1 \? "s" : ""\} sem ciência nem resposta`/);
});

test("R lista recomendações automáticas e mantém o relatório livre do plantão", () => {
  assert.match(html,/<h4>Recomendações para o próximo plantão<\/h4>\s*\$\{sbarRecommendationsMarkup\(openItems\)\}/);
  assert.match(html,/richHtmlForOutput\(reportState\.sbar\.richHtml\?\.recommendation/);
  assert.match(html,/"R — RECOMENDAÇÕES PARA O PRÓXIMO PLANTÃO"/);
});

test("S mostra a situação calculada do censo e dos registros", () => {
  assert.match(html,/\$\{sbarSituationChipsMarkup\(reportState, openItems\)\}/);
  assert.match(html,/function sbarCensusTotals\(reportState\)/);
});

test("passagem: recebido por, resumo para WhatsApp e estilos no PDF", () => {
  assert.match(html,/id="sbarReceivedBy"/);
  assert.match(html,/id="sbarReceivedTime"/);
  assert.match(html,/id="copySbarShort"/);
  assert.match(html,/\$\{sbarHandoffMarkup\(reportState\)\}/);
  assert.match(html,/<span class="sbar-meta-label">Passagem do plantão para<\/span>/);
  assert.match(html,/sbarIcon\("thumbs-up","lg"\)\}<span>Cientes<\/span>/);
  const printCss = html.slice(html.indexOf("<title>Relatório SBAR - NIR CEMETRON</title>"));
  for(const cls of ["sbar-attention-box","sbar-recommend-list","sbar-handoff","sbar-situation-chips"]) assert.match(printCss.slice(0,20000),new RegExp(`\\.${cls}\\{`));
});

test("resumo do plantão passa para a página de detalhes", () => {
  const detail = html.indexOf('<section class="sbar-full-report-page-break">');
  const summary = html.indexOf('<div class="sbar-summary-title">Resumo do plantão</div>');
  assert.ok(detail > 0 && summary > detail);
});

test("topo do SBAR mostra de quem o plantão foi recebido e se havia pendências", () => {
  assert.match(html,/\$\{sbarReceivedFromMarkup\(reportState\)\}\s*<\/div>\s*\$\{sbarAttentionMarkup\(attention, reportState\)\}/);
  assert.match(html,/id="sbarReceivedFrom"/);
  assert.match(html,/id="sbarInheritedPendings"/);
  assert.match(html,/sbar-handoff-badge ok">Sem pendências</);
  assert.match(html,/\/api\/state\?\$\{query\}/);
});

test("assinatura VIDaaS: aba, pergunta no login e script carregado", () => {
  assert.match(html,/<button data-view="assinatura">/);
  assert.match(html,/<section id="assinatura" class="view hidden">/);
  assert.match(html,/<dialog id="vidaasLoginDialog"/);
  assert.match(html,/window\.scirVidaas\?\.afterLogin\(/);
  assert.match(html,/<script src="\/assets\/vidaas\.js" defer><\/script>/);
  const js = fs.readFileSync(new URL("../assets/vidaas.js", import.meta.url), "utf8");
  assert.match(js,/document\.querySelectorAll\("button\.btn-pdf, #exportCalendarPdf"\)/, "botão ao lado de todo Gerar PDF");
  assert.match(js,/post\("signHtml"/);
});

test("cabeçalho: cartão do plantão com status e conta na barra lateral", () => {
  assert.match(html,/id="shiftChip"/);
  assert.match(html,/id="topbarViewName"/);
  assert.match(html,/class="shift-chip-person"/);
  assert.match(html,/id="accountAvatar"/);
  assert.match(html,/<link rel="stylesheet" href="\/assets\/scir-header\.css">/);
});

test("mensagem de início de plantão para o grupo, com regime regular ou troca", () => {
  assert.match(html,/id="copyShiftGroupMessage"/);
  assert.match(html,/name="shiftCoverage" value="regular" checked/);
  assert.match(html,/name="shiftCoverage" value="troca"/);
  assert.match(html,/id="shiftSwapWith"/);
  assert.match(html,/id="shiftContact"/);
  assert.match(html,/"📋 \*PLANTÃO NIR CEMETRON\*"/);
  assert.match(html,/📅 Data: \$\{date \? formatDate\(date\) : "—"\} – Turno\(s\): \$\{shiftTurnLabel\(type\)\}/);
  assert.match(html,/🔄 Troca de plantão com: \$\{swapWith\}/);
  const src = html.slice(html.indexOf("  function formatPhoneBr(value){"), html.indexOf("  function readShiftHandoffFields(){"));
  const turnSrc = html.slice(html.indexOf("  function shiftTurnLabel(type){"), html.indexOf("  function doctorDisplayName(professional){"));
  const fn = new Function(`${src} ${turnSrc}; return {formatPhoneBr, shiftTurnLabel};`)();
  assert.equal(fn.formatPhoneBr("69999663831"), "(69) 9 9966-3831");
  assert.equal(fn.shiftTurnLabel("Tarde — 13h00 às 19h00"), "tarde (13h00 – 19h00)");
  assert.equal(fn.shiftTurnLabel("Tarde/Noite — 13h00 às 07h00"), "tarde/noite (13h00 – 07h00)");
  assert.match(html,/setInterval\(\(\) => \{ if\(state\?\.shift && !isShiftClosed\(\)\) renderShiftChip\(\); \}, 60 \* 1000\);/, "o relógio do cartão não redesenha o formulário");
});

test("Meus plantões preenche o formulário quando não há plantão em andamento", () => {
  assert.match(html,/applyCalendarPrefill\(!state\.shift \|\| closed\)/);
  assert.match(html,/\.filter\(entry => \(entry\.sector \|\| "NIR"\) === "NIR"\)/, "só plantões do NIR");
  assert.match(html,/id="calendarPrefillNote"/);
  assert.match(html,/dataset\.userEdited === "1"/, "não desfaz alteração manual");
});

test("plantão é iniciado/editado num quadro discreto a partir do cartão do topo", () => {
  assert.doesNotMatch(html,/<h3>Iniciar ou atualizar plantão<\/h3>/, "o painel grande saiu do dashboard");
  assert.match(html,/id="openShiftPopover"/);
  assert.match(html,/<div class="shift-popover hidden" id="shiftPopover"/);
  const pop = html.slice(html.indexOf('id="shiftPopover"'), html.indexOf('id="shiftPopover"') + 9000);
  for(const id of ["shiftDate","shiftType","professional","saveShift","closeShift","shiftContact","shiftSwapWith","calendarPrefillNote"]) assert.match(pop, new RegExp(`id="${id}"`));
  assert.match(html,/<button class="shift-chip-action" id="copyShiftGroupMessage"/);
});

test("Configurações: dados do plantonista do login preenchem plantão e mensagem", () => {
  assert.match(html,/<button data-view="configuracoes">/);
  assert.match(html,/<section id="configuracoes" class="view hidden">/);
  for(const id of ["profileName","profileTitle","profileCrm","profileCrmUf","profileContact","saveProfile"]) assert.match(html,new RegExp(`id="${id}"`));
  assert.match(html,/state\.profile = \{/);
  assert.match(html,/\$\{profile\.name\} \| CRM\/\$\{profile\.crmUf \|\| "RO"\} \$\{profile\.crm\}/);
  assert.match(html,/shift\?\.contact \|\| userProfile\(\)\.contact/);
});

test("passagem do plantão registra data e hora de quando o SBAR é salvo", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /\$\("generateSbar"\)\.addEventListener\("click", \(\) => \{\s*stampSbarHandoff\(\);/);
  assert.match(html, /stampSbarHandoff\(\);\s*fillDefaultSbarReport\(\);\s*state\.sbar = readCurrentSbarFields\(\);\s*await loadEmailNotifications/);
  assert.match(html, /Passado em \$\{date \? `\$\{date\} ` : ""\}às \$\{time\}/);
});

test("pendências recebidas: situação (pendente/monitorar/solucionada) no dashboard e no SBAR", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /const INHERITED_STATUS = \{pendente:"Pendente", monitorar:"Monitorar", solucionada:"Solucionada"\};/);
  assert.match(html, /id="dashboardHandoff"/);
  assert.match(html, /function renderDashboardHandoff\(\)/);
  assert.match(html, /inheritedStatus: state\.sbar\?\.inheritedStatus \|\| \{\},/);
  assert.match(html, /sbarInheritedRow\(line, inheritedStatusOf\(reportState\.sbar, line\), inheritedNoteOf\(reportState\.sbar, line\)\)/);
});

test("plantão recebido e pendências recebidas são editados no dashboard; no SBAR só leitura", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /<div class="sbar-inherited-fields" hidden>/);
  assert.match(html, /data-goto-dashboard-handoff/);
  assert.match(html, /data-handoff-save/);
});

test("pendências recebidas: campo 'Como foi resolvido' no dashboard aparece no SBAR", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /data-handoff-note="\$\{escapeHtml\(key\)\}"/);
  assert.match(html, /inheritedNotes: state\.sbar\?\.inheritedNotes \|\| \{\}/);
  assert.match(html, /class="sbar-handoff-note">\$\{escapeHtml\(note\)\}/);
});

test("pendência recebida resolvida em Novo registro vira 'Solucionada' com o desfecho copiado", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /function syncInheritedFromRecords\(\)/);
  assert.match(html, /if\(record\.module === "green"\) return sbarFullText\(\[`Autorizado/);
  assert.match(html, /inheritedManual = \{\.\.\.\(state\.sbar\.inheritedManual/);
  assert.match(html, /\(pela escala\)/);
});

test("PDF do SBAR usa a cor do status na conduta e o resumo das pendências", () => {
  const print = html.slice(html.lastIndexOf("  .sbar-handoff-main small.sbar-handoff-note{color:#166534}"));
  assert.match(print,/^  \.sbar-handoff-main small\.sbar-handoff-note\{color:#166534\}[\s\S]{0,300}\n  \.sbar-handoff-row\.is-monitorar small\.sbar-handoff-note\{color:#92400e\}/);
  assert.equal((html.match(/\.sbar-handoff-badge\.watch\{/g) || []).length, 2);
});

test("Censo no SBAR separado por setor (Infectologia, Clínica Médica, Pronto Atendimento) com ocupação máxima", () => {
  assert.match(html,/const CENSUS_SECTIONS = \[/);
  assert.match(html,/\{key:"prontoAtendimento", name:"Pronto Atendimento", tag:"pa"/);
  assert.match(html,/<div class="sbar-census-full"><span aria-hidden="true"><\/span>Ocupação máxima<\/div>/);
  assert.match(html,/\$\{escapeHtml\(name\)\}: ocupação máxima<\/span>`\)\);/);
  assert.match(html,/\["utiColetivo","UTI - Coletivo"\]/);
  assert.match(html,/bedPaMasc:\["prontoAtendimento","masc"\]/);
  assert.match(html,/id="bedCensusPaResult"/);
  assert.match(html,/\$\{observations \? `<div class="sbar-census-obs-line">/);
});

test("Avaliação traz indicadores automáticos e riscos para o próximo plantão", () => {
  assert.match(html,/function sbarAssessmentIndicators\(reportState, openItems\)/);
  for(const label of ["Demanda do plantão","Tempo de espera","UTI por perfil","Dependências externas"]) assert.ok(html.includes(`label:"${label}"`), label);
  assert.match(html,/id="nextShiftRisks"/);
  assert.match(html,/nextShiftRisks: \(\$\("nextShiftRisks"\)\?\.value \|\| ""\)\.trim\(\),/);
  assert.match(html,/<div class="sbar-risks"><strong>Riscos para o próximo plantão:<\/strong>/);
  assert.doesNotMatch(html,/id="bedPaIgnore"/);
});

test("B em branco recebe frases padrão; A sem frase padrão; sem cartão do Hospub", () => {
  assert.match(html,/const SBAR_DEFAULT_BACKGROUND = "Plantão iniciado e encerrado sem intercorrências relevantes\.";/);
  assert.match(html,/const SBAR_DEFAULT_ABSENCE = "Informação desconhecida\.";/);
  assert.doesNotMatch(html,/Sem avaliação adicional registrada/);
  assert.doesNotMatch(html,/label:"Ocupação Hospub"/);
});

test("Resumo do SBAR para WhatsApp: sem 'Recebido de' e com finalizados por categoria", () => {
  const start = html.indexOf("function sbarShortSummaryText(");
  const body = html.slice(start, html.indexOf("function buildSbarReport(", start));
  assert.doesNotMatch(body, /Recebido de:/);
  assert.match(body, /\*Finalizados \(\$\{doneTotal\}\):\*/);
  for(const t of ["Autorizações","Negativas","Transferências externas","Avaliações e exames"]) assert.ok(body.includes(`["${t}"`), t);
});

test("PDFs de paciente saem com documento - paciente - data e hora (também assinados)", () => {
  assert.match(html,/function patientDocumentTitle\(documentName, record\)/);
  for(const name of ["Informe para Avaliação","Informe para Exame","Informe de Transferência Externa","Parecer do Regulador - Autorização","Parecer do Regulador - Negativa"]) assert.ok(html.includes(`patientDocumentTitle("${name}", record)`), name);
  const vidaas = fs.readFileSync(new URL("../assets/vidaas.js", import.meta.url), "utf8");
  assert.match(vidaas,/`\$\{base\} - assinado\.pdf` : `\$\{base\} \$\{stamp\} - assinado\.pdf`/);
});

test("Avaliações/exames: situação autorizado/pendente/negado; pendente entra em monitoramento", () => {
  assert.match(html,/name="blueOutcome" value="autorizado"/);
  assert.match(html,/name="blueOutcome" value="pendente"/);
  assert.match(html,/name="blueOutcome" value="negado"/);
  assert.match(html,/blueOutcome: \$\("module"\)\.value === "blue" \? selectedBlueOutcome\(\) : ""/);
  assert.match(html,/record\.module === "yellow" \|\| isBluePending\(record\) \|\|/);
});

test("Passagem: plantão de quem recebe pela escala e opção sem plantonista (coordenação)", () => {
  assert.match(html,/function receivedByScaleInfo\(name\)/);
  assert.match(html,/id="sbarNoSuccessor"/);
  assert.match(html,/const SBAR_COORDINATION = "Coordenação do NIR";/);
  assert.match(html,/Sem plantonista na escala\. Plantão encerrado e passado à Coordenação do NIR, que está ciente da ausência de plantonista\./);
});

test("Pendências recebidas solucionadas saem riscadas no SBAR (tela e impressão)", () => {
  const css = html.match(/\.sbar-handoff-row\.is-solucionada \.sbar-handoff-main>strong\{[^}]*line-through/g) || [];
  assert.equal(css.length, 2);
});
