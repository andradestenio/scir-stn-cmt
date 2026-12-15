import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const root = new URL("../",import.meta.url);
const html = fs.readFileSync(new URL("index.html",root),"utf8");

test("a versão atual mantém o cabeçalho institucional do SBAR",() => {
  assert.match(html,/const SCIR_VERSION = "1\.27\.0"/);
  assert.match(html,/class="sbar-report-logo"/);
  assert.doesNotMatch(html,/<img class="sbar-detail-logo"/, "o detalhado segue o SBAR, sem repetir o logotipo");
  assert.match(html,/RELATÓRIO DETALHADO DO PLANTÃO/);
});

test("o relatório detalhado vem em sequência ao SBAR, sem página forçada",() => {
  const rIndex = html.indexOf('<div class="sbar-section sbar-r-section">');
  const detailIndex = html.indexOf('<section class="sbar-full-report-page-break">',rIndex);
  const summaryIndex = html.indexOf('<div class="sbar-summary-box">',detailIndex);
  const emailIndex = html.indexOf('${sbarEmailBlockMarkup(reportState)}',detailIndex);
  assert.ok(rIndex >= 0 && detailIndex > rIndex);
  assert.ok(summaryIndex > detailIndex && emailIndex > summaryIndex);
  assert.doesNotMatch(html,/nas próximas páginas/);
  assert.doesNotMatch(html,/\.sbar-full-report-page-break\{break-before:page/);
});

test("o relatório detalhado segue continuamente e mantém cartões arredondados",() => {
  const detailIndex = html.indexOf('<section class="sbar-full-report-page-break">');
  const yellowIndex = html.indexOf('${sbarFullGroupMarkup("yellow", reportState)}',detailIndex);
  const transferIndex = html.indexOf('${sbarFullGroupMarkup("transfer", reportState)}',yellowIndex);
  const blueIndex = html.indexOf('${sbarFullGroupMarkup("blue", reportState)}',transferIndex);
  const greenIndex = html.indexOf('${sbarFullGroupMarkup("green", reportState)}',blueIndex);
  const redIndex = html.indexOf('${sbarFullGroupMarkup("red", reportState)}',greenIndex);
  const closingIndex = html.indexOf('${sbarClosingBlockMarkup()}',redIndex);

  assert.ok(detailIndex >= 0);
  assert.ok(yellowIndex < transferIndex && transferIndex < blueIndex && blueIndex < greenIndex && greenIndex < redIndex);
  assert.ok(closingIndex > redIndex);
  assert.doesNotMatch(html,/class="sbar-full-report-continuation"/);
  assert.match(html,/\.sbar-full-report-page-break\{break-before:auto;page-break-before:auto/);
  assert.match(html,/\.sbar-full-group\{margin-top:4px;border:1px solid #dbe3ec;border-radius:7px/);
});

test("o encerramento e o rodapé seguem o texto e a disposição aprovados",() => {
  assert.match(html,/Encerramento do plantão/);
  assert.match(html,/Pendências e encaminhamentos revisados\. Favor, confirmar as vagas sinalizadas no censo atualizado e acompanhar os registros de pendências\./);
  assert.match(html,/function sbarRegulatorFooterHtml\(issueDate="", issueTime="", info=regulatorInfoFor\(\)\)/);
  assert.match(html,/\$\{sbarRegulatorFooterHtml\(generatedDate, generatedTime, shift\.professional \? regulatorInfoFor\(reportState\) : REGULATOR_INFO\)\}/);
  assert.match(html,/\.regulator-footer-issued\{text-align:right/);
});
