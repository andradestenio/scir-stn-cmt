import test from "node:test";
import assert from "node:assert/strict";
import {shiftWidgetSummary, shiftWidgetText} from "../lib/shift-widget.js";
import {createStateHandler} from "../api/state.js";

const now = Date.parse("2026-12-28T00:20:00-04:00");
const secret = {patient:"FULANO SECRETO", hd:"HD SECRETO", origin:"ORIGEM SECRETA", destination:"DESTINO SECRETO", status:"NOTA SECRETA", id:"ID-SECRETO"};
const state = {
  shift:{id:"SHIFT-SECRETO", professional:"MEDICO SECRETO", type:"Noite — 19h00 às 07h00", status:"EM ANDAMENTO", startedAt:"2026-12-27T19:04:00-04:00"},
  bedCensus:{censusDate:"2026-12-27", censusTime:"18:40", performedBy:"FULANA SECRETA", observations:"OBS SECRETA",
    infectologia:{masc2:"2", masc2Ppl:"0", fem:"1", utiColetivo:"1", utiIsolamento:"0"}, clinica:{masc1:"0", utiGeral:""}, prontoAtendimento:{masc:""},
    availableBeds:{infectologia:{masc2:"LEITO SECRETO"}}},
  sectorScales:[
    {sector:"Infectologia", month:12, year:2026, people:[
      {shortName:"COLEGA SECRETO", phone:"FONE SECRETO", shifts:[{day:27, start:"19:00", end:"07:00"}]},
      {shortName:"OUTRO SECRETO", shifts:[{day:27, start:"07:00", end:"19:00"}, {day:27, code:"LM", absence:"Licença SECRETA"}]}]},
    {sector:"UTI", month:12, year:2026, people:[{shortName:"SECRETO", shifts:[{day:28, start:"07:00", end:"13:00"}]}]}
  ],
  calendarShifts:[
    {date:"2027-01-02", start:"19:00", turn:"Noite", sector:"NIR"}, {date:"2026-12-30", start:"07:00", turn:"Dia", sector:"SETOR SECRETO"},
    {date:"2026-12-20", start:"07:00", turn:"Dia", sector:"NIR"}],
  inboxMail:{shiftId:"SHIFT-SECRETO", items:{
    a:{subject:"ASSUNTO SECRETO", receivedAt:"2026-12-27T20:00:00-04:00"}, b:{receivedAt:"2026-12-27T21:00:00-04:00", readAt:"x"},
    c:{receivedAt:"2026-12-27T21:00:00-04:00", respondedAt:"x"}, d:{receivedAt:"2026-12-27T21:00:00-04:00", acknowledgedAt:"x"},
    e:{receivedAt:"2026-12-27T10:00:00-04:00"}, f:{receivedAt:"2026-12-27T21:00:00-04:00", excludedAt:"x"}}},
  records:[
    {...secret, module:"yellow", requestTime:"19:40", pendingStatus:["em_fila"], reevaluateAt:"2026-12-28T02:00:00-04:00"},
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

test("conta as pendências e os tipos e calcula o fim previsto", () => {
  const r = shiftWidgetSummary(state, now);
  assert.equal(r.active, true);
  assert.equal(r.type, "Noite");
  assert.equal(r.pending, 3);
  assert.equal(r.endsAt, Date.parse("2026-12-28T07:00:00-04:00"));
  assert.deepEqual(r.counts, {yellow:1, green:1, red:1, blue:1, transfer:2});
  assert.equal("events" in r, false);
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
  assert.deepEqual(shiftWidgetSummary(null, now), {hasShift:false, census:null, onDuty:[], nextShift:null});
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

test("censo soma os leitos livres e a escala mostra só quantos e até que horas", () => {
  const r = shiftWidgetSummary(state, now);
  assert.deepEqual(r.census, {at:Date.parse("2026-12-27T18:40:00-04:00"), sections:[
    {key:"infectologia", ward:3, uti:1, beds:{masc2:2, masc2Ppl:0, masc3:null, fem:1, tb:null, utiColetivo:1, utiIsolamento:0}},
    {key:"clinica", ward:0, uti:null, beds:{masc1:0, masc1Isolamento:null, fem:null, utiGeral:null}},
    {key:"prontoAtendimento", ward:null, uti:null, beds:{masc:null, fem:null, isolamento:null}}]});
  assert.deepEqual(r.onDuty, [{sector:"Infectologia", count:1, until:Date.parse("2026-12-28T07:00:00-04:00")}]);
});

test("espera mais antiga, e-mails sem resposta e próximo plantão do NIR", () => {
  const r = shiftWidgetSummary(state, now);
  assert.equal(r.oldestAt, Date.parse("2026-12-27T19:40:00-04:00"));
  assert.equal(r.emails, 2);
  assert.equal("reviews" in r, false);
  assert.deepEqual(r.nextShift, {at:Date.parse("2027-01-02T19:00:00-04:00"), turn:"Noite"});
});

test("texto do Apple Watch traz o mesmo resumo, sem dado identificável", async () => {
  const text = shiftWidgetText(shiftWidgetSummary(state, now), now);
  assert.equal(text, ["3 pendências", "Mais antiga: 4h40", "E-mails sem resposta: 2", "", "Início 19:04", "Decorrido 5h16", "",
    "VAGAS 27/12 18:40", "Infecto: Masc 2 2, Fem 1, UTI coletivo 1", "Clínica: sem vaga", "", "NO PLANTÃO", "Infectologia: 1, até 07:00"].join("\n"));
  assert.equal(shiftWidgetText(shiftWidgetSummary(null, now), now), "Sem plantão aberto");
  const res = await call(handlerFor(async () => ({state})), "GET", "/api/state?widget=texto");
  assert.equal(res.statusCode, 200);
  assert.match(res.headers["Content-Type"], /^text\/plain/);
  assert.doesNotMatch(res.body, /SECRET/i);
});
