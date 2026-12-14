import test from "node:test";
import assert from "node:assert/strict";
process.env.SESSION_SECRET = "segredo-de-sessao-com-mais-de-32-caracteres";
const {composeWhatsappText, senderLabel, selectMessagesToNotify, relayToken, relayTokenMatches, sendWhatsapp} = await import("../lib/whatsapp.js");
const {createWhatsappRelayHandler} = await import("../api/whatsapp-relay.js");

function res(){ return {statusCode:0,headers:{},body:"",setHeader(n,v){this.headers[n]=v},end(b){this.body=b||""}}; }
function setup({shift, configured=true, control={}}={}){
  const sentTexts = []; let stored = {...control};
  const handler = createWhatsappRelayHandler({
    authorize:() => ({username:"stenio",primary:true}),
    readPrimaryState:async () => ({state:{shift}}),
    readControl:async () => stored,
    writeControl:async s => { stored = s; },
    send:async text => { sentTexts.push(text); },
    settings:() => ({configured, phone:"+5569999999999", apikey:"k"})
  });
  return {handler, sentTexts, get stored(){ return stored; }};
}
async function relay(handler, messages, token=relayToken()){
  const r = res();
  await handler({method:"POST",url:"/api/whatsapp-relay",headers:{"x-scir-relay-token":token},body:{messages}},r);
  return {status:r.statusCode, body:JSON.parse(r.body)};
}
const open = {id:"s1",status:"EM ANDAMENTO",startedAt:"2026-12-14T11:00:00Z"};

test("mensagem traz só o remetente e o horário, nunca o assunto", () => {
  const text = composeWhatsappText([{sender:"UTI CEREL CEREL <uticerel4@gmail.com>", subject:"Re: MANOEL MESSIAS", receivedAt:"2026-12-14T18:52:00Z"}]);
  assert.match(text,/Novo e-mail de UTI CEREL CEREL às 14h52/);
  assert.doesNotMatch(text,/MANOEL|gmail/);
  assert.equal(senderLabel("crue@sesau.ro.gov.br"),"crue@sesau.ro.gov.br");
  assert.match(composeWhatsappText([{sender:"A <a@x>",receivedAt:"2026-12-14T12:00:00Z"},{sender:"B <b@x>",receivedAt:"2026-12-14T12:01:00Z"}]),/2 novos e-mails \(de: A, B\)/);
});

test("só avisa com plantão aberto, só depois do início e sem repetir", async () => {
  assert.equal(selectMessagesToNotify([{id:"1",receivedAt:"2026-12-14T12:00:00Z"}],{shift:null}).reason,"no_open_shift");
  assert.equal(selectMessagesToNotify([{id:"1",receivedAt:"2026-12-14T12:00:00Z"}],{shift:{...open,status:"ENCERRADO"}}).reason,"no_open_shift");
  const r = selectMessagesToNotify([{id:"antes",receivedAt:"2026-12-14T10:59:00Z"},{id:"depois",receivedAt:"2026-12-14T11:05:00Z"},{id:"ja",receivedAt:"2026-12-14T11:06:00Z"}],{shift:open,alreadySent:["ja"]});
  assert.deepEqual(r.selected.map(m => m.id),["depois"]);
  const ctx = setup({shift:open});
  const msgs = [{id:"m1",sender:"CRUE <c@x>",receivedAt:"2026-12-14T12:00:00Z"}];
  assert.equal((await relay(ctx.handler,msgs)).body.sent,1);
  assert.equal((await relay(ctx.handler,msgs)).body.sent,0,"o mesmo e-mail não é avisado duas vezes");
  assert.equal(ctx.sentTexts.length,1);
  const closed = setup({shift:{...open,status:"ENCERRADO"}});
  assert.equal((await relay(closed.handler,msgs)).body.reason,"no_open_shift");
  assert.equal(closed.sentTexts.length,0);
});

test("conector precisa do token; só o principal vê o token e testa", async () => {
  assert.ok(relayTokenMatches(relayToken()));
  assert.equal(relayTokenMatches("errado"),false);
  const ctx = setup({shift:open});
  assert.equal((await relay(ctx.handler,[{id:"x",receivedAt:"2026-12-14T12:00:00Z"}],"errado")).status,401);
  const other = createWhatsappRelayHandler({authorize:() => ({username:"Renata.moreno",primary:false}), settings:() => ({configured:true})});
  const r = res(); await other({method:"GET",url:"/api/whatsapp-relay?config=1",headers:{}},r);
  assert.equal(r.statusCode,403);
  const r2 = res(); await ctx.handler({method:"GET",url:"/api/whatsapp-relay?config=1",headers:{}},r2);
  assert.equal(JSON.parse(r2.body).token, relayToken());
  assert.doesNotMatch(r2.body,/"apikey"|"k"/, "a chave do CallMeBot nunca sai do servidor");
});

test("sinal de vida do conector sem e-mails não envia nada", async () => {
  const ctx = setup({shift:open});
  const out = await relay(ctx.handler,[]);
  assert.equal(out.body.reason,"heartbeat");
  assert.ok(ctx.stored.lastPollAt);
  assert.equal(ctx.sentTexts.length,0);
});

test("envio pelo CallMeBot monta a URL e reconhece recusa", async () => {
  let called = "";
  await sendWhatsapp("Olá", {settings:{configured:true,phone:"+5569999999999",apikey:"123"}, fetchImpl:async url => { called = url; return new Response("Message queued. You will receive it in a few seconds.",{status:200}); }});
  assert.match(called,/^https:\/\/api\.callmebot\.com\/whatsapp\.php\?phone=%2B5569999999999&text=Ol%C3%A1&apikey=123$/);
  await assert.rejects(sendWhatsapp("x",{settings:{configured:true,phone:"+55",apikey:"1"}, fetchImpl:async () => new Response("APIKey is invalid",{status:200})}), e => e.code === "provider");
});
