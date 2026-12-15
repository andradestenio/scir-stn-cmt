import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {describeZimbraError} from '../lib/zimbra-errors.js';
import {listInboxMessages} from '../lib/zimbra.js';
import {readEmailByUid} from '../lib/email-content.js';
import {createEmailMessageHandler} from '../api/email-message.js';

const root = new URL('../', import.meta.url);
function response(){return {headers:{},setHeader(k,v){this.headers[k]=v},end(body){this.body=body}};}
const source = Buffer.from('From: Origem <demo@example.invalid>\r\nTo: NIR <nir@example.invalid>\r\nSubject: Vaga UTI\r\nMessage-ID: <a@demo.invalid>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nTexto da regulação\r\n');

test('erros do Zimbra viram mensagens claras e não confundem rede com senha', () => {
  assert.equal(describeZimbraError(Object.assign(new Error('connect ETIMEDOUT'),{code:'ETIMEDOUT'})).code,'network');
  assert.equal(describeZimbraError(Object.assign(new Error('x'),{code:'ECONNREFUSED'})).code,'network');
  assert.equal(describeZimbraError(Object.assign(new Error('Socket timeout'),{})).code,'network');
  assert.equal(describeZimbraError(Object.assign(new Error('getaddrinfo ENOTFOUND'),{code:'ENOTFOUND'})).code,'dns');
  assert.equal(describeZimbraError(Object.assign(new Error('unable to verify the first certificate'),{code:'UNABLE_TO_VERIFY_LEAF_SIGNATURE'})).code,'tls');
  const auth = describeZimbraError(Object.assign(new Error('Command failed'),{authenticationFailed:true}));
  assert.equal(auth.code,'auth');
  assert.notEqual(auth.status,401, 'erro de senha do Zimbra não pode encerrar a sessão do SCIR');
  assert.equal(describeZimbraError(new Error('???')).code,'unknown');
});

test('lista a caixa de entrada em modo leitura e sempre fecha a conexão', async () => {
  const calls = [];
  const client = {usable:true, async *fetch(range, query){
    calls.push({range, query});
    yield {uid:10, size:900, flags:new Set(['\\Seen']), internalDate:'2026-12-14T10:00:00Z',
      envelope:{messageId:'<a@x>', subject:'Antigo', from:[{name:'CRUE', address:'crue@x'}]}, bodyStructure:{childNodes:[]}};
    yield {uid:11, size:2000, flags:new Set(), internalDate:'2026-12-14T12:00:00Z',
      envelope:{messageId:'<b@x>', subject:'Novo', from:[{address:'cerel@x'}]}, bodyStructure:{childNodes:[{disposition:'attachment'}]}};
  }, logout:async()=>calls.push('logout')};
  const result = await listInboxMessages({getIntegration:async()=>({password_ciphertext:'c'}), decrypt:()=> 'p',
    connect:async()=>({client, mailbox:{exists:100, uidValidity:5n}})});
  assert.equal(calls[0].range,'61:*');
  assert.equal(result.messages[0].subject,'Novo');
  assert.equal(result.messages[0].unread,true);
  assert.equal(result.messages[0].hasAttachments,true);
  assert.equal(result.messages[1].unread,false);
  assert.equal(result.messages[0].uidValidity,'5');
  assert.equal(calls.at(-1),'logout');
});

test('abre e-mail da caixa pelo UID e recusa UIDVALIDITY diferente', async () => {
  const client = {usable:true, fetchOne:async(uid,query)=> query.source ? {source} :
    {uid, size:source.length, envelope:{messageId:'<a@demo.invalid>', subject:'Vaga UTI'}, internalDate:'2026-12-14T12:00:00Z'},
    logout:async()=>{}};
  const deps = {getIntegration:async()=>({password_ciphertext:'c'}), decrypt:()=> 'p', connect:async()=>({client, mailbox:{uidValidity:5n}})};
  const result = await readEmailByUid(11,'5',deps);
  assert.equal(result.detail.subject,'Vaga UTI');
  assert.match(result.detail.text,/Texto da regulação/);
  await assert.rejects(readEmailByUid(11,'6',deps), e => e.status === 409);
});

test('rota encaminha listagem, leitura por UID e devolve o motivo real da falha', async () => {
  const seen = [];
  const handler = createEmailMessageHandler({authorize:()=>true,
    list:async()=>{seen.push('list');return {source:'server',messages:[]};},
    readByUid:async(uid,validity)=>{seen.push([uid,validity]);return {detail:{subject:'ok',attachments:[]},attachments:[]};},
    read:async()=>{throw Object.assign(new Error('connect ETIMEDOUT'),{code:'ETIMEDOUT'});}});
  let res = response(); await handler({method:'GET',url:'/api/email-message?list=inbox'},res);
  assert.equal(res.statusCode,200);
  res = response(); await handler({method:'GET',url:'/api/email-message?uid=11&uidValidity=5'},res);
  assert.equal(JSON.parse(res.body).subject,'ok');
  assert.deepEqual(seen,['list',[11,'5']]);
  res = response(); await handler({method:'GET',url:'/api/email-message?eventKey=%3Ca%40x%3E'},res);
  assert.equal(res.statusCode,504);
  assert.equal(JSON.parse(res.body).code,'network');
  res = response(); await handler({method:'GET',url:'/api/email-message?uid=abc&uidValidity=5'},res);
  assert.equal(res.statusCode,400);
});

test('funções da Vercel rodam em São Paulo e o limite de 12 funções é respeitado', () => {
  const config = JSON.parse(fs.readFileSync(new URL('vercel.json',root),'utf8'));
  assert.deepEqual(config.regions,['gru1']);
  const count = dir => fs.readdirSync(new URL(dir,root),{withFileTypes:true}).reduce((n,e)=> n + (e.isDirectory() ? count(`${dir}${e.name}/`) : e.name.endsWith('.js') ? 1 : 0),0);
  assert.ok(count('api/') <= 12);
});

test('caixa de entrada e leitura pelo conector estão integradas à interface', () => {
  const html = fs.readFileSync(new URL('index.html',root),'utf8');
  assert.match(html,/<button data-view="caixaEntrada">/);
  assert.match(html,/<section id="caixaEntrada" class="view hidden">/);
  assert.match(html,/assets\/vendor\/scir-mail-vendor\.js/);
  assert.match(html,/assets\/email-inbox\.js/);
  assert.match(html,/message\.type === "EMAIL_RESPONSE"\) return;/);
  const background = fs.readFileSync(new URL('conector-hospub/background.js',root),'utf8');
  assert.match(background,/auth=co/);
  const zimbra = background.slice(background.indexOf('async function zimbraFetch'), background.indexOf('async function zimbraJson'));
  assert.doesNotMatch(zimbra,/method:/, 'o acesso ao webmail é sempre leitura (GET)');
  assert.equal((background.match(/method:\s*"(POST|PUT|DELETE)"/g) || []).length, 5, 'envios: o aviso ao SCIR, a resposta e o anexo pedidos pelo plantonista (fora e dentro da aba do webmail)');
  const send = background.slice(background.indexOf('async function sendWebmailMessage'), background.indexOf('chrome.runtime.onMessage.addListener((message,sender,sendResponse)'));
  assert.match(send,/\/service\/soap\/SendMsgRequest/, 'a resposta só usa o envio de mensagem do Zimbra');
  assert.doesNotMatch(send,/MsgActionRequest|ItemActionRequest|delete|move/i, 'o conector não apaga nem move e-mails');
  assert.match(background,/message\.type === "EMAIL_SEND" \? sendWebmailMessage/);
  assert.match(background,/fetch\(`\$\{SCIR_RELAY_URL\}\$\{query\}`, \{\n      method:"POST"/);
  const relayPayload = background.slice(background.indexOf('await postToRelay(relayToken, {\n      webmailOk:true'), background.indexOf('}finally{', background.indexOf('await postToRelay(relayToken, {\n      webmailOk:true')));
  assert.match(background,/subject:message\.subject,\n\s+preview:message\.preview/, 'o aviso leva assunto e prévia para o resumo');
  const watch = background.slice(background.indexOf('async function attachmentNames'), background.indexOf('chrome.alarms.onAlarm'));
  // Anexos (1.6): só vão ao SCIR depois que o aviso do e-mail foi aceito, e pelo endereço próprio.
  assert.match(watch,/if\(result\?\.sent > 0\)\{[\s\S]*?"\?attachments=1"/, 'anexos só depois do aviso do e-mail');
  assert.match(background,/sender\.url\.startsWith\("https:\/\/scir-stn-cmt\.vercel\.app\/"\)/);
});

test('diagnóstico aponta o passo que falhou, testa o webmail HTTPS e não expõe a senha', async () => {
  const {diagnoseZimbra} = await import('../lib/zimbra-diagnostics.js');
  const env = {SUPABASE_URL:'u', SUPABASE_SECRET_KEY:'k', SESSION_SECRET:'s', VERCEL_REGION:'gru1'};
  const base = {env, getIntegration:async()=>({password_ciphertext:'c'}), decrypt:()=> 'senha-secreta',
    lookup:async()=>({address:'200.1.2.3'}), tcp:async()=> 'aberta', login:async()=> 'tok', listHttps:async()=> [{},{}]};
  const tlsBlocked = await diagnoseZimbra({...base,
    tlsCheck:async()=>{throw Object.assign(new Error('handshake TLS sem resposta'),{code:'ETIMEDOUT'});},
    connect:async()=>{throw new Error('não deveria chegar aqui');}});
  assert.equal(tlsBlocked.ok,true, 'HTTPS funcionando compensa o IMAP bloqueado');
  assert.match(tlsBlocked.summary,/webmail \(HTTPS\)/);
  assert.equal(tlsBlocked.steps.find(s=>s.name.startsWith('Login IMAP')).ok,null);
  assert.match(tlsBlocked.steps.at(-1).detail,/2 mensagens/);
  assert.doesNotMatch(JSON.stringify(tlsBlocked),/senha-secreta/);
  const allBlocked = await diagnoseZimbra({...base, tlsCheck:async()=> 'ok',
    connect:async()=>{throw Object.assign(new Error('Command failed'),{authenticationFailed:true});},
    login:async()=>{throw Object.assign(new Error('AUTHENTICATIONFAILED (webmail)'),{authenticationFailed:true});}});
  assert.equal(allBlocked.ok,false);
  assert.match(allBlocked.steps.find(s=>s.name.startsWith('Login IMAP')).detail,/recusou a senha/);
  assert.match(allBlocked.steps.find(s=>s.name.endsWith('login')).detail,/senha recusada/);
  const good = await diagnoseZimbra({...base, tlsCheck:async()=> 'ok', connect:async()=>({client:{usable:false}, mailbox:{exists:12}})});
  assert.equal(good.ok,true);
  assert.match(good.summary,/IMAP/);
  assert.match(good.steps[0].detail,/mailparser ok; sanitize-html ok/);
  const missing = await diagnoseZimbra({...base, env:{}});
  assert.match(missing.steps.find(s=>s.name==='Configuração do servidor').detail,/SUPABASE_URL/);
});

test('caixa de entrada usa o webmail HTTPS quando o IMAP está bloqueado', async () => {
  const zimbra = await import('../lib/zimbra.js');
  zimbra.resetTransportState();
  let imapCalls = 0;
  const deps = {getIntegration:async()=>({password_ciphertext:'c'}), decrypt:()=> 'p',
    connect:async()=>{imapCalls++; throw Object.assign(new Error('Failed to establish connection in required time'),{code:'CONNECT_TIMEOUT'});},
    login:async()=> 'tok', listHttps:async()=> [{zimbraId:'9', subject:'Vaga', receivedAt:'2026-12-14T12:00:00Z'}]};
  const first = await zimbra.listInboxMessages(deps);
  assert.equal(first.transport,'https');
  assert.equal(first.messages[0].zimbraId,'9');
  await zimbra.listInboxMessages(deps);
  assert.equal(imapCalls,1,'depois de bloqueado, não espera o IMAP de novo por 10 minutos');
  zimbra.resetTransportState();
  await assert.rejects(zimbra.listInboxMessages({...deps, connect:async()=>{throw Object.assign(new Error('x'),{authenticationFailed:true});}}),
    e => e.authenticationFailed, 'senha errada não aciona o desvio para HTTPS');
});

test('cliente HTTPS do webmail autentica por SOAP e lê a caixa sem alterar nada', async () => {
  const https = await import('../lib/zimbra-https.js');
  https.resetHttpsSession();
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({url, method:init.method, cookie:init.headers.Cookie});
    if(url.endsWith('/service/soap/AuthRequest')) return new Response(JSON.stringify({Body:{AuthResponse:{authToken:[{_content:'TOKEN'}]}}}),{status:200});
    if(url.includes('/inbox?fmt=json')) return new Response(JSON.stringify({m:[{id:'5', d:1765713600000, su:'Vaga UTI', f:'ua', e:[{t:'f', a:'crue@x.br', p:'CRUE'}]}]}),{status:200});
    return new Response('From: a@x\r\nSubject: t\r\n\r\nok',{status:200});
  };
  const token = await https.httpsLogin('nr@x', 'p', {fetchImpl});
  assert.equal(token,'TOKEN');
  const list = await https.httpsListInbox(token, {fetchImpl});
  assert.deepEqual([list[0].zimbraId, list[0].from, list[0].unread, list[0].hasAttachments],['5','CRUE <crue@x.br>',true,true]);
  const raw = await https.httpsRawMessage(token, '5', 1000, {fetchImpl});
  assert.match(raw.toString(),/Subject: t/);
  assert.ok(calls.slice(1).every(c => c.method === 'GET' && c.cookie === 'ZM_AUTH_TOKEN=TOKEN'));
  https.resetHttpsSession();
  const fault = async () => new Response(JSON.stringify({Body:{Fault:{Detail:{Error:{Code:'account.AUTH_FAILED'}}}}}),{status:500});
  await assert.rejects(https.httpsLogin('nr@x','errada',{fetchImpl:fault}), e => e.authenticationFailed);
});

test('falha assíncrona inesperada vira resposta JSON com o motivo, nunca 500 vazio', async () => {
  const handler = createEmailMessageHandler({authorize:()=>true,
    list:()=> new Promise(()=>{ setTimeout(()=>{ throw Object.assign(new Error('socket hang up'),{code:'ECONNRESET'}); },5); })});
  const res = response();
  const listeners = process.listeners('uncaughtException');
  process.removeAllListeners('uncaughtException'); // evita que o runner de testes trate o erro
  handler({method:'GET',url:'/api/email-message?list=inbox'},res);
  await new Promise(r=>setTimeout(r,50));
  listeners.forEach(l=>process.on('uncaughtException',l));
  assert.equal(res.statusCode,500);
  assert.match(JSON.parse(res.body).error,/ECONNRESET socket hang up/);
});

test('postal-mime decodifica e-mail com acentos e anexo no formato do leitor', async () => {
  const {default:PostalMime} = await import('postal-mime');
  const raw = Buffer.from('From: CRUE <crue@x.br>\r\nSubject: =?UTF-8?B?'+Buffer.from('Regulação').toString('base64')+'?=\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nSolicitação\r\n--b\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename=laudo.pdf\r\nContent-Transfer-Encoding: base64\r\n\r\nJVBERi0xLjQ=\r\n--b--\r\n');
  const parsed = await PostalMime.parse(raw,{attachmentEncoding:'arraybuffer'});
  assert.equal(parsed.subject,'Regulação');
  assert.match(parsed.text,/Solicitação/);
  assert.equal(Buffer.from(new Uint8Array(parsed.attachments[0].content)).toString(),'%PDF-1.4');
});

test('e-mail vira registro vinculado e e-mails sem resposta geram alerta e tempo médio', () => {
  const html = fs.readFileSync(new URL('index.html',root),'utf8');
  assert.match(html,/window\.scirCreateRecordFromEmail = function/);
  assert.match(html,/data-email-create-record=/);
  assert.match(html,/sourceEmail: pendingRecordEmailLink/);
  assert.match(html,/id="recordEmailLinkNotice"/);
  assert.match(html,/updateSingleEmailStatus\(linkedEmail\.eventKey, "read"\)/);
  assert.match(html,/const EMAIL_OVERDUE_MINUTES = 30;/);
  assert.match(html,/setInterval\(checkOverdueEmails, 60 \* 1000\)/);
  assert.match(html,/averageResponseMinutes:averageEmailHandledMinutes\(items\)/);
  assert.match(html,/id="shiftEmailAverageTime"/);
  const reader = fs.readFileSync(new URL('assets/email-reader.js',root),'utf8');
  assert.match(reader,/data-reader-create-record/);
  assert.match(reader,/data-email-target/);
});

test('publicação protegida por testes e Node fixo', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('package.json',root),'utf8'));
  assert.equal(pkg.engines.node,'22.x');
  assert.equal(pkg.dependencies['sanitize-html'],'2.17.0');
  const config = JSON.parse(fs.readFileSync(new URL('vercel.json',root),'utf8'));
  assert.match(config.ignoreCommand,/npm test/);
  assert.ok(config.ignoreCommand.length <= 256, 'a Vercel limita o ignoreCommand a 256 caracteres');
  assert.ok(fs.existsSync(new URL('.github/workflows/testes.yml',root)));
});
