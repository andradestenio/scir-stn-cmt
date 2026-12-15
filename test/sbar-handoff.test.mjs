import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("SBAR traz quadro de atenção imediata com alerta a partir de 2 horas", () => {
  assert.match(html,/const SBAR_ALERT_MINUTES = 120;/);
  assert.match(html,/\$\{sbarAttentionMarkup\(attention\)\}\s*<div class="sbar-sections">/);
  assert.match(html,/e-mail\$\{unanswered > 1 \? "s" : ""\} sem ciência nem resposta registrada/);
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
  assert.match(html,/<strong>Passagem do plantão para:<\/strong>/);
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
  assert.match(html,/\$\{sbarReceivedFromMarkup\(reportState\)\}\s*<\/div>\s*\$\{sbarAttentionMarkup\(attention\)\}/);
  assert.match(html,/id="sbarReceivedFrom"/);
  assert.match(html,/id="sbarInheritedPendings"/);
  assert.match(html,/Não havia pendências/);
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
