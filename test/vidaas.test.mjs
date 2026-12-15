import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import forge from "node-forge";
import {PDFDocument, StandardFonts} from "pdf-lib";
import {validCpf, maskCpf, signerFromCertificate, startPushAuthorization, pollPushAuthorization} from "../lib/vidaas.js";
import {signPdf} from "../lib/pdf-sign.js";
import {createVidaasHandler} from "../api/vidaas.js";
import {cmsFromHash, TEST_CERT_PEM} from "./helpers/fake-psc.mjs";

async function samplePdf(){
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  page.drawText("AUTORIZAÇÃO DE TRANSFERÊNCIA — TESTE".replace(/[^\x20-\xFF]/g,"-"), {x:60, y:760, size:14, font:await doc.embedFont(StandardFonts.Helvetica)});
  return Buffer.from(await doc.save());
}

function byteRangeDigest(pdf){
  const text = pdf.toString("latin1");
  const [a,b,c,d] = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/.exec(text).slice(1).map(Number);
  const signed = Buffer.concat([pdf.subarray(a, a + b), pdf.subarray(c, c + d)]);
  const contentsHex = text.slice(a + b + 1, c - 1).replace(/0+$/,"");
  return {digest:crypto.createHash("sha256").update(signed).digest(), cms:Buffer.from(contentsHex.length % 2 ? contentsHex + "0" : contentsHex, "hex")};
}

test("CPF: valida e mascara", () => {
  assert.equal(validCpf("123.456.789-09"), true);
  assert.equal(validCpf("111.111.111-11"), false);
  assert.equal(maskCpf("12345678909"), "***.456.789-**");
  assert.equal(signerFromCertificate(TEST_CERT_PEM).name, "STENIO TESTE");
});

test("PDF assinado: só o hash vai ao PSC e a assinatura cobre o documento inteiro", async () => {
  const sent = [];
  const signed = await signPdf(await samplePdf(), {signerName:"STÊNIO TESTE", cpfMasked:"***.456.789-**", signHash:async hash => { sent.push(Buffer.from(hash)); return cmsFromHash(hash); }});
  assert.equal(sent.length, 1);
  assert.equal(sent[0].length, 32, "envia só 32 bytes (SHA-256), nunca o PDF");
  const {digest, cms} = byteRangeDigest(Buffer.from(signed));
  assert.deepEqual(digest, sent[0], "o hash enviado é o do conteúdo coberto (ByteRange)");
  const msg = forge.pkcs7.messageFromAsn1(forge.asn1.fromDer(forge.util.createBuffer(cms.toString("binary"))));
  assert.equal(msg.certificates[0].subject.getField("CN").value, "STENIO TESTE:12345678909");
  assert.match(Buffer.from(signed).toString("latin1"), /ETSI\.CAdES\.detached/);
  const reopened = await PDFDocument.load(signed);
  assert.equal(reopened.getPageCount(), 1);
});

test("PDF já assinado ou inválido é recusado", async () => {
  const signed = await signPdf(await samplePdf(), {signerName:"A", signHash:async h => cmsFromHash(h)});
  await assert.rejects(signPdf(Buffer.from(signed), {signerName:"A", signHash:async h => cmsFromHash(h)}), e => e.code === "pdf_signed");
  await assert.rejects(signPdf(Buffer.from("nao e pdf"), {signerName:"A", signHash:async h => cmsFromHash(h)}), e => e.code === "pdf_invalid");
});

test("autorização por PUSH com tempo escolhido e troca pelo token", async () => {
  const calls = [];
  const fakeFetch = async (url, opts={}) => {
    calls.push({url:String(url), opts});
    if(String(url).includes("/v0/oauth/authorize")) return new Response(JSON.stringify({code:"abc"}),{status:200});
    if(String(url).includes("/authentications")) return new Response(JSON.stringify({authorizationToken:"tok-auth", redirectUrl:"push://"}),{status:200});
    if(String(url).includes("/v0/oauth/token")) return new Response(JSON.stringify({access_token:"AT", expires_in:28800}),{status:200});
    return new Response("{}",{status:404});
  };
  const app = {clientId:"cid", clientSecret:"sec"};
  const pending = await startPushAuthorization({app, cpf:"123.456.789-09", hours:8, fetchImpl:fakeFetch});
  const authorizeUrl = new URL(calls[0].url);
  assert.equal(authorizeUrl.searchParams.get("lifetime"), "28800");
  assert.equal(authorizeUrl.searchParams.get("scope"), "signature_session");
  assert.equal(authorizeUrl.searchParams.get("login_hint"), "12345678909");
  assert.equal(authorizeUrl.searchParams.get("redirect_uri"), "push://");
  assert.equal(authorizeUrl.searchParams.get("code_challenge"), crypto.createHash("sha256").update(pending.verifier).digest("base64url"));
  const result = await pollPushAuthorization({app, pending, fetchImpl:fakeFetch});
  assert.equal(result.state, "authorized");
  assert.equal(result.accessToken, "AT");
  const tokenBody = new URLSearchParams(calls.at(-1).opts.body);
  assert.equal(tokenBody.get("code"), "tok-auth");
  assert.equal(tokenBody.get("code_verifier"), pending.verifier);
});

function res(){ return {statusCode:0, headers:{}, body:"", setHeader(k,v){this.headers[k]=v;}, end(b){this.body=b;}}; }

test("API: cada login tem a própria autorização; o token nunca sai do servidor", async () => {
  const rows = {"nir-cemetron-vidaas-app":{state:{clientId:"cid", clientSecret:"sec"}}};
  let who = {username:"Stenio", primary:true};
  const handler = createVidaasHandler({
    authorize:() => who,
    readRow:async id => rows[id] || null,
    writeRow:async (id, state) => { rows[id] = {state}; },
    provider:{
      startPushAuthorization:async ({hours}) => ({code:"c", verifier:"v", lifetime:hours * 3600, startedAt:new Date().toISOString()}),
      pollPushAuthorization:async () => ({state:"authorized", accessToken:"SEGREDO", expiresAt:new Date(Date.now() + 3600e3).toISOString()}),
      discoverCertificate:async () => ({alias:"x", pem:TEST_CERT_PEM}),
      signHash:async ({hash, accessToken}) => { assert.equal(accessToken, "SEGREDO"); return cmsFromHash(hash); }
    }
  });
  const call = async (method, url, body) => { const r = res(); await handler({method, url, headers:{}, body}, r); return {status:r.statusCode, body:JSON.parse(r.body)}; };

  assert.equal((await call("POST","/api/vidaas?action=authorize",{cpf:"111",hours:8})).status, 400);
  assert.equal((await call("POST","/api/vidaas?action=authorize",{cpf:"12345678909",hours:5})).status, 400);
  assert.equal((await call("POST","/api/vidaas?action=sign",{pdf:"x"})).status, 401);
  assert.equal((await call("POST","/api/vidaas?action=authorize",{cpf:"12345678909",hours:12})).body.pending, true);
  const polled = await call("POST","/api/vidaas?action=poll");
  assert.equal(polled.body.authorized, true);
  assert.equal(polled.body.signerName, "STENIO TESTE");
  assert.equal(JSON.stringify(polled.body).includes("SEGREDO"), false);
  const signed = await call("POST","/api/vidaas?action=sign",{pdf:(await samplePdf()).toString("base64")});
  assert.equal(signed.status, 200);
  assert.match(Buffer.from(signed.body.pdf,"base64").toString("latin1"), /\/ByteRange/);

  who = {username:"Renata.moreno", primary:false};
  const other = await call("GET","/api/vidaas");
  assert.equal(other.body.authorized, false, "a autorização de um login não vale para outro");
  assert.equal((await call("POST","/api/vidaas?action=setup",{email:"a@b.co"})).status, 403);
});
