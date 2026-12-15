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
    settings:() => ({configured, phone:"+5569999999999", apikey:"k"}),
    telegram:() => ({configured:false})
  });
  return {handler, sentTexts, get stored(){ return stored; }};
}
async function relay(handler, messages, token=relayToken()){
  const r = res();
  await handler({method:"POST",url:"/api/whatsapp-relay",headers:{"x-scir-relay-token":token},body:{messages}},r);
  return {status:r.statusCode, body:JSON.parse(r.body)};
}
const open = {id:"s1",status:"EM ANDAMENTO",startedAt:"2026-12-14T11:00:00Z"};

test("resumo traz remetente, destinatário, assunto, prévia e anexos", async () => {
  const {composeEmailSummary, planWhatsappMessages} = await import("../lib/whatsapp.js");
  const text = composeEmailSummary({sender:"UTI CEREL CEREL <uticerel4@gmail.com>", to:["NIR CEMETRON <nir@sesau.ro.gov.br>"], subject:"Re: vaga UTI", preview:"Segue a vaga liberada para o leito 4.", attachments:["laudo.pdf","exames.jpg"], receivedAt:"2026-12-14T18:52:00Z"});
  assert.match(text,/Novo e-mail no NIR\* · 14h52/);
  assert.match(text,/\*De:\* UTI CEREL CEREL/);
  assert.match(text,/\*Para:\* NIR CEMETRON/);
  assert.match(text,/\*Assunto:\* Re: vaga UTI/);
  assert.match(text,/leito 4/);
  assert.match(text,/Anexos \(2\):\* laudo\.pdf, exames\.jpg/);
  assert.doesNotMatch(text,/gmail/);
  const long = composeEmailSummary({sender:"A",subject:"x",preview:"palavra ".repeat(200),receivedAt:"2026-12-14T12:00:00Z"});
  assert.ok(long.length < 800);
  assert.equal(senderLabel("crue@sesau.ro.gov.br"),"crue@sesau.ro.gov.br");
  const many = Array.from({length:7},(_,i) => ({sender:`S${i} <s@x>`,subject:`Assunto ${i}`,receivedAt:"2026-12-14T12:00:00Z"}));
  const plan = planWhatsappMessages(many);
  assert.equal(plan.length,6);
  assert.match(plan[5],/2 novos e-mails no NIR\*\n• S5: Assunto 5\n• S6: Assunto 6/);
  assert.match(composeWhatsappText([many[0],many[1]]),/2 novos e-mails/);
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
  const other = createWhatsappRelayHandler({authorize:() => ({username:"Renata.moreno",primary:false}), settings:() => ({configured:true}), telegram:() => ({configured:false})});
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

test("Telegram: com token, avisa pelo bot (acha o chat pelo /start) e não usa o WhatsApp", async () => {
  const {toTelegramHtml, discoverTelegramChat, telegramSettings} = await import("../lib/telegram.js");
  assert.equal(toTelegramHtml("*De:* A <b@c>"), "<b>De:</b> A &lt;b@c&gt;");
  assert.equal(telegramSettings({TELEGRAM_BOT_TOKEN:"123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ"}).configured, true);
  assert.equal(telegramSettings({}).configured, false);
  const fakeFetch = async () => ({ok:true, json:async () => ({ok:true, result:[{message:{chat:{id:777, type:"private", first_name:"Stênio"}, text:"/start"}}]})});
  assert.deepEqual(await discoverTelegramChat("t", {fetchImpl:fakeFetch}), {chatId:"777", name:"Stênio"});

  const tgSent = [], waSent = []; let stored = {};
  const handler = createWhatsappRelayHandler({
    authorize:() => ({username:"stenio",primary:true}),
    readPrimaryState:async () => ({state:{shift:open}}),
    readControl:async () => stored, writeControl:async s => { stored = s; },
    send:async text => { waSent.push(text); },
    settings:() => ({configured:false}),
    telegram:() => ({configured:true, token:"123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ", chatId:""}),
    discoverTg:async () => ({chatId:"777", name:"Stênio"}),
    sendTg:async (text, {chatId}) => { tgSent.push({text, chatId}); }
  });
  const out = await relay(handler, [{id:"m1", sender:"CRUE <c@x>", subject:"Vaga", receivedAt:"2026-12-14T12:00:00Z"}]);
  assert.equal(out.status, 200);
  assert.equal(tgSent.length, 1);
  assert.equal(tgSent[0].chatId, "777");
  assert.equal(waSent.length, 0);
  assert.equal(stored.telegramChatId, "777");
  const r = res();
  await handler({method:"GET", url:"/api/whatsapp-relay?config=1", headers:{}}, r);
  const cfg = JSON.parse(r.body);
  assert.equal(cfg.channel, "telegram");
  assert.equal(cfg.telegramLinked, true);
  assert.equal(JSON.stringify(cfg).includes("ABCDEFGHIJ"), false, "o token do bot nunca vai para o navegador");
});

test("anexos no Telegram: só de e-mail já avisado, uma vez, cada anexo como documento", async () => {
  const {attachmentsFromRaw} = await import("../lib/telegram.js");
  const pdf = Buffer.from("%PDF-1.4 laudo");
  const eml = ["From: CRUE <c@x>","To: nir@x","Subject: Laudo do paciente","MIME-Version: 1.0","Content-Type: multipart/mixed; boundary=BB","",
    "--BB","Content-Type: text/plain; charset=utf-8","","Segue.","--BB","Content-Type: application/pdf; name=laudo.pdf","Content-Disposition: attachment; filename=laudo.pdf","Content-Transfer-Encoding: base64","",pdf.toString("base64"),"--BB--",""].join("\r\n");
  const parsed = await attachmentsFromRaw(new Uint8Array(Buffer.from(eml)));
  assert.equal(parsed.attachments.length, 1);
  assert.equal(parsed.attachments[0].filename, "laudo.pdf");
  assert.equal(Buffer.from(parsed.attachments[0].bytes).toString(), "%PDF-1.4 laudo");

  const docs = []; let stored = {sent:["<m1@x>"], telegramChatId:"777"};
  const handler = createWhatsappRelayHandler({
    readControl:async () => stored, writeControl:async s => { stored = s; },
    telegram:() => ({configured:true, token:"123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ", chatId:""}),
    sendTg:async () => {}, discoverTg:async () => null,
    sendTgDocument:async doc => { docs.push(doc); }
  });
  const post = async body => { const r = res(); await handler({method:"POST", url:"/api/whatsapp-relay?attachments=1", headers:{"x-scir-relay-token":relayToken()}, body}, r); return JSON.parse(r.body); };
  const raw = Buffer.from(eml).toString("base64");
  assert.equal((await post({id:"<outro@x>", raw})).reason, "not_notified", "e-mail que não foi avisado não manda anexo");
  const ok = await post({id:"<m1@x>", raw});
  assert.equal(ok.sent, 1);
  assert.equal(docs[0].chatId, "777");
  assert.equal(docs[0].filename, "laudo.pdf");
  assert.match(docs[0].caption, /Laudo do paciente/);
  assert.equal((await post({id:"<m1@x>", raw})).reason, "already_sent");
  const r = res();
  await handler({method:"POST", url:"/api/whatsapp-relay?attachments=1", headers:{"x-scir-relay-token":"errado"}, body:{id:"<m1@x>", raw}}, r);
  assert.equal(r.statusCode, 401);
});
