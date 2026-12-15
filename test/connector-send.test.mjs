import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

// Carrega o background do conector com um "chrome" de mentira e um fetch que registra as chamadas.
function loadConnector({cookie = "TOKEN123", soapResponse} = {}){
  const calls = [];
  const listeners = [];
  const noop = () => {};
  const chrome = {
    runtime:{onMessage:{addListener:fn => listeners.push(fn)}, onInstalled:{addListener:noop}, onStartup:{addListener:noop}, lastError:null, sendMessage:noop},
    alarms:{get:(n, cb) => cb && cb(null), create:noop, onAlarm:{addListener:noop}},
    tabs:{query:(q, cb) => cb && cb([]), sendMessage:noop, onUpdated:{addListener:noop}},
    scripting:{executeScript:noop},
    storage:{local:{get:(k, cb) => cb ? cb({}) : Promise.resolve({}), set:(v, cb) => cb ? cb() : Promise.resolve()}},
    action:{setBadgeText:noop, setBadgeBackgroundColor:noop, setTitle:noop},
    cookies:{get:(d, cb) => cb(cookie ? {value:cookie} : null)}
  };
  const fetch = async (url, options = {}) => {
    calls.push({url, options});
    if(String(url).includes("SendMsgRequest")){
      const body = soapResponse || {Body:{SendMsgResponse:{m:[{id:"999"}]}}};
      return {ok:!body.Body.Fault, status:body.Body.Fault ? 500 : 200, text:async () => JSON.stringify(body), headers:{get:() => null}};
    }
    if(String(url).includes("msgid")) return {ok:true, status:200, text:async () => JSON.stringify({m:[{id:"321"}]}), headers:{get:() => null}};
    return {ok:true, status:200, text:async () => '<script>window.csrfToken = "CSRF9";</script>', headers:{get:() => null}};
  };
  const ctx = {chrome, fetch, console, setTimeout, clearTimeout, TextDecoder, TextEncoder, URL, URLSearchParams, btoa, atob, Date, JSON, Promise};
  vm.runInNewContext(fs.readFileSync(new URL("../conector-hospub/background.js", import.meta.url), "utf8"), ctx);
  const send = payload => new Promise(resolve => {
    for(const fn of listeners){
      const r = fn({source:"scir-content", type:"EMAIL_SEND", payload}, {url:"https://scir-stn-cmt.vercel.app/"}, resolve);
      if(r === true) return;
    }
  });
  return {send, calls};
}

test("responder: envia pelo SendMsgRequest do webmail com o token da sessão e marca o original como respondido", async () => {
  const {send, calls} = loadConnector();
  const res = await send({mode:"reply", to:["Fulano <fulano@crue.ro.gov.br>"], cc:[], subject:"RE: Vaga UTI", body:"Ok, autorizado.", zimbraId:"123", messageId:"<abc@x>"});
  assert.equal(res.ok, true);
  assert.equal(res.result.sentId, "999");
  const call = calls.find(c => c.url.endsWith("/service/soap/SendMsgRequest"));
  assert.equal(call.url, "https://webmail.sesau.ro.gov.br/service/soap/SendMsgRequest");
  const body = JSON.parse(call.options.body);
  assert.equal(body.Header.context.authToken._content, "TOKEN123");
  const m = body.Body.SendMsgRequest.m;
  assert.deepEqual(m.e, [{t:"t", a:"fulano@crue.ro.gov.br"}]);
  assert.equal(m.su._content, "RE: Vaga UTI");
  assert.equal(m.origid, "123");
  assert.equal(m.rt, "r");
  assert.equal(m.irt._content, "<abc@x>");
  assert.equal(m.mp[0].content._content, "Ok, autorizado.");
  assert.equal(m.attach, undefined);
});

test("encaminhar: anexa o e-mail original e acha o id pelo Message-ID", async () => {
  const {send, calls} = loadConnector();
  const res = await send({mode:"forward", to:["a@b.com"], cc:["c@d.com"], subject:"ENC: x", body:"segue", messageId:"<m@x>", attachOriginal:true});
  assert.equal(res.ok, true);
  const m = JSON.parse(calls.find(c => c.url.includes("SendMsgRequest")).options.body).Body.SendMsgRequest.m;
  assert.equal(m.origid, "321");
  assert.equal(m.rt, "w");
  assert.deepEqual(m.attach, {m:[{id:"321"}]});
  assert.deepEqual(m.e, [{t:"t", a:"a@b.com"}, {t:"c", a:"c@d.com"}]);
});

test("sem cookie legível usa o token CSRF da página do webmail", async () => {
  const {send, calls} = loadConnector({cookie:""});
  const res = await send({mode:"reply", to:["a@b.com"], subject:"RE: x", body:"y", zimbraId:"5"});
  assert.equal(res.ok, true);
  const call = calls.find(c => c.url.includes("SendMsgRequest"));
  assert.equal(call.options.headers["X-Zimbra-Csrf-Token"], "CSRF9");
  assert.equal(JSON.parse(call.options.body).Header.context.csrfToken, "CSRF9");
});

test("recusa destinatário inválido, sem destinatário, e mostra o motivo quando o webmail recusa", async () => {
  let {send} = loadConnector();
  assert.match((await send({mode:"reply", to:["não é email"], subject:"x", body:"y", zimbraId:"5"})).error, /inválido/);
  assert.match((await send({mode:"reply", to:[], subject:"x", body:"y", zimbraId:"5"})).error, /destinatário/);
  ({send} = loadConnector({soapResponse:{Body:{Fault:{Reason:{Text:"mail.SEND_FAILURE"}}}}}));
  const res = await send({mode:"reply", to:["a@b.com"], subject:"x", body:"y", zimbraId:"5"});
  assert.equal(res.ok, false);
  assert.match(res.error, /recusou o envio: mail\.SEND_FAILURE/);
});
