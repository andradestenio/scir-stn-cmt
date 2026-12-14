const HOSPUB_URL = "https://cemetron-hospub.sesau.ro.gov.br/*";
const SCIR_URL = "https://scir-stn-cmt.vercel.app/*";

function sendToScir(message){
  chrome.tabs.query({url:SCIR_URL}, tabs => {
    tabs.forEach(tab => {
      if(!tab.id) return;
      chrome.tabs.sendMessage(tab.id,{target:"scir-content",...message},() => void chrome.runtime.lastError);
    });
  });
}

function queryTabs(queryInfo){
  return new Promise(resolve => chrome.tabs.query(queryInfo,tabs => resolve(tabs || [])));
}

function executeScript(details){
  return new Promise((resolve,reject) => {
    chrome.scripting.executeScript(details,results => {
      const error = chrome.runtime.lastError;
      if(error){
        reject(new Error(error.message));
        return;
      }
      resolve(results || []);
    });
  });
}

function sendTabMessage(tabId,message,options={}){
  return new Promise((resolve,reject) => {
    chrome.tabs.sendMessage(tabId,message,options,response => {
      const error = chrome.runtime.lastError;
      if(error){
        reject(new Error(error.message));
        return;
      }
      resolve(response);
    });
  });
}

function inspectHospubDocument(){
  const normalize = value => String(value || "")
    .replace(/\s+/g," ")
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g,"")
    .toUpperCase();
  const clinicSelect = [...document.querySelectorAll("select")].find(select => {
    const labels = [...select.options].map(option => normalize(option.textContent));
    return labels.includes("ISOLAMENTO")
      && labels.includes("MASCULINA 1")
      && labels.some(label => label.startsWith("PA/"));
  });
  return {hasClinicSelect:Boolean(clinicSelect),href:location.href};
}

async function inspectHospubTab(tab){
  try{
    const frames = await executeScript({
      target:{tabId:tab.id,allFrames:true},
      func:inspectHospubDocument
    });
    const clinicFrame = frames.find(frame => frame.result?.hasClinicSelect);
    const topFrame = frames.find(frame => frame.frameId === 0) || frames[0];
    return {
      tab,
      frameId:clinicFrame?.frameId ?? topFrame?.frameId ?? 0,
      hasClinicSelect:Boolean(clinicFrame)
    };
  }catch(error){
    return {tab,error};
  }
}

async function activateHospubConnector(tabId,frameId){
  await executeScript({
    target:{tabId,frameIds:[frameId]},
    files:["content-hospub.js"]
  });
}

function friendlyActivationError(error){
  const detail = String(error?.message || "");
  if(/cannot access|permission|extensions gallery|not allowed/i.test(detail)){
    return "No Chrome, permita que o conector acesse o site do Hospub";
  }
  if(/receiving end does not exist|could not establish connection/i.test(detail)){
    return "Não foi possível ativar o conector na página do Hospub";
  }
  return "Falha ao ativar o conector do Hospub — recarregue a extensão";
}

async function requestHospubScan(message){
  try{
    const tabs = (await queryTabs({url:HOSPUB_URL})).filter(tab => tab.id);
    if(!tabs.length){
      sendToScir({
        type:"SCAN_STATUS",
        status:"error",
        requestId:message.requestId,
        message:"Abra e autentique o Visual Hospub em outra aba"
      });
      return;
    }

    const inspections = [];
    for(const tab of tabs) inspections.push(await inspectHospubTab(tab));
    const target = inspections.find(item => item.hasClinicSelect)
      || inspections.find(item => !item.error);
    if(!target){
      throw inspections[0]?.error || new Error("A página do Hospub não pôde ser acessada.");
    }

    await activateHospubConnector(target.tab.id,target.frameId);
    await sendTabMessage(target.tab.id,{
      target:"hospub-content",
      type:"START_SCAN",
      requestId:message.requestId
    },{frameId:target.frameId});
  }catch(error){
    sendToScir({
      type:"SCAN_STATUS",
      status:"error",
      requestId:message.requestId,
      message:friendlyActivationError(error)
    });
  }
}

chrome.runtime.onMessage.addListener((message,_sender,sendResponse) => {
  if(!message || typeof message !== "object") return;
  if(message.source === "scir-content" && message.type === "HOSPUB_SCAN_REQUEST"){
    requestHospubScan(message).finally(() => sendResponse({accepted:true}));
    return true;
  }
  if(message.source === "hospub-content" && ["SCAN_STATUS","CENSUS_RESULT"].includes(message.type)){
    sendToScir(message);
    sendResponse({accepted:true});
  }
});

// ───────────── Leitura de e-mail pelo navegador (versão 1.1) ─────────────
// Usa a sessão do webmail já aberta neste Chrome (cookie ZM_AUTH_TOKEN).
// Somente leitura: nunca marca como lida, move, exclui ou envia mensagens.
const ZIMBRA_ORIGIN = "https://webmail.sesau.ro.gov.br";
const EMAIL_MAX_BYTES = 25 * 1024 * 1024;
const EMAIL_LIST_LIMIT = 40;

class WebmailError extends Error{
  constructor(code,message){super(message);this.code = code;}
}

async function zimbraFetch(path){
  let response;
  try{
    response = await fetch(`${ZIMBRA_ORIGIN}${path}`,{credentials:"include",cache:"no-store",redirect:"follow"});
  }catch{
    throw new WebmailError("network","Este computador não alcançou o webmail. Confira a rede/VPN da SESAU.");
  }
  if(response.status === 401 || response.status === 403){
    throw new WebmailError("login","Entre no webmail (webmail.sesau.ro.gov.br) em outra aba deste Chrome e tente de novo.");
  }
  if(response.status === 404) throw new WebmailError("not_found","Mensagem não encontrada no webmail. Ela pode ter sido movida ou excluída.");
  if(!response.ok) throw new WebmailError("http",`O webmail respondeu com erro ${response.status}.`);
  return response;
}

async function zimbraJson(path){
  const response = await zimbraFetch(path);
  const text = await response.text();
  if(!text.trim()) return {};
  try{return JSON.parse(text);}
  catch{throw new WebmailError("login","Entre no webmail (webmail.sesau.ro.gov.br) em outra aba deste Chrome e tente de novo.");}
}

function summarizeZimbraMessage(m){
  const from = (m.e || []).filter(e => e.t === "f").map(e => e.p ? `${e.p} <${e.a}>` : e.a).join(", ");
  const flags = String(m.f || "");
  return {
    zimbraId:String(m.id),
    messageId:m.mid ? String(m.mid) : "",
    from:from || "Remetente não identificado",
    subject:m.su || "Sem assunto",
    preview:String(m.fr || "").slice(0,200),
    receivedAt:new Date(Number(m.d) || Date.now()).toISOString(),
    size:Number(m.s || 0),
    unread:flags.includes("u"),
    hasAttachments:flags.includes("a")
  };
}

async function listWebmailInbox(){
  const data = await zimbraJson(`/service/home/~/inbox?fmt=json&auth=co&types=message&limit=${EMAIL_LIST_LIMIT}`);
  const messages = (data.m || []).map(summarizeZimbraMessage)
    .sort((a,b) => new Date(b.receivedAt) - new Date(a.receivedAt))
    .slice(0,EMAIL_LIST_LIMIT);
  return {source:"browser",messages};
}

async function findZimbraIdByMessageId(messageId){
  const clean = String(messageId || "").replace(/["\\\r\n]/g,"");
  if(!clean || clean.startsWith("zimbra:")) throw new WebmailError("not_found","Este aviso não tem identificador para busca no webmail. Use a Caixa de entrada.");
  const data = await zimbraJson(`/service/home/~/?fmt=json&auth=co&types=message&limit=2&query=${encodeURIComponent(`msgid:"${clean}"`)}`);
  const found = data.m || [];
  if(found.length !== 1) throw new WebmailError("not_found","A mensagem não foi localizada no webmail. Ela pode ter sido movida ou excluída.");
  return String(found[0].id);
}

function toBase64(buffer){
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for(let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i,i + 0x8000));
  return btoa(binary);
}

async function readWebmailRaw({zimbraId,messageId}){
  const id = /^\d{1,12}$/.test(String(zimbraId || "")) ? String(zimbraId) : await findZimbraIdByMessageId(messageId);
  const response = await zimbraFetch(`/service/home/~/?auth=co&id=${encodeURIComponent(id)}`);
  const declared = Number(response.headers.get("content-length") || 0);
  if(declared > EMAIL_MAX_BYTES) throw new WebmailError("too_large","Mensagem acima de 25 MB. Abra pelo webmail.");
  const buffer = await response.arrayBuffer();
  if(buffer.byteLength > EMAIL_MAX_BYTES) throw new WebmailError("too_large","Mensagem acima de 25 MB. Abra pelo webmail.");
  const head = new TextDecoder().decode(buffer.slice(0,400));
  if(/<html|<!doctype/i.test(head)) throw new WebmailError("login","Entre no webmail (webmail.sesau.ro.gov.br) em outra aba deste Chrome e tente de novo.");
  return {zimbraId:id,raw:toBase64(buffer)};
}

chrome.runtime.onMessage.addListener((message,sender,sendResponse) => {
  if(!message || message.source !== "scir-content" || !["EMAIL_LIST","EMAIL_RAW"].includes(message.type)) return;
  if(!sender?.url || !sender.url.startsWith("https://scir-stn-cmt.vercel.app/")) return;
  const task = message.type === "EMAIL_LIST" ? listWebmailInbox() : readWebmailRaw(message.payload || {});
  task.then(result => sendResponse({ok:true,result}))
    .catch(error => sendResponse({ok:false,code:error.code || "unknown",error:error.message || "Falha ao consultar o webmail."}));
  return true;
});

// ───────────── Aviso de e-mail no WhatsApp (versão 1.2) ─────────────
// A cada minuto confere o webmail deste Chrome e informa ao SCIR apenas os e-mails
// novos (remetente e horário — nunca assunto ou conteúdo). O servidor decide se avisa:
// só com o plantão do login principal aberto. A chave do WhatsApp fica no servidor.
const SCIR_RELAY_URL = "https://scir-stn-cmt.vercel.app/api/whatsapp-relay";
const WEBMAIL_WATCH_ALARM = "scir-webmail-watch";
const MAX_SEEN_IDS = 500;

function ensureWebmailWatch(){
  chrome.alarms.get(WEBMAIL_WATCH_ALARM, alarm => {
    if(!alarm) chrome.alarms.create(WEBMAIL_WATCH_ALARM, {periodInMinutes:1, delayInMinutes:0.1});
  });
}

function setWatchBadge(problem){
  try{
    chrome.action.setBadgeText({text:problem ? "!" : ""});
    if(problem) chrome.action.setBadgeBackgroundColor({color:"#b42318"});
    chrome.action.setTitle({title:problem ? `SCIR — ${problem}` : "SCIR — Conector Hospub e E-mail"});
  }catch{}
}

async function postToRelay(token, payload){
  try{
    await fetch(SCIR_RELAY_URL, {
      method:"POST",
      headers:{"Content-Type":"application/json","X-SCIR-Relay-Token":token},
      body:JSON.stringify(payload),
      cache:"no-store"
    });
  }catch{}
}

let webmailWatchRunning = false;
async function watchWebmail(){
  if(webmailWatchRunning) return;
  webmailWatchRunning = true;
  try{
    const {relayToken, seenIds} = await chrome.storage.local.get(["relayToken","seenIds"]);
    if(!relayToken) return;
    let messages;
    try{
      messages = (await listWebmailInbox()).messages || [];
    }catch(error){
      setWatchBadge(error?.code === "login" ? "entre no webmail para receber avisos no WhatsApp" : "webmail indisponível");
      await postToRelay(relayToken, {messages:[], webmailOk:false});
      return;
    }
    setWatchBadge("");
    const firstRun = !Array.isArray(seenIds);
    const seen = new Set(firstRun ? [] : seenIds);
    // Na primeira vez só memoriza o que já existe, para não disparar avisos antigos.
    const fresh = firstRun ? [] : messages.filter(message => !seen.has(message.zimbraId));
    const nextSeen = [...new Set([...(firstRun ? [] : seenIds), ...messages.map(message => message.zimbraId)])].slice(-MAX_SEEN_IDS);
    await chrome.storage.local.set({seenIds:nextSeen, lastWatchAt:new Date().toISOString()});
    await postToRelay(relayToken, {
      webmailOk:true,
      messages:fresh.map(message => ({
        id:message.messageId || `zimbra:${message.zimbraId}`,
        sender:message.from,
        receivedAt:message.receivedAt
      }))
    });
  }finally{
    webmailWatchRunning = false;
  }
}

chrome.alarms.onAlarm.addListener(alarm => {
  if(alarm.name === WEBMAIL_WATCH_ALARM) watchWebmail();
});
chrome.runtime.onStartup.addListener(ensureWebmailWatch);
chrome.runtime.onInstalled.addListener(ensureWebmailWatch);

// Ativação pelo SCIR (login principal): recebe o token do conector.
chrome.runtime.onMessage.addListener((message,sender,sendResponse) => {
  if(!message || message.source !== "scir-content" || !["WHATSAPP_CONFIG","WHATSAPP_DISABLE"].includes(message.type)) return;
  if(!sender?.url || !sender.url.startsWith("https://scir-stn-cmt.vercel.app/")) return;
  (async () => {
    if(message.type === "WHATSAPP_DISABLE"){
      await chrome.storage.local.remove(["relayToken"]);
      chrome.alarms.clear(WEBMAIL_WATCH_ALARM);
      setWatchBadge("");
      return {ok:true, active:false};
    }
    const token = String(message.payload?.token || "");
    if(!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return {ok:false, error:"Token inválido."};
    await chrome.storage.local.set({relayToken:token});
    ensureWebmailWatch();
    watchWebmail();
    const {lastWatchAt} = await chrome.storage.local.get(["lastWatchAt"]);
    return {ok:true, active:true, lastWatchAt:lastWatchAt || null};
  })().then(result => sendResponse({ok:true, result})).catch(error => sendResponse({ok:false, error:error?.message || "Falha no conector."}));
  return true;
});
