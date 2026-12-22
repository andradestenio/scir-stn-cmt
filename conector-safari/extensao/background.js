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
// Leitura: nunca marca como lida, move ou exclui mensagens. Envio só quando o plantonista
// clica em "Enviar" numa resposta/encaminhamento do SCIR (versão 1.4).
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
  const to = (m.e || []).filter(e => e.t === "t" || e.t === "c").map(e => e.p ? `${e.p} <${e.a}>` : e.a);
  const flags = String(m.f || "");
  return {
    zimbraId:String(m.id),
    messageId:m.mid ? String(m.mid) : "",
    from:from || "Remetente não identificado",
    to,
    subject:m.su || "Sem assunto",
    preview:String(m.fr || "").slice(0,1200),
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

// ───────────── Responder / encaminhar pelo SCIR (versão 1.4) ─────────────
// O plantonista escreve no SCIR e clica em Enviar; o conector envia pelo webmail aberto neste
// Chrome (mesma conta, aparece em "Enviados" do Zimbra). Nada é enviado sem esse clique.
const EMAIL_ADDRESS_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

function zimbraAuthCookie(){
  return new Promise(resolve => {
    try{
      chrome.cookies.get({url:`${ZIMBRA_ORIGIN}/`,name:"ZM_AUTH_TOKEN"},cookie => {
        void chrome.runtime.lastError;
        resolve(cookie?.value || "");
      });
    }catch{resolve("");}
  });
}

async function zimbraCsrfToken(){
  try{
    const response = await fetch(`${ZIMBRA_ORIGIN}/`,{credentials:"include",cache:"no-store"});
    const html = await response.text();
    return /csrfToken\s*[=:]\s*["']([^"']+)["']/.exec(html)?.[1] || "";
  }catch{return "";}
}

function cleanAddresses(list){
  const out = [];
  for(const raw of Array.isArray(list) ? list : []){
    const address = String(raw || "").trim().replace(/^.*<([^>]+)>.*$/,"$1").trim().toLowerCase();
    if(!address) continue;
    if(!EMAIL_ADDRESS_RE.test(address)) throw new WebmailError("invalid",`Endereço de e-mail inválido: ${raw}`);
    if(!out.includes(address)) out.push(address);
  }
  return out;
}

// Anexos (versão 1.5): o arquivo (ex.: PDF da autorização) é enviado ao webmail e entra na mensagem.
const MAX_ATTACHMENTS = 5, MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
function cleanAttachments(list){
  const out = [];
  for(const item of Array.isArray(list) ? list.slice(0, MAX_ATTACHMENTS) : []){
    const data = String(item?.data || "");
    if(!data) continue;
    if(data.length * 0.75 > MAX_ATTACHMENT_BYTES) throw new WebmailError("invalid","Anexo grande demais (máximo de 15 MB).");
    const contentType = /^[\w.+-]+\/[\w.+-]+$/.test(String(item.contentType || "")) ? item.contentType : "application/octet-stream";
    const filename = String(item.filename || "anexo").replace(/[\r\n"\\/]/g, " ").slice(0, 150) || "anexo";
    out.push({data, contentType, filename});
  }
  return out;
}
function uploadAid(text){
  return /"aid"\s*:\s*"([^"]+)"/.exec(String(text || ""))?.[1] || /^\s*200\s*,\s*'[^']*'\s*,\s*'([^']+)'/.exec(String(text || ""))?.[1] || "";
}
function asciiName(name){
  return name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "_");
}
async function uploadAttachments(attachments){
  if(!attachments.length) return [];
  // 1) pelo conector, com a sessão do navegador + token CSRF da página do webmail
  try{
    const csrf = await zimbraCsrfToken();
    const aids = [];
    for(const file of attachments){
      const bytes = Uint8Array.from(atob(file.data), c => c.charCodeAt(0));
      const response = await fetch(`${ZIMBRA_ORIGIN}/service/upload?fmt=raw,extended`, {
        method:"POST", credentials:"include", cache:"no-store",
        headers:{"Content-Type":file.contentType, "Content-Disposition":`attachment; filename="${asciiName(file.filename)}"`, ...(csrf ? {"X-Zimbra-Csrf-Token":csrf} : {})},
        body:bytes
      });
      const aid = response.ok ? uploadAid(await response.text()) : "";
      if(!aid) throw new Error("upload");
      aids.push(aid);
    }
    return aids;
  }catch{}
  // 2) de dentro da aba do webmail aberta neste Chrome
  const tabs = (await queryTabs({url:`${ZIMBRA_ORIGIN}/*`})).filter(tab => tab.id);
  if(!tabs.length) throw new WebmailError("login","Para anexar, deixe o webmail (webmail.sesau.ro.gov.br) aberto e logado em outra aba deste Chrome.");
  const [result] = await executeScript({
    target:{tabId:tabs[0].id}, world:"MAIN",
    args:[attachments.map(file => ({...file, ascii:asciiName(file.filename)}))],
    func:async files => {
      const csrf = window.csrfToken || (window.appCtxt && window.appCtxt.get && window.appCtxt.get("CSRF_TOKEN")) || "";
      const aids = [];
      for(const file of files){
        const bytes = Uint8Array.from(atob(file.data), c => c.charCodeAt(0));
        const response = await fetch(`/service/upload?fmt=raw,extended`, {
          method:"POST", credentials:"include", cache:"no-store",
          headers:{"Content-Type":file.contentType, "Content-Disposition":`attachment; filename="${file.ascii}"`, ...(csrf ? {"X-Zimbra-Csrf-Token":csrf} : {})},
          body:bytes
        });
        const text = await response.text();
        const aid = /"aid"\s*:\s*"([^"]+)"/.exec(text)?.[1] || /^\s*200\s*,\s*'[^']*'\s*,\s*'([^']+)'/.exec(text)?.[1] || "";
        aids.push(aid);
      }
      return aids;
    }
  });
  const aids = result?.result || [];
  if(aids.length !== attachments.length || aids.some(aid => !aid)) throw new WebmailError("send_failed","O webmail não aceitou o anexo. Use \"Abrir no webmail\" e anexe o PDF baixado.");
  return aids;
}

async function sendWebmailMessage(payload){
  const mode = ["reply","replyAll","forward","new"].includes(payload.mode) ? payload.mode : "new";
  const to = cleanAddresses(payload.to);
  const cc = cleanAddresses(payload.cc);
  if(!to.length) throw new WebmailError("invalid","Informe ao menos um destinatário.");
  if(to.length + cc.length > 30) throw new WebmailError("invalid","Máximo de 30 destinatários por envio.");
  const subject = String(payload.subject || "").replace(/[\r\n]+/g," ").slice(0,500);
  const body = String(payload.body || "").slice(0,200000);
  let origId = "";
  if(mode !== "new"){
    origId = /^\d{1,12}$/.test(String(payload.zimbraId || "")) ? String(payload.zimbraId)
      : payload.messageId ? await findZimbraIdByMessageId(payload.messageId) : "";
  }
  const m = {
    e:[...to.map(a => ({t:"t",a})),...cc.map(a => ({t:"c",a}))],
    su:{_content:subject},
    mp:[{ct:"text/plain",content:{_content:body}}]
  };
  if(origId){
    m.origid = origId;
    m.rt = mode === "forward" ? "w" : "r";
    if(mode === "forward" && payload.attachOriginal !== false) m.attach = {m:[{id:origId}]};
  }
  const attachments = cleanAttachments(payload.attachments);
  if(attachments.length){
    const aids = await uploadAttachments(attachments);
    m.attach = {...(m.attach || {}), aid:aids.join(",")};
  }
  const cleanMid = String(payload.messageId || "").replace(/[\r\n]/g,"");
  if(cleanMid && mode !== "new" && mode !== "forward") m.irt = {_content:cleanMid};

  // Tentativas, na ordem:
  // 1) token da sessão do webmail no cabeçalho SOAP (texto simples, como o próprio webmail faz);
  // 2) sessão do navegador (cookie) + token CSRF da página do webmail;
  // 3) de dentro da aba do webmail aberta neste Chrome (mesma origem, igual ao botão Enviar do Zimbra).
  const request = {Body:{SendMsgRequest:{_jsns:"urn:zimbraMail",m}}};
  const userAgent = {name:"SCIR-NIR",version:"1.6.0"};
  const viaFetch = async (context, headers={}) => {
    let response;
    try{
      response = await fetch(`${ZIMBRA_ORIGIN}/service/soap/SendMsgRequest`,{
        method:"POST",credentials:"include",cache:"no-store",
        headers:{"Content-Type":"application/json",...headers},
        body:JSON.stringify({Header:{context:{_jsns:"urn:zimbra",userAgent,...context}},...request})
      });
    }catch{
      throw new WebmailError("network","Este computador não alcançou o webmail. Confira a rede/VPN da SESAU.");
    }
    return {status:response.status, ok:response.ok, text:await response.text()};
  };
  const token = await zimbraAuthCookie();
  const attempts = [];
  if(token) attempts.push(() => viaFetch({authToken:token}));
  attempts.push(async () => {
    const csrf = await zimbraCsrfToken();
    if(!csrf) throw new WebmailError("login","Sem token do webmail.");
    return viaFetch({csrfToken:csrf}, {"X-Zimbra-Csrf-Token":csrf});
  });
  attempts.push(async () => {
    const tabs = (await queryTabs({url:`${ZIMBRA_ORIGIN}/*`})).filter(tab => tab.id);
    if(!tabs.length) throw new WebmailError("login","Nenhuma aba do webmail aberta.");
    const [result] = await executeScript({
      target:{tabId:tabs[0].id},
      world:"MAIN",
      args:[request, userAgent],
      func:async (requestBody, agent) => {
        const csrf = window.csrfToken || (window.appCtxt && window.appCtxt.get && window.appCtxt.get("CSRF_TOKEN")) || "";
        const context = {_jsns:"urn:zimbra", userAgent:agent};
        if(csrf) context.csrfToken = csrf;
        const response = await fetch("/service/soap/SendMsgRequest",{
          method:"POST", credentials:"include", cache:"no-store",
          headers:{"Content-Type":"application/json", ...(csrf ? {"X-Zimbra-Csrf-Token":csrf} : {})},
          body:JSON.stringify({Header:{context}, ...requestBody})
        });
        return {status:response.status, ok:response.ok, text:await response.text()};
      }
    });
    if(!result?.result) throw new WebmailError("login","A aba do webmail não respondeu.");
    return result.result;
  });

  let data = {}, lastError = null, sent = false;
  for(const attempt of attempts){
    let reply;
    try{reply = await attempt();}
    catch(error){ if(error.code === "network") throw error; lastError = lastError || error; continue; }
    data = {};
    try{data = JSON.parse(reply.text);}catch{}
    const fault = data?.Body?.Fault;
    if(!fault && reply.ok){ sent = true; break; }
    const reason = fault?.Reason?.Text || fault?.Detail?.Error?.Code || `erro ${reply.status}`;
    if(/auth|expired|csrf/i.test(String(reason)) || reply.status === 401 || reply.status === 403){
      lastError = new WebmailError("login",`O webmail não reconheceu a sessão (${reason}). Deixe o webmail (webmail.sesau.ro.gov.br) aberto e logado em outra aba deste Chrome e tente de novo.`);
      continue;
    }
    throw new WebmailError("send_failed",`O webmail recusou o envio: ${reason}.`);
  }
  if(!sent) throw lastError || new WebmailError("login","Deixe o webmail aberto e logado em outra aba deste Chrome e tente de novo.");
  const sentId = data?.Body?.SendMsgResponse?.m?.[0]?.id || "";
  return {sent:true,sentId:String(sentId),to,cc,sentAt:new Date().toISOString()};
}

chrome.runtime.onMessage.addListener((message,sender,sendResponse) => {
  if(!message || message.source !== "scir-content" || !["EMAIL_LIST","EMAIL_RAW","EMAIL_SEND"].includes(message.type)) return;
  if(!sender?.url || !sender.url.startsWith("https://scir-stn-cmt.vercel.app/")) return;
  const task = message.type === "EMAIL_LIST" ? listWebmailInbox()
    : message.type === "EMAIL_SEND" ? sendWebmailMessage(message.payload || {})
    : readWebmailRaw(message.payload || {});
  task.then(result => sendResponse({ok:true,result}))
    .catch(error => sendResponse({ok:false,code:error.code || "unknown",error:error.message || "Falha ao consultar o webmail."}));
  return true;
});

// ───────────── Aviso de e-mail no WhatsApp (versão 1.2) ─────────────
// A cada minuto confere o webmail deste Chrome e informa ao SCIR apenas os e-mails
// novos com um resumo (remetente, destinatários, assunto, prévia e nomes dos anexos).
// O servidor decide se avisa: só com o plantão do login principal aberto.
// A chave do WhatsApp fica no servidor; os arquivos anexos não saem deste computador.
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

async function postToRelay(token, payload, query=""){
  try{
    const response = await fetch(`${SCIR_RELAY_URL}${query}`, {
      method:"POST",
      headers:{"Content-Type":"application/json","X-SCIR-Relay-Token":token},
      body:JSON.stringify(payload),
      cache:"no-store"
    });
    return await response.json().catch(() => ({}));
  }catch{ return {}; }
}

// Anexos no Telegram (versão 1.6): o e-mail completo vai ao SCIR, que envia cada anexo ao bot.
// Limite da plataforma do SCIR: ~3 MB por e-mail; acima disso vai só um aviso.
const RELAY_RAW_MAX_BYTES = 3 * 1024 * 1024;
async function rawMessage(zimbraId){
  const response = await zimbraFetch(`/service/home/~/?auth=co&id=${encodeURIComponent(zimbraId)}`);
  return response.arrayBuffer();
}

let webmailWatchRunning = false;
function decodeMimeWords(value){
  return String(value || "").replace(/=\?([^?]+)\?([bqBQ])\?([^?]*)\?=/g,(whole,charset,enc,text) => {
    try{
      const bytes = enc.toUpperCase() === "B"
        ? Uint8Array.from(atob(text), c => c.charCodeAt(0))
        : Uint8Array.from(text.replace(/_/g," ").replace(/=([0-9a-f]{2})/gi,(x,h) => String.fromCharCode(parseInt(h,16))), c => c.charCodeAt(0));
      return new TextDecoder(charset).decode(bytes);
    }catch{return whole;}
  }).replace(/\?=\s+=\?/g,"");
}

// Nomes dos anexos a partir do cabeçalho de cada parte MIME (só os nomes; os arquivos ficam aqui).
function attachmentNamesFromRaw(text){
  const names = [];
  const re = /(?:filename\*?|name\*?)\s*=\s*(?:"([^"]+)"|([^;\r\n]+))/gi;
  const continued = {};
  let match;
  while((match = re.exec(text))){
    const key = match[0].split("=")[0].trim().toLowerCase();
    let value = (match[1] || match[2] || "").trim();
    if(key.endsWith("*")){
      const parts = /^([^']*)'[^']*'(.*)$/.exec(value);
      try{ value = parts ? decodeURIComponent(parts[2]) : decodeURIComponent(value); }catch{}
    }
    value = decodeMimeWords(value).trim();
    if(value && !continued[value.toLowerCase()]){ continued[value.toLowerCase()] = true; names.push(value); }
  }
  // filename*0= / filename*1= (nomes longos divididos)
  const pieces = [...text.matchAll(/filename\*(\d+)\*?\s*=\s*"?([^";\r\n]+)"?/gi)];
  if(pieces.length){
    let joined = pieces.sort((a,b) => a[1] - b[1]).map(p => p[2]).join("");
    const parts = /^([^']*)'[^']*'(.*)$/.exec(joined);
    try{ joined = decodeURIComponent(parts ? parts[2] : joined); }catch{}
    if(joined && !continued[joined.toLowerCase()]) names.push(joined);
  }
  return names.filter(name => !/^\d+$/.test(name)).slice(0,20);
}

async function attachmentNames(zimbraId, rawBuffer=null){
  try{
    const buffer = rawBuffer || await rawMessage(zimbraId);
    // Basta ler os cabeçalhos; o corpo dos anexos é ignorado.
    const text = new TextDecoder("latin1").decode(buffer.slice(0, Math.min(buffer.byteLength, EMAIL_MAX_BYTES)));
    const headers = text.split(/\r?\n/).filter(line => /^(content-|\s)/i.test(line) || /name\*?\d*\*?=/i.test(line)).join("\n");
    return attachmentNamesFromRaw(headers);
  }catch{
    return [];
  }
}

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
    const detailed = [], raws = new Map();
    for(const message of fresh.slice(0,10)){
      let raw = null;
      if(message.hasAttachments){ try{ raw = await rawMessage(message.zimbraId); raws.set(message.messageId || `zimbra:${message.zimbraId}`, {raw, subject:message.subject}); }catch{} }
      detailed.push({
        id:message.messageId || `zimbra:${message.zimbraId}`,
        sender:message.from,
        to:message.to,
        subject:message.subject,
        preview:message.preview,
        hasAttachments:message.hasAttachments,
        attachments:message.hasAttachments ? await attachmentNames(message.zimbraId, raw) : [],
        receivedAt:message.receivedAt
      });
    }
    for(const message of fresh.slice(10)) detailed.push({id:message.messageId || `zimbra:${message.zimbraId}`, sender:message.from, subject:message.subject, receivedAt:message.receivedAt});
    const result = await postToRelay(relayToken, {webmailOk:true, messages:detailed});
    if(result?.sent > 0){
      for(const [id, {raw, subject}] of raws){
        if(raw.byteLength > RELAY_RAW_MAX_BYTES) await postToRelay(relayToken, {id, subject, tooLarge:true, size:raw.byteLength}, "?attachments=1");
        else await postToRelay(relayToken, {id, subject, raw:toBase64(raw)}, "?attachments=1");
      }
    }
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


// ───────────── Grupos de trabalho do WhatsApp Web (versão 1.7) ─────────────
// O content-whatsapp.js manda o que está na tela do WhatsApp Web (só leitura); aqui fica guardado
// neste Chrome (últimas 1.500 mensagens, até 3 dias) até o SCIR buscar.
const WA_MAX_MESSAGES = 1500;
const WA_MAX_AGE_MS = 3 * 24 * 3600 * 1000;
chrome.runtime.onMessage.addListener((message,sender,sendResponse) => {
  if(!message) return;
  if(message.source === "scir-whatsapp" && message.type === "WA_CAPTURE"){
    if(!sender?.url || !sender.url.startsWith("https://web.whatsapp.com/")) return;
    const payload = message.payload || {};
    chrome.storage.local.get(["waMessages","waGroups"], data => {
      const stored = data.waMessages && typeof data.waMessages === "object" ? data.waMessages : {};
      const now = Date.now();
      let added = 0;
      (payload.chat?.messages || []).forEach(m => { if(m?.id && !stored[m.id]){ stored[m.id] = {...m, capturedAt:new Date().toISOString()}; added++; } });
      const unreadChanged = (payload.groups || []).some(g => (data.waGroups || {})[g.name]?.unread !== g.unread);
      const kept = Object.values(stored).filter(m => now - new Date(m.capturedAt).getTime() < WA_MAX_AGE_MS)
        .sort((a,b) => String(b.capturedAt).localeCompare(String(a.capturedAt))).slice(0, WA_MAX_MESSAGES);
      const groups = {...(data.waGroups || {})};
      (payload.groups || []).forEach(g => { groups[g.name] = {...g, seenAt:payload.at}; });
      chrome.storage.local.set({waMessages:Object.fromEntries(kept.map(m => [m.id, m])), waGroups:groups, waLastSeenAt:payload.at, waLocked:Boolean(payload.locked), waReady:Boolean(payload.ready), waDebug:payload.debug || null}, () => {
        // Avisa o SCIR na hora (sem esperar a próxima consulta) quando chega mensagem nova ou muda o "não lidas".
        if(!added && !unreadChanged) return;
        chrome.tabs.query({url:"https://scir-stn-cmt.vercel.app/*"}, tabs => {
          (tabs || []).forEach(tab => { try{ chrome.tabs.sendMessage(tab.id, {target:"scir-content", type:"WA_UPDATED"}, () => void chrome.runtime.lastError); }catch{} });
        });
      });
    });
    return;
  }
  if(message.source === "scir-content" && ["WA_OPEN","WA_SEND"].includes(message.type)){
    if(!sender?.url || !sender.url.startsWith("https://scir-stn-cmt.vercel.app/")) return;
    const payload = message.payload || {};
    chrome.tabs.query({url:"https://web.whatsapp.com/*"}, tabs => {
      const tab = (tabs || [])[0];
      if(!tab) return sendResponse({ok:false, code:"whatsapp_closed", error:"Abra o WhatsApp Web (web.whatsapp.com) neste Chrome e tente de novo."});
      chrome.tabs.sendMessage(tab.id, {target:"scir-whatsapp", type:message.type, group:String(payload.group || "").slice(0, 120), text:String(payload.text || "").slice(0, 4000)}, response => {
        if(chrome.runtime.lastError) return sendResponse({ok:false, code:"whatsapp_reload", error:"Recarregue a aba do WhatsApp Web (F5) depois de atualizar o conector e tente de novo."});
        sendResponse(response || {ok:false, error:"Sem resposta do WhatsApp Web."});
      });
    });
    return true;
  }
  if(message.source !== "scir-content" || !["WA_FETCH","WA_CONFIG"].includes(message.type)) return;
  if(!sender?.url || !sender.url.startsWith("https://scir-stn-cmt.vercel.app/")) return;
  if(message.type === "WA_CONFIG"){
    const groups = (Array.isArray(message.payload?.groups) ? message.payload.groups : []).map(g => String(g || "").slice(0, 120)).filter(Boolean).slice(0, 30);
    chrome.storage.local.set({waMonitoredGroups:groups}, () => sendResponse({ok:true, result:{groups}}));
    return true;
  }
  chrome.storage.local.get(["waMessages","waGroups","waLastSeenAt","waMonitoredGroups","waLocked","waReady","waDebug"], data => {
    chrome.tabs.query({url:"https://web.whatsapp.com/*"}, tabs => {
      sendResponse({ok:true, result:{
        // Só as últimas 36 h (o SCIR mostra o plantão): resposta menor e mais rápida.
        messages:Object.values(data.waMessages || {}).filter(m => Date.now() - new Date(m.capturedAt || 0).getTime() < 36 * 3600 * 1000),
        groups:Object.values(data.waGroups || {}),
        lastSeenAt:data.waLastSeenAt || null,
        monitored:data.waMonitoredGroups || [],
        whatsappOpen:Array.isArray(tabs) && tabs.length > 0,
        locked:Boolean(data.waLocked), ready:data.waReady !== false,
        debug:data.waDebug || null
      }});
    });
  });
  return true;
});
