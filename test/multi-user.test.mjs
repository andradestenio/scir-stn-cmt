import test from "node:test";
import assert from "node:assert/strict";
import {authConfiguration, createSessionToken, verifyCredentials, verifySessionToken} from "../lib/auth.js";
import loginHandler from "../api/auth/login.js";

function setUsers(){
  for(const key of Object.keys(process.env)) if(/^ADMIN_(USERNAME|PASSWORD|PASSWORD_HASH)(_\d+)?$/.test(key)) delete process.env[key];
  process.env.ADMIN_USERNAME = "stenio";
  process.env.ADMIN_PASSWORD = "senha-do-stenio-teste";
  process.env.ADMIN_USERNAME_2 = "Maria.NIR";
  process.env.ADMIN_PASSWORD_2 = "senha-da-maria-teste";
  process.env.ADMIN_USERNAME_3 = "joao";
  process.env.ADMIN_PASSWORD_3 = "senha-do-joao-teste";
  process.env.SESSION_SECRET = "segredo-de-sessao-com-mais-de-32-caracteres";
}
function recorder(){return {statusCode:0,headers:{},body:"",setHeader(n,v){this.headers[n.toLowerCase()]=v},end(b){this.body=b||""}};}

test("três usuários entram cada um com a própria senha", () => {
  setUsers();
  assert.equal(authConfiguration().users.length,3);
  assert.equal(verifyCredentials("stenio","senha-do-stenio-teste").username,"stenio");
  assert.equal(verifyCredentials("maria.nir","senha-da-maria-teste").username,"Maria.NIR");
  assert.equal(verifyCredentials("joao","senha-do-joao-teste").username,"joao");
  assert.equal(verifyCredentials("joao","senha-da-maria-teste").ok,false, "senha de outro usuário não serve");
  assert.equal(verifyCredentials("ana","senha-do-joao-teste").ok,false);
});

test("a sessão guarda quem entrou e trocar a senha de um não derruba os outros", () => {
  setUsers();
  const maria = createSessionToken("maria.nir");
  const joao = createSessionToken("joao");
  assert.equal(verifySessionToken(maria).username,"Maria.NIR");
  process.env.ADMIN_PASSWORD_3 = "nova-senha-do-joao";
  try{
    assert.equal(verifySessionToken(joao),null);
    assert.equal(verifySessionToken(maria).username,"Maria.NIR");
  }finally{ process.env.ADMIN_PASSWORD_3 = "senha-do-joao-teste"; }
  // sessão forjada trocando o usuário dentro do token é recusada
  const [payload,signature] = maria.split(".");
  const forged = Buffer.from(JSON.stringify({...JSON.parse(Buffer.from(payload,"base64url")),sub:"stenio"})).toString("base64url");
  assert.equal(verifySessionToken(`${forged}.${signature}`),null);
});

test("remover um usuário encerra o acesso dele; usuário sem senha nunca entra", () => {
  setUsers();
  const joao = createSessionToken("joao");
  delete process.env.ADMIN_USERNAME_3;
  try{
    assert.equal(verifySessionToken(joao),null);
    process.env.ADMIN_USERNAME_3 = "joao"; delete process.env.ADMIN_PASSWORD_3;
    assert.equal(verifyCredentials("joao","").ok,false);
    assert.equal(authConfiguration().users.length,2);
  }finally{ setUsers(); }
});

test("login devolve o nome de quem entrou", async () => {
  setUsers();
  const res = recorder();
  await loginHandler({method:"POST",body:{username:"MARIA.nir",password:"senha-da-maria-teste"},headers:{},socket:{remoteAddress:"10.0.0.9"}},res);
  assert.equal(res.statusCode,200);
  assert.equal(JSON.parse(res.body).user.username,"Maria.NIR");
  assert.match(res.headers["set-cookie"],/scir_session=/);
});

test("registros guardam o autor e os botões seguem um padrão único", async () => {
  const fs = await import("node:fs");
  const html = fs.readFileSync(new URL("../index.html", import.meta.url),"utf8");
  assert.match(html,/record\.createdBy = previousRecord/);
  assert.match(html,/function recordAuthorMarkup/);
  assert.match(html,/href="\/assets\/scir-buttons\.css"/);
  assert.ok(html.indexOf("/assets/scir-buttons.css") > html.indexOf("/assets/email-reader.css"), "o padrão de botões carrega por último");
});

test("nova identidade visual vale só na tela e não toca impressão/PDF", async () => {
  const fs = await import("node:fs");
  const css = fs.readFileSync(new URL("../assets/scir-theme.css", import.meta.url),"utf8");
  const html = fs.readFileSync(new URL("../index.html", import.meta.url),"utf8");
  const outside = css.replace(/@font-face\{[^}]*\}/g,"").replace(/\/\*[\s\S]*?\*\//g,"").trim();
  assert.ok(outside.startsWith("@media screen{"), "todas as regras ficam dentro de @media screen");
  assert.doesNotMatch(css,/@media print/);
  assert.ok(html.indexOf("/assets/scir-theme.css") > html.indexOf("/assets/scir-buttons.css"));
  for(const w of [400,600,700]) assert.ok(fs.existsSync(new URL(`../assets/fonts/ibm-plex-sans-latin-${w}-normal.woff2`, import.meta.url)));
});
