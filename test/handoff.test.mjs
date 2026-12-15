import test from "node:test";
import assert from "node:assert/strict";
import {findPreviousHandoff} from "../lib/handoff.js";
import {createStateHandler} from "../api/state.js";

const night = {shift:{id:"n1",professional:"Dra. Ana Lima | CRM/RO 1234",date:"2026-12-14",type:"Noite",status:"ENCERRADO",endedAt:"2026-12-15T11:05:00Z"},
  records:[
    {module:"yellow",patient:"FULANO",requestTime:"02:10",destination:"UTI",status:"Aguardando vaga"},
    {module:"transfer",patient:"BELTRANO",externalTransferStatus:"aguardando",requestTime:"04:00",destination:"HB"},
    {module:"transfer",patient:"CICRANO",externalTransferStatus:"autorizada"},
    {module:"green",patient:"OK"}
  ]};
const older = {history:[{shift:{id:"d0",professional:"Dr. Velho",status:"ENCERRADO",endedAt:"2026-12-14T23:00:00Z"},records:[]}]};
const current = {shift:{id:"m1",status:"EM ANDAMENTO",startedAt:"2026-12-15T11:10:00Z"},records:[]};

test("encontra o plantão encerrado mais próximo do início e só o que ficou em aberto", () => {
  const r = findPreviousHandoff([older, night, current], {startedAt:"2026-12-15T11:10:00Z", excludeShiftId:"m1", now:Date.parse("2026-12-15T13:00:00Z")});
  assert.equal(r.found, true);
  assert.equal(r.professional, "Dra. Ana Lima | CRM/RO 1234");
  assert.deepEqual(r.openItems.map(i => i.patient), ["FULANO","BELTRANO"]);
  assert.equal("records" in r, false);
});

test("sem plantão encerrado nas últimas 24 h, não inventa", () => {
  const r = findPreviousHandoff([older], {startedAt:"2026-12-16T12:00:00Z", now:Date.parse("2026-12-16T13:00:00Z")});
  assert.equal(r.found, false);
});

test("qualquer login consulta a passagem, que não expõe o resto dos dados", async () => {
  const rows = {"a":{state:night},"b":{state:current}};
  const handler = createStateHandler({
    authorize:() => ({username:"renata", primary:false}),
    users:() => [{username:"a"},{username:"b"}],
    keyFor:u => u === "renata" ? "b" : u,
    read:async key => rows[key] || null
  });
  const res = {statusCode:0, headers:{}, body:"", setHeader(k,v){this.headers[k]=v;}, end(b){this.body=b;}};
  await handler({method:"GET", url:"/api/state?handoff=1&startedAt=2026-12-15T11:10:00Z&shiftId=m1", headers:{}}, res);
  const body = JSON.parse(res.body);
  assert.equal(body.found, true);
  assert.equal(body.openItems.length, 2);
  assert.equal(JSON.stringify(body).includes("OK"), false);
});
