import test from "node:test";
import assert from "node:assert/strict";
import {createStateHandler} from "../api/state.js";

function recorder(){ return {statusCode:0, headers:{}, body:"", setHeader(n, v){ this.headers[n.toLowerCase()] = v; }, end(b){ this.body = b || ""; }}; }

test("guarda o último PDF assinado de cada documento, separado por login", async () => {
  const rows = {};
  const keys = {stenio:"", renata:"renata"};
  const make = username => createStateHandler({
    authorize:() => ({username, primary:username === "stenio"}),
    keyFor:name => keys[name] ?? null,
    read:async key => rows[key] || null,
    write:async (state, key) => { rows[key] = {state, updated_at:new Date().toISOString()}; return rows[key]; }
  });
  const call = async (handler, method, url, body) => { const res = recorder(); await handler({method, url, headers:{}, body}, res); return {status:res.statusCode, data:JSON.parse(res.body || "{}")}; };
  const stenio = make("stenio"), renata = make("renata");
  assert.equal((await call(stenio, "PUT", "/api/state?signed=1", {hash:"abc123", key:"s1|Parecer|", title:"Parecer", filename:"p.pdf", pdf:"UERG1"})).status, 200);
  await call(stenio, "PUT", "/api/state?signed=1", {hash:"abc123", key:"s1|Parecer|", title:"Parecer", filename:"p2.pdf", pdf:"UERG2"});
  const index = await call(stenio, "GET", "/api/state?signedIndex=1");
  assert.equal(index.data.items.length, 1, "re-assinar substitui, não duplica");
  assert.equal((await call(stenio, "GET", "/api/state?signed=abc123")).data.pdf, "UERG2", "entrega o último assinado");
  assert.equal((await call(renata, "GET", "/api/state?signed=abc123")).status, 404, "outro login não vê");
  assert.equal((await call(renata, "GET", "/api/state?signedIndex=1")).data.items.length, 0);
});
