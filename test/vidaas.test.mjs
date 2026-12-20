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
    readRow:async id => rows[id]?.state || null,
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

test("documento para o servidor: margem para o rodapé, sem scripts, Arial = Liberation Sans", async () => {
  const {prepareDocumentHtml, pageBottomMarginMm, signatureFooterHtml, FOOTER_SPACE_MM} = await import("../lib/pdf-render.js");
  assert.equal(pageBottomMarginMm("<style>@page{size:A4;margin:18mm}</style>"), 18);
  assert.equal(pageBottomMarginMm("<style>@page{size:A4;margin:10mm 10mm 18mm}</style>"), 18);
  const html = prepareDocumentHtml('<html><head><style>@page{size:A4;margin:18mm}</style></head><body><script>alert(1)</script><div class="screen-actions">x</div>ok</body></html>');
  assert.doesNotMatch(html, /alert\(1\)/);
  assert.match(html, new RegExp(`@page\\{margin-bottom:${(18 + FOOTER_SPACE_MM).toFixed(1)}mm\\}`));
  assert.match(html, /font-family:"Arial";src:url\(data:font\/ttf;base64,/);
  const sbar = prepareDocumentHtml('<html><head><style>@page{size:A4;margin:10mm 10mm 18mm} .regulator-footer{position:fixed;bottom:-12mm}</style></head><body></body></html>');
  assert.match(sbar, /\.regulator-footer\{position:static!important/);
  const footer = signatureFooterHtml({signerName:"FULANO <b>", cpfMasked:"***.456.789-**", signedAt:"2026-12-15T14:42:00Z"});
  assert.match(footer, /Documento assinado eletronicamente/);
  assert.match(footer, /FULANO &lt;b&gt;/);
  assert.match(footer, /15\/12\/2026 às 10:42/);
  assert.match(footer, /class="pageNumber"/);
});

test("API signHtml: gera, assina sem carimbo extra e exige autorização", async () => {
  const rows = {"nir-cemetron-vidaas-app":{state:{clientId:"cid", clientSecret:"sec"}},
    "nir-cemetron-vidaas:stenio":{state:{cpf:"12345678909", accessToken:"AT", expiresAt:new Date(Date.now() + 3600e3).toISOString(), signerName:"STENIO TESTE"}}};
  let rendered = null, stampOption = null;
  const handler = createVidaasHandler({
    authorize:() => ({username:"Stenio", primary:true}),
    readRow:async id => rows[id]?.state || null,
    writeRow:async (id, state) => { rows[id] = {state}; },
    provider:{
      renderDocumentPdf:async (html, footer) => { rendered = {html, footer}; return samplePdf(); },
      signPdf:async (pdf, options) => { stampOption = options.stamp; return signPdf(pdf, {...options, signHash:async h => cmsFromHash(h)}); }
    }
  });
  const r = res();
  await handler({method:"POST", url:"/api/vidaas?action=signHtml", headers:{}, body:{html:"<html><head><title>Parecer do Regulador</title></head><body>conteúdo do parecer</body></html>"}}, r);
  assert.equal(r.statusCode, 200);
  assert.equal(rendered.footer.signerName, "STENIO TESTE");
  assert.equal(rendered.footer.cpfMasked, "***.456.789-**");
  assert.equal(stampOption, false);
  rows["nir-cemetron-vidaas:stenio"].state.expiresAt = new Date(Date.now() - 1000).toISOString();
  const r2 = res();
  await handler({method:"POST", url:"/api/vidaas?action=signHtml", headers:{}, body:{html:"<html><body>conteúdo suficiente para passar do mínimo de tamanho</body></html>"}}, r2);
  assert.equal(r2.statusCode, 401);
});

test("cadastro tenta outro formato de endereço quando o VIDaaS recusa a URI", async () => {
  const {registerApplication} = await import("../lib/vidaas.js");
  const sent = [];
  const fakeFetch = async (url, opts) => {
    const body = JSON.parse(opts.body); sent.push(body.redirect_uris);
    if(sent.length < 2) return new Response(JSON.stringify({message:"Invalid uri parameter"}),{status:400});
    return new Response(JSON.stringify({client_id:"cid", client_secret:"sec", status:"success"}),{status:200});
  };
  const app = await registerApplication({email:"a@b.co", appUrl:"https://scir-stn-cmt.vercel.app/", fetchImpl:fakeFetch, log:null});
  assert.equal(app.clientId, "cid");
  assert.deepEqual(sent[0], ["https://scir-stn-cmt.vercel.app/vidaas/retorno"]);
  assert.deepEqual(sent[1], ["https://scir-stn-cmt.vercel.app"]);
  const other = async () => new Response(JSON.stringify({message:"email invalido"}),{status:400});
  await assert.rejects(registerApplication({email:"x", appUrl:"https://scir-stn-cmt.vercel.app/", fetchImpl:other, log:null}), /email invalido/);
});

test("API lê o estado no mesmo formato do getControlRow real (cadastro fica salvo)", async () => {
  const store = {};
  const handler = createVidaasHandler({
    authorize:() => ({username:"Stenio", primary:true}),
    readRow:async id => store[id] || null,            // igual ao getControlRow: devolve o estado
    writeRow:async (id, state) => { store[id] = state; },
    provider:{registerApplication:async () => ({clientId:"cid", clientSecret:"sec"})}
  });
  const call = async (method, url, body) => { const r = res(); await handler({method, url, headers:{}, body}, r); return JSON.parse(r.body); };
  assert.equal((await call("GET","/api/vidaas")).configured, false);
  await call("POST","/api/vidaas?action=setup",{email:"a@b.co"});
  assert.equal((await call("GET","/api/vidaas")).configured, true, "depois de cadastrar, o SCIR reconhece a ativação");
  assert.equal((await call("POST","/api/vidaas?action=setup",{email:"a@b.co"})).already, true, "não cadastra de novo");
});

test("autorização aceita a resposta do VIDaaS em texto (code=...)", async () => {
  const fakeFetch = async url => String(url).includes("/authorize")
    ? new Response("code=a98eb06a-b0ce-41ce-8c78-4d8d2fcdc938",{status:200})
    : new Response("{}",{status:404});
  const pending = await startPushAuthorization({app:{clientId:"c", clientSecret:"s"}, cpf:"12345678909", hours:4, fetchImpl:fakeFetch});
  assert.equal(pending.code, "a98eb06a-b0ce-41ce-8c78-4d8d2fcdc938");
});

test("API renderHtml: PDF sem assinatura (anexo de e-mail), não exige VIDaaS", async () => {
  let footerArg = "não chamado";
  const handler = createVidaasHandler({
    authorize:() => ({username:"Stenio", primary:true}),
    readRow:async () => null, writeRow:async () => {},
    provider:{renderDocumentPdf:async (html, footer) => { footerArg = footer; return samplePdf(); }}
  });
  const r = res();
  await handler({method:"POST", url:"/api/vidaas?action=renderHtml", headers:{}, body:{html:"<html><body>Parecer do regulador — autorização de transferência</body></html>"}}, r);
  assert.equal(r.statusCode, 200);
  assert.equal(footerArg, null, "sem rodapé de assinatura");
  assert.match(Buffer.from(JSON.parse(r.body).pdf, "base64").toString("latin1"), /^%PDF/);
});

test("PDF assinado esconde o bloco do plantonista (fica só o rodapé da assinatura digital)", async () => {
  const {prepareDocumentHtml} = await import("../lib/pdf-render.js");
  const html = '<html><head><style>@page{size:A4;margin:18mm}</style></head><body><div class="regulator-footer">Dr</div></body></html>';
  assert.match(prepareDocumentHtml(html, {signed:true}), /\.regulator-footer,\.document-footer\{display:none!important\}/);
  assert.doesNotMatch(prepareDocumentHtml(html), /\.document-footer\{display:none/);
});

test("rodapé da assinatura traz Médico e CRM logo após o nome", async () => {
  const {signatureFooterHtml} = await import("../lib/pdf-render.js");
  const footer = signatureFooterHtml({signerName:"STENIO ANDRADE", crm:"Médico, CRM/RO 6.115", cpfMasked:"***.456.789-**", signedAt:"2026-12-20T19:00:00Z"});
  assert.match(footer, /STENIO ANDRADE &middot; Médico &middot; CRM\/RO 6\.115 &middot; CPF/);
});
