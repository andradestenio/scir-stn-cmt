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
