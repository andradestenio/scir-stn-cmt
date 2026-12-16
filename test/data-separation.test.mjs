import test from "node:test";
import assert from "node:assert/strict";
import {createStateHandler} from "../api/state.js";
import {canAccessNotification} from "../lib/supabase.js";
import {findPreviousHandoff} from "../lib/handoff.js";

function recorder(){ return {statusCode:0, headers:{}, body:"", setHeader(n, v){ this.headers[n.toLowerCase()] = v; }, end(b){ this.body = b || ""; }}; }

test("cada login lê e grava só os próprios registros, censo e caixa de entrada", async () => {
  const rows = {};
  const keys = {stenio:"", "Renata.moreno":"renata.moreno"};
  const make = (username, primary) => createStateHandler({
    authorize:() => ({username, primary}),
    keyFor:name => keys[name] ?? null,
    read:async key => rows[key] || null,
    write:async (state, key) => { rows[key] = {state, updated_at:new Date().toISOString()}; return rows[key]; },
    users:() => [{username:"stenio", primary:true}, {username:"Renata.moreno", primary:false}]
  });
  const put = async (handler, state) => { const res = recorder(); await handler({method:"PUT", url:"/api/state", headers:{"content-type":"application/json"}, body:{state}, [Symbol.asyncIterator]:async function*(){ yield Buffer.from(JSON.stringify({state})); }}, res); return res; };
  const get = async (handler, url="/api/state") => { const res = recorder(); await handler({method:"GET", url, headers:{}}, res); return {status:res.statusCode, data:JSON.parse(res.body || "{}")}; };
  const stenio = make("stenio", true), renata = make("Renata.moreno", false);
  await put(stenio, {records:[{patient:"PACIENTE DO STENIO"}], bedCensus:{text:"CM1 105"}, inboxMail:{shiftId:"s1", items:{a:{readAt:"x"}}}});
  await put(renata, {records:[{patient:"PACIENTE DA RENATA"}], bedCensus:{text:"CM2 210"}});
  const mine = await get(renata);
  const text = JSON.stringify(mine.data);
  assert.match(text, /PACIENTE DA RENATA/);
  assert.doesNotMatch(text, /PACIENTE DO STENIO|CM1 105|inboxMail/);
  assert.match(JSON.stringify((await get(stenio)).data), /PACIENTE DO STENIO/);
  assert.equal((await get(renata, "/api/state?user=stenio")).status, 403, "login comum não abre dados de outro");
});

test("avisos de e-mail do plantão: login comum vê só os próprios", () => {
  assert.equal(canAccessNotification({owner:"stenio"}, {owner:"Renata.moreno"}), false);
  assert.equal(canAccessNotification({owner:"Renata.moreno"}, {owner:"Renata.moreno"}), true);
});

test("passagem de plantão expõe só nome e pendências em aberto (nunca censo ou registros concluídos)", () => {
  const result = findPreviousHandoff([{username:"stenio", state:{shift:{id:"a", status:"ENCERRADO", professional:"Stênio", date:"2026-12-15", type:"Tarde — 13h00 às 19h00", endedAt:"2026-12-15T23:05:00Z"}, records:[{patient:"X", module:"green"}], bedCensus:{text:"CM1 105"}}}], {now:Date.parse("2026-12-15T23:30:00Z")});
  const text = JSON.stringify(result);
  assert.doesNotMatch(text, /CM1 105|bedCensus/);
});
