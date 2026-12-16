import test from "node:test";
import assert from "node:assert/strict";
import {createSessionToken, verifyCredentials, verifySessionToken, userStorageKey} from "../lib/auth.js";
import {createSessionHandler} from "../api/auth/session.js";

function setUsers(){
  for(const key of Object.keys(process.env)) if(/^ADMIN_(USERNAME|PASSWORD|PASSWORD_HASH)(_\d+)?$/.test(key)) delete process.env[key];
  process.env.ADMIN_USERNAME = "stenio";
  process.env.ADMIN_PASSWORD = "senha-do-stenio-teste";
  process.env.ADMIN_USERNAME_2 = "Renata.moreno";
  process.env.ADMIN_PASSWORD_2 = "senha-da-renata-teste";
  process.env.SESSION_SECRET = "segredo-de-sessao-com-mais-de-32-caracteres";
}
function recorder(){ return {statusCode:0, headers:{}, body:"", setHeader(n, v){ this.headers[n.toLowerCase()] = v; }, end(b){ this.body = b || ""; }}; }
function req(token, method="GET", body){
  return {method, url:"/api/auth/session", headers:{cookie:`scir_session=${token}`}, body};
}
function setup(){
  setUsers();
  const db = {users:null, passwords:null};
  const handler = createSessionHandler({
    readControl:async () => db.passwords, writeControl:async s => { db.passwords = s; },
    readUsers:async () => db.users, writeUsers:async s => { db.users = s; }
  });
  const call = async (token, method, body) => { const res = recorder(); await handler(req(token, method, body), res); return {status:res.statusCode, data:JSON.parse(res.body || "{}")}; };
  return {db, call, admin:createSessionToken("stenio"), renata:createSessionToken("Renata.moreno")};
}

test("administrador cria usuário; ele entra, tem dados próprios e pode ser limitado e bloqueado", async () => {
  const {db, call, admin, renata} = setup();
  assert.equal((await call(renata, "POST", {action:"listUsers"})).status, 403, "só o principal administra");
  let r = await call(admin, "POST", {action:"saveUser", username:"walmer.siqueira", password:"Walmer2026", sections:null});
  assert.equal(r.status, 200);
  assert.ok(r.data.users.some(u => u.username === "walmer.siqueira" && !u.builtin));
  assert.ok(!JSON.stringify(db.users).includes("Walmer2026"));
  const login = verifyCredentials("walmer.siqueira", "Walmer2026", {}, db.users.users);
  assert.equal(login.ok, true);
  assert.equal(login.managed, true);
  const token = createSessionToken("walmer.siqueira", Date.now(), {managed:true});
  const session = verifySessionToken(token);
  assert.equal(session.username, "walmer.siqueira");
  assert.equal(session.primary, false);
  assert.equal(userStorageKey("walmer.siqueira"), "u_walmer.siqueira");
  // limita as seções
  r = await call(admin, "POST", {action:"saveUser", username:"walmer.siqueira", sections:["registros", "sbar", "inexistente"]});
  assert.deepEqual([...(await call(token, "GET")).data.sections], ["registros", "sbar"]);
  // bloqueia
  r = await call(admin, "POST", {action:"saveUser", username:"walmer.siqueira", sections:["registros"], disabled:true});
  assert.equal((await call(token, "GET")).status, 401);
  assert.equal(verifyCredentials("walmer.siqueira", "Walmer2026", {}, db.users.users).ok, false);
  // remove
  r = await call(admin, "POST", {action:"removeUser", username:"walmer.siqueira"});
  assert.ok(!r.data.users.some(u => u.username === "walmer.siqueira"));
});

test("administrador limita, bloqueia e redefine a senha de um login da Vercel", async () => {
  const {db, call, admin, renata} = setup();
  await call(admin, "POST", {action:"saveUser", username:"Renata.moreno", sections:["registros"]});
  assert.deepEqual([...(await call(renata, "GET")).data.sections], ["registros"]);
  assert.equal((await call(admin, "GET")).data.sections, null, "administrador vê tudo");
  await call(admin, "POST", {action:"setPassword", username:"Renata.moreno", password:"NovaRenata1"});
  assert.equal(verifyCredentials("renata.moreno", "NovaRenata1", db.passwords.users, db.users.users).ok, true);
  await call(admin, "POST", {action:"resetPassword", username:"Renata.moreno"});
  assert.equal(verifyCredentials("renata.moreno", "senha-da-renata-teste", db.passwords.users, db.users.users).ok, true);
  await call(admin, "POST", {action:"saveUser", username:"Renata.moreno", sections:null, disabled:true});
  assert.equal(verifyCredentials("renata.moreno", "senha-da-renata-teste", db.passwords.users, db.users.users).ok, false);
  assert.equal((await call(admin, "POST", {action:"saveUser", username:"stenio", disabled:true})).status, 400, "administrador não se bloqueia");
  assert.equal((await call(admin, "POST", {action:"removeUser", username:"Renata.moreno"})).status, 400, "login da Vercel não é removido");
});

test("usuário criado não pode ter nome inválido nem senha fraca", async () => {
  const {call, admin} = setup();
  assert.equal((await call(admin, "POST", {action:"saveUser", username:"a b", password:"Senha2026"})).status, 400);
  assert.equal((await call(admin, "POST", {action:"saveUser", username:"novo.user", password:"fraca"})).status, 400);
});

test("administrador limpa os dados de um login guardando cópia de segurança", async () => {
  setUsers();
  const rows = {"renata.moreno":{state:{records:[{patient:"DO STENIO"}], history:[{}]}}};
  const handler = createSessionHandler({readControl:async () => null, writeControl:async () => {}, readUsers:async () => null, writeUsers:async () => {},
    readState:async key => rows[key] || null, writeState:async (state, key) => { rows[key] = {state}; }});
  const res = recorder();
  await handler(req(createSessionToken("stenio"), "POST", {action:"resetUserData", username:"Renata.moreno"}), res);
  assert.equal(res.statusCode, 200);
  assert.equal(rows["renata.moreno"].state.records, undefined);
  assert.ok(rows["renata.moreno"].state.resetAt);
  assert.equal(rows["renata.moreno"].state.owner, "Renata.moreno");
  const backup = Object.keys(rows).find(key => key.startsWith("backup:renata.moreno:reset-"));
  assert.ok(backup);
  assert.equal(rows[backup].state.records[0].patient, "DO STENIO");
  const denied = recorder();
  await handler(req(createSessionToken("Renata.moreno"), "POST", {action:"resetUserData", username:"stenio"}), denied);
  assert.equal(denied.statusCode, 403);
});
