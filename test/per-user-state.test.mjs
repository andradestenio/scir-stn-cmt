import test from "node:test";
import assert from "node:assert/strict";
import {createStateHandler} from "../api/state.js";
import {stateRowId} from "../lib/supabase.js";

const USERS = [{username:"stenio",primary:true},{username:"Renata.moreno",primary:false}];
const KEYS = {stenio:"", "renata.moreno":"renata.moreno"};
function setup(session){
  const db = new Map([["", {state:{dono:"stenio"},updated_at:"t1"}],["renata.moreno",{state:{dono:"renata"},updated_at:"t2"}]]);
  const writes = [];
  const handler = createStateHandler({
    authorize:() => session,
    read:async key => db.get(key) || null,
    write:async (state,key) => { writes.push(key); db.set(key,{state,updated_at:"novo"}); return {updated_at:"novo"}; },
    users:() => USERS,
    keyFor:name => Object.prototype.hasOwnProperty.call(KEYS, String(name).toLowerCase()) ? KEYS[String(name).toLowerCase()] : null
  });
  return {handler, writes, db};
}
function res(){ return {statusCode:0,headers:{},body:"",setHeader(n,v){this.headers[n]=v},end(b){this.body=b||""}}; }
async function call(handler, method, url, body){ const r = res(); await handler({method,url,body,headers:{}},r); return {status:r.statusCode, body:r.body ? JSON.parse(r.body) : null}; }

test("cada login lê e grava somente os próprios dados", async () => {
  const renata = setup({username:"Renata.moreno",primary:false});
  assert.equal((await call(renata.handler,"GET","/api/state")).body.state.dono,"renata");
  await call(renata.handler,"PUT","/api/state",{state:{dono:"renata",x:1},force:true});
  assert.deepEqual(renata.writes,["renata.moreno"]);
  assert.equal(renata.db.get("").state.dono,"stenio","os dados do principal não mudam");
});

test("login comum não consulta outros logins", async () => {
  const renata = setup({username:"Renata.moreno",primary:false});
  assert.equal((await call(renata.handler,"GET","/api/state?user=stenio")).status,403);
  assert.equal((await call(renata.handler,"GET","/api/state?users=1")).status,403);
  assert.equal((await call(renata.handler,"GET","/api/state?all=1")).status,403);
});

test("login principal vê os outros, mas somente para leitura", async () => {
  const stenio = setup({username:"stenio",primary:true});
  assert.equal((await call(stenio.handler,"GET","/api/state")).body.state.dono,"stenio");
  assert.equal((await call(stenio.handler,"GET","/api/state?user=Renata.moreno")).body.state.dono,"renata");
  assert.equal((await call(stenio.handler,"GET","/api/state?users=1")).body.users.length,2);
  const all = (await call(stenio.handler,"GET","/api/state?all=1")).body.users;
  assert.deepEqual(all.map(u => u.state.dono),["stenio","renata"]);
  assert.equal((await call(stenio.handler,"PUT","/api/state?user=Renata.moreno",{state:{x:1},force:true})).status,403);
  await call(stenio.handler,"PUT","/api/state",{state:{dono:"stenio",y:2},force:true});
  assert.deepEqual(stenio.writes,[""]);
  assert.equal(stenio.db.get("renata.moreno").state.dono,"renata");
});

test("o principal mantém a linha histórica; os outros têm linha própria", () => {
  assert.equal(stateRowId(""),"nir-cemetron-principal");
  assert.equal(stateRowId("renata.moreno"),"nir-cemetron-principal:login:renata.moreno");
});

test("navegador separa a cópia local por login e bloqueia gravação ao ver outro login", async () => {
  const fs = await import("node:fs");
  const html = fs.readFileSync(new URL("../index.html", import.meta.url),"utf8");
  assert.match(html,/function setStorageNamespace\(suffix\)/);
  assert.match(html,/const tail = storageNamespace \? `::\$\{storageNamespace\}` : "";/);
  assert.match(html,/async function activateAuthenticatedApplication\(user\)\{\n    applyUserDataNamespace\(user\);/);
  assert.match(html,/if\(viewingUser\) return; \/\/ dados de outro login: somente leitura/);
  assert.match(html,/if\(!isAuthenticated \|\| viewingUser \|\| !cloudStateReady\) return;/);
  assert.match(html,/if\(viewingUser\)\{\n      toast\(`Você está vendo os dados de \$\{viewingUser\}: somente leitura\. Nada foi salvo\.`\);/);
});

test("aviso de consulta a outro login fica oculto quando não está em uso", async () => {
  const fs = await import("node:fs");
  const html = fs.readFileSync(new URL("../index.html", import.meta.url),"utf8");
  assert.match(html,/\.viewing-banner\.hidden\{display:none\}/);
  assert.match(html,/<div class="viewing-banner hidden" id="viewingBanner"/);
});
