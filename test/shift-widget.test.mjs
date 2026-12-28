import test from "node:test";
import assert from "node:assert/strict";
import {shiftWidgetSummary} from "../lib/shift-widget.js";
import {createStateHandler} from "../api/state.js";

const now = Date.parse("2026-12-28T00:20:00-04:00");
const secret = {patient:"FULANO SECRETO", hd:"HD SECRETO", origin:"ORIGEM SECRETA", destination:"DESTINO SECRETO", status:"NOTA SECRETA", id:"ID-SECRETO"};
const state = {
  shift:{id:"SHIFT-SECRETO", professional:"MEDICO SECRETO", type:"Noite — 19h00 às 07h00", status:"EM ANDAMENTO", startedAt:"2026-12-27T19:04:00-04:00"},
  records:[
    {...secret, module:"yellow", requestTime:"19:40", pendingStatus:["em_fila"]},
    {...secret, module:"green", requestTime:"00:05"},
    {...secret, module:"red", requestTime:"21:15", denialReasons:["sem_leito"]},
    {...secret, module:"transfer", requestTime:"22:10", externalTransferStatus:"solicitada"},
    {...secret, module:"transfer", requestTime:"20:10", externalTransferStatus:"autorizada"},
    {...secret, module:"blue", requestTime:"23:00", blueRecordType:"exame", blueOutcome:"pendente"}
  ]
};
// Sem sessão: a autorização sempre recusa.
const denied = (req, res) => { res.statusCode = 401; res.end("{}"); return null; };
const handlerFor = read => createStateHandler({authorize:denied, read, users:() => []});
const call = async (handler, method="GET", url="/api/state?widget=1") => {
  const res = {headers:{}, setHeader(k, v){ this.headers[k] = v; }, end(body){ this.body = body; }};
  await handler({method, url}, res);
  return res;
};

test("conta as pendências, ordena a linha do plantão e calcula o fim previsto", () => {
  const r = shiftWidgetSummary(state, now);
  assert.equal(r.active, true);
  assert.equal(r.type, "Noite");
  assert.equal(r.pending, 3);
  assert.equal(r.endsAt, Date.parse("2026-12-28T07:00:00-04:00"));
  assert.deepEqual(r.events.map(e => e.kind), ["green","exam","transfer","red","transfer","yellow"]);
  assert.equal(r.events[0].at, Date.parse("2026-12-28T00:05:00-04:00"));
  assert.equal(r.events.at(-1).status, "Em fila");
});

test("fim previsto com início adiantado, plantão após a meia-noite e 24 horas", () => {
  const end = (type, startedAt) => shiftWidgetSummary({shift:{type, startedAt}}, now).endsAt;
  assert.equal(end("Dia — 07h00 às 19h00", "2026-12-28T06:50:00-04:00"), Date.parse("2026-12-28T19:00:00-04:00"));
  assert.equal(end("Noite — 19h00 às 07h00", "2026-12-28T00:30:00-04:00"), Date.parse("2026-12-28T07:00:00-04:00"));
  assert.equal(end("24 horas — 07h00 às 07h00", "2026-12-28T07:10:00-04:00"), Date.parse("2026-12-29T07:00:00-04:00"));
});

test("nenhum dado de paciente, plantonista ou identificador sai no resumo público", async () => {
  const res = await call(handlerFor(async () => ({state})));
  assert.equal(res.statusCode, 200);
  assert.doesNotMatch(res.body, /SECRET|sem_leito|Sem leito/i);
});

test("sem plantão, encerrado e erro do banco", async () => {
  assert.deepEqual(shiftWidgetSummary(null, now), {hasShift:false});
  const closed = shiftWidgetSummary({...state, shift:{...state.shift, status:"ENCERRADO", endedAt:"2026-12-28T07:02:00-04:00"}}, now);
  assert.equal(closed.active, false);
  assert.equal(closed.endedAt, Date.parse("2026-12-28T07:02:00-04:00"));
  const failed = await call(handlerFor(async () => { throw new Error("segredo interno"); }));
  assert.equal(failed.statusCode, 503);
  assert.doesNotMatch(failed.body, /segredo/);
});

test("o resto da rota continua exigindo login", async () => {
  let reads = 0;
  const handler = handlerFor(async () => { reads++; return {state}; });
  for(const [method, url] of [["GET","/api/state"],["PUT","/api/state?widget=1"],["GET","/api/state?widget=0"],["GET","/api/state?all=1"]]){
    assert.equal((await call(handler, method, url)).statusCode, 401);
  }
  assert.equal(reads, 0);
});
