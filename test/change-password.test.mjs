import test from "node:test";
import assert from "node:assert/strict";
import {createSessionToken, verifyCredentials, hashPassword, newPasswordProblem} from "../lib/auth.js";
import {createSessionHandler} from "../api/auth/session.js";
import {createStateHandler} from "../api/state.js";

function setUsers(){
  for(const key of Object.keys(process.env)) if(/^ADMIN_(USERNAME|PASSWORD|PASSWORD_HASH)(_\d+)?$/.test(key)) delete process.env[key];
  process.env.ADMIN_USERNAME = "stenio";
  process.env.ADMIN_PASSWORD = "senha-do-stenio-teste";
  process.env.ADMIN_USERNAME_2 = "Renata.moreno";
  process.env.ADMIN_PASSWORD_2 = "senha-da-renata-teste";
  process.env.SESSION_SECRET = "segredo-de-sessao-com-mais-de-32-caracteres";
}
function recorder(){ return {statusCode:0, headers:{}, body:"", setHeader(n, v){ this.headers[n.toLowerCase()] = v; }, end(b){ this.body = b || ""; }}; }
function request(username, body){
  const payload = JSON.stringify(body);
  return {method:"POST", url:"/api/auth/session", headers:{cookie:`scir_session=${createSessionToken(username)}`, "content-type":"application/json"},
    body, [Symbol.asyncIterator]: async function*(){ yield Buffer.from(payload); }};
}

test("troca de senha: confere a atual, guarda só o hash e passa a valer no login", async () => {
  setUsers();
  let control = null;
  const handler = createSessionHandler({readControl:async () => control, writeControl:async state => { control = state; }});
  let res = recorder();
  await handler(request("Renata.moreno", {action:"changePassword", currentPassword:"errada", newPassword:"novaSenha123"}), res);
  assert.equal(res.statusCode, 403);
  res = recorder();
  await handler(request("Renata.moreno", {action:"changePassword", currentPassword:"senha-da-renata-teste", newPassword:"curta"}), res);
  assert.equal(res.statusCode, 400);
  res = recorder();
  await handler(request("Renata.moreno", {action:"changePassword", currentPassword:"senha-da-renata-teste", newPassword:"novaSenha123"}), res);
  assert.equal(res.statusCode, 200);
  assert.ok(!JSON.stringify(control).includes("novaSenha123"), "senha nunca guardada em texto");
  assert.match(control.users["renata.moreno"].hash, /^scrypt\$/);
  assert.equal(verifyCredentials("renata.moreno", "novaSenha123", control.users).ok, true);
  assert.equal(verifyCredentials("renata.moreno", "senha-da-renata-teste", control.users).ok, false);
  assert.equal(verifyCredentials("stenio", "senha-do-stenio-teste", control.users).ok, true, "os outros logins não mudam");
});

test("troca de senha: regras da nova senha", () => {
  assert.match(newPasswordProblem("abc12"), /8 caracteres/);
  assert.match(newPasswordProblem("somenteletras"), /letras e números/);
  assert.match(newPasswordProblem("igual1234", "igual1234"), /diferente/);
  assert.equal(newPasswordProblem("boaSenha2026"), "");
  assert.match(hashPassword("x1234567"), /^scrypt\$[\w-]+\$[\w-]+$/);
});

test("escalas compartilhadas: devolve a escala mais recente de cada setor entre os logins", async () => {
  setUsers();
  const rows = {
    "":{state:{nirScale:{people:[{}], importedAt:"2026-12-10T10:00:00Z", fileName:"velha"}, sectorScales:[{sector:"UTI Geral", month:12, year:2026, people:[{}], importedAt:"2026-12-15T10:00:00Z", fileName:"nova"}]}},
    "renata.moreno":{state:{nirScale:{people:[{}], importedAt:"2026-12-15T10:00:00Z", fileName:"nova"}, sectorScales:[{sector:"uti geral", month:12, year:2026, people:[{}], importedAt:"2026-12-01T10:00:00Z", fileName:"velha"}]}}
  };
  const handler = createStateHandler({authorize:() => ({username:"stenio", primary:true}), read:async key => rows[key] || null});
  const res = recorder();
  await handler({method:"GET", url:"/api/state?scales=1", headers:{}}, res);
  const data = JSON.parse(res.body);
  assert.equal(data.nirScale.fileName, "nova");
  assert.equal(data.sectorScales.length, 1);
  assert.equal(data.sectorScales[0].fileName, "nova");
});
