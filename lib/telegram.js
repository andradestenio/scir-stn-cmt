// Aviso de e-mail no Telegram (bot próprio do NIR, API oficial do Telegram).
// O token fica só no servidor (TELEGRAM_BOT_TOKEN). O chat do plantonista é descoberto
// quando ele manda /start ao bot e fica guardado no controle do aviso.

const API = "https://api.telegram.org";

function clean(value){ return String(value ?? "").trim(); }

export function telegramSettings(env=process.env){
  const token = clean(env.TELEGRAM_BOT_TOKEN);
  const chatId = clean(env.TELEGRAM_CHAT_ID);
  return {token, chatId, configured:/^\d{5,}:[\w-]{20,}$/.test(token)};
}

async function call(token, method, body, fetchImpl){
  let response;
  try{
    response = await fetchImpl(`${API}/bot${token}/${method}`, {
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify(body || {}),
      signal:AbortSignal.timeout(15000)
    });
  }catch(error){
    throw Object.assign(new Error("O servidor não alcançou o Telegram."), {code:"provider", detail:String(error?.message || "")});
  }
  const data = await response.json().catch(() => ({}));
  if(!response.ok || !data.ok){
    throw Object.assign(new Error(`Telegram recusou (${data.error_code || response.status}).`), {code:"provider", detail:String(data.description || "").slice(0,200)});
  }
  return data.result;
}

// Chat de quem mandou /start (ou qualquer mensagem) ao bot por último, em conversa privada.
export async function discoverTelegramChat(token, {fetchImpl=fetch}={}){
  const updates = await call(token, "getUpdates", {allowed_updates:["message"], limit:100}, fetchImpl);
  const messages = (Array.isArray(updates) ? updates : []).map(u => u.message).filter(m => m?.chat?.type === "private");
  const start = messages.filter(m => /^\/start\b/.test(String(m.text || ""))).pop() || messages.pop();
  return start ? {chatId:String(start.chat.id), name:[start.chat.first_name, start.chat.last_name].filter(Boolean).join(" ")} : null;
}

// Converte o texto do resumo (com *negrito* no estilo WhatsApp) para HTML do Telegram.
export function toTelegramHtml(text){
  const escaped = String(text || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return escaped.replace(/\*([^*\n]+)\*/g, "<b>$1</b>");
}

export async function sendTelegram(text, {token, chatId, fetchImpl=fetch}={}){
  if(!token) throw Object.assign(new Error("Telegram não configurado no servidor."), {code:"not_configured"});
  if(!chatId) throw Object.assign(new Error("Abra o bot no Telegram e mande /start."), {code:"not_linked"});
  await call(token, "sendMessage", {chat_id:chatId, text:toTelegramHtml(text).slice(0, 4000), parse_mode:"HTML", disable_web_page_preview:true}, fetchImpl);
  return true;
}

// Envia um arquivo (anexo do e-mail) para a conversa do plantonista.
export async function sendTelegramDocument({token, chatId, filename, contentType, bytes, caption="", fetchImpl=fetch}){
  if(!token || !chatId) throw Object.assign(new Error("Telegram não configurado."), {code:"not_configured"});
  const form = new FormData();
  form.append("chat_id", String(chatId));
  if(caption) form.append("caption", String(caption).slice(0, 1000));
  form.append("document", new Blob([bytes], {type:contentType || "application/octet-stream"}), String(filename || "anexo").slice(0, 150));
  let response;
  try{
    response = await fetchImpl(`${API}/bot${token}/sendDocument`, {method:"POST", body:form, signal:AbortSignal.timeout(25000)});
  }catch(error){
    throw Object.assign(new Error("O servidor não alcançou o Telegram."), {code:"provider", detail:String(error?.message || "")});
  }
  const data = await response.json().catch(() => ({}));
  if(!response.ok || !data.ok) throw Object.assign(new Error(`Telegram recusou o anexo (${data.error_code || response.status}).`), {code:"provider", detail:String(data.description || "").slice(0,200)});
  return true;
}

// Anexos de um e-mail bruto (.eml): nome, tipo e conteúdo.
export async function attachmentsFromRaw(rawBytes){
  const {default:PostalMime} = await import("postal-mime");
  const parsed = await new PostalMime().parse(rawBytes);
  return {
    subject:parsed.subject || "",
    attachments:(parsed.attachments || [])
      .filter(item => item.filename || item.disposition === "attachment")
      .map((item, index) => ({
        filename:String(item.filename || `anexo-${index + 1}`).replace(/[\r\n"\\/]/g, " ").slice(0, 150),
        contentType:item.mimeType || "application/octet-stream",
        bytes:item.content instanceof ArrayBuffer ? new Uint8Array(item.content) : new TextEncoder().encode(String(item.content || ""))
      }))
  };
}
