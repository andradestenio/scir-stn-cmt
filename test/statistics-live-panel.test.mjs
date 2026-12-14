import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const html = fs.readFileSync(new URL("../index.html", import.meta.url),"utf8");

test("estatística confere a nuvem sem substituir o estado da tela", () => {
  assert.match(html,/function statisticsSourceState\(\)/);
  assert.match(html,/return statisticsSources\(\)\.flatMap\(source => statisticsShiftItemsFrom\(source\)\)/);
  assert.match(html,/async function refreshStatisticsFromCloud\(\)/);
  const refresh = html.slice(html.indexOf("async function refreshStatisticsFromCloud"), html.indexOf("function statisticsViewVisible"));
  assert.doesNotMatch(refresh,/\bstate\s*=/, "nunca troca o estado da tela");
  assert.doesNotMatch(refresh,/renderAll\(/, "não redesenha formulários");
  assert.match(html,/if\(statisticsViewVisible\(\) && !document\.hidden\) refreshStatisticsFromCloud\(\);/);
});

test("plantão aberto prevalece sobre cópia arquivada com o mesmo id", () => {
  assert.match(html,/O plantão aberto sempre vale mais que uma cópia arquivada com o mesmo id/);
});

test("painel ao vivo e indicadores novos", () => {
  for(const id of ["statisticsLivePanel","statisticsLiveGrid","statisticsEmailResponseTime","statisticsPeakHour"]) assert.match(html,new RegExp(`id="${id}"`));
  assert.match(html,/function renderStatisticsLivePanel\(\)/);
  assert.match(html,/Média dos plantões encerrados \(30 dias\)/);
});

test("tela de estatística objetiva, em tempo real e com relatório para a gestão", () => {
  assert.match(html,/id="statisticsHeadline"/);
  assert.match(html,/function statisticsHeadlineParts\(data\)/);
  assert.match(html,/<details class="statistics-more-filters"/);
  assert.match(html,/<details class="panel statistics-section" id="statisticsDetailSection">/);
  assert.match(html,/\}, 20 \* 1000\);/);
  assert.match(html,/document\.addEventListener\("visibilitychange"/);
  assert.match(html,/id="openManagementReport"/);
  assert.match(html,/function buildManagementReportHtml\(\)/);
  const report = html.slice(html.indexOf("function buildManagementReportHtml"), html.indexOf("async function openManagementReport"));
  assert.doesNotMatch(report,/record\.patient\b/, "o relatório gerencial não usa nome de paciente");
});

test("relatório para a gestão traz gráficos legíveis impressos e sem depender só da cor", () => {
  for(const fn of ["managementBars","managementColumns","managementDecisionBar"]) assert.match(html,new RegExp(`function ${fn}\\(`));
  for(const title of ["Demanda por dia","Registros por tipo","Origem da solicitação","Perfil dos pacientes","Principais unidades de origem","Principais destinos","Por plantonista","Solicitações por hora do dia"]) assert.match(html,new RegExp(`"${title}"`));
  assert.match(html,/repeating-linear-gradient\(135deg,#d9534f/, "negativas com hachura");
  assert.match(html,/class="hbar-value"/, "valor escrito ao lado de cada barra");
});
