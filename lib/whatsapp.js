import crypto from "node:crypto";

// Aviso de e-mail no WhatsApp do login principal (CallMeBot, uso pessoal).
// Um resumo por e-mail: remetente, destinatário, assunto, prévia do texto e nomes dos anexos
// (o CallMeBot só envia texto; arquivos não passam por ele).

export const WHATSAPP_CONTROL_ID = "nir-cemetron-whatsapp-relay";
const CALLMEBOT_URL = "https://api.callmebot.com/whatsapp.php";
const MAX_REMEMBERED = 400;

function clean(value){ return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g," ").replace(/\s+/g," ").trim(); }

export function whatsappSettings(env=process.env){
  const phone = clean(env.WHATSAPP_PHONE).replace(/[^\d+]/g,"");
  const apikey = clean(env.CALLMEBOT_APIKEY);
  return {phone, apikey, configured:Boolean(phone && apikey)};
}

// Token do conector, derivado do SESSION_SECRET (nada novo para guardar).
export function relayToken(env=process.env){
  const secret = clean(env.SESSION_SECRET);
  if(secret.length < 32) return "";
  return crypto.createHmac("sha256", secret).update("scir-whatsapp-relay-v1").digest("base64url");
}

export function relayTokenMatches(candidate, env=process.env){
  const expected = relayToken(env);
  if(!expected || typeof candidate !== "string") return false;
  const a = crypto.createHash("sha256").update(candidate).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a,b);
}

export function senderLabel(sender){
  const text = clean(sender);
  const named = /^"?([^"<]+?)"?\s*<[^>]+>$/.exec(text);
  return (named ? named[1] : text).slice(0,80) || "remetente não identificado";
}

function timeLabel(iso){
  const date = new Date(iso);
  if(Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("pt-BR",{timeZone:"America/Porto_Velho",hour:"2-digit",minute:"2-digit"}).replace(":","h");
}

export const MAX_DETAILED_PER_POLL = 5;
const PREVIEW_CHARS = 450;

function cut(text, size){
  const value = clean(text);
  return value.length > size ? `${value.slice(0,size - 1).replace(/\s+\S*$/,"")}…` : value;
}

function recipientsLabel(to){
  const list = (Array.isArray(to) ? to : String(to || "").split(","))
    .map(item => senderLabel(item)).filter(item => item && item !== "remetente não identificado");
  if(!list.length) return "";
  return list.slice(0,3).join(", ") + (list.length > 3 ? ` e mais ${list.length - 3}` : "");
}

// Um e-mail = uma mensagem no WhatsApp, com o resumo.
export function composeEmailSummary(message){
  const at = timeLabel(message.receivedAt);
  const lines = [`📧 *Novo e-mail no NIR*${at ? ` · ${at}` : ""}`];
  lines.push(`*De:* ${senderLabel(message.sender)}`);
  const to = recipientsLabel(message.to);
  if(to) lines.push(`*Para:* ${to}`);
  lines.push(`*Assunto:* ${cut(message.subject,200) || "Sem assunto"}`);
  const preview = cut(message.preview, PREVIEW_CHARS);
  if(preview) lines.push("", preview);
  const files = (Array.isArray(message.attachments) ? message.attachments : []).map(name => cut(name,80)).filter(Boolean);
  if(files.length) lines.push("", `📎 *Anexos (${files.length}):* ${files.slice(0,6).join(", ")}${files.length > 6 ? ` e mais ${files.length - 6}` : ""}`);
  else if(message.hasAttachments) lines.push("", "📎 Tem anexo.");
  lines.push("", "Abra o Meu NIR para ler completo.");
  return lines.join("\n");
}

// Resumo de vários e-mails (quando chegam mais de MAX_DETAILED_PER_POLL de uma vez).
export function composeWhatsappText(messages){
  if(messages.length === 1) return composeEmailSummary(messages[0]);
  const lines = messages.slice(0,8).map(m => `• ${senderLabel(m.sender)}: ${cut(m.subject,90) || "Sem assunto"}`);
  if(messages.length > 8) lines.push(`• e mais ${messages.length - 8}`);
  return `📧 *${messages.length} novos e-mails no NIR*\n${lines.join("\n")}\n\nAbra o Meu NIR para ler.`;
}

// Mensagens a enviar: até 5 resumos individuais; o restante vai numa lista única.
export function planWhatsappMessages(selected){
  const detailed = selected.slice(0,MAX_DETAILED_PER_POLL).map(composeEmailSummary);
  const rest = selected.slice(MAX_DETAILED_PER_POLL);
  if(rest.length) detailed.push(composeWhatsappText(rest));
  return detailed;
}

export async function sendWhatsapp(text, {settings=whatsappSettings(), fetchImpl=fetch}={}){
  if(!settings.configured) throw Object.assign(new Error("WhatsApp não configurado no servidor."),{code:"not_configured"});
  const url = `${CALLMEBOT_URL}?phone=${encodeURIComponent(settings.phone)}&text=${encodeURIComponent(text)}&apikey=${encodeURIComponent(settings.apikey)}`;
  const response = await fetchImpl(url,{signal:AbortSignal.timeout(15000)});
  const body = (await response.text().catch(() => "")).slice(0,400);
  if(!response.ok || /error|invalid|not\s+(found|registered)|apikey/i.test(body) && !/queued|sent|success/i.test(body)){
    throw Object.assign(new Error(`CallMeBot recusou o envio (${response.status}).`),{code:"provider", detail:body.replace(/<[^>]+>/g," ").replace(/\s+/g," ").slice(0,200)});
  }
  return true;
}

// Decide o que avisar: só com o plantão do login principal aberto, só e-mails recebidos
// depois do início dele e nunca o mesmo e-mail duas vezes.
export function selectMessagesToNotify(messages, {shift, alreadySent=[]}){
  if(!shift || shift.status === "ENCERRADO") return {reason:"no_open_shift", selected:[]};
  const startMs = new Date(shift.startedAt || 0).getTime();
  const sent = new Set(alreadySent);
  const selected = (Array.isArray(messages) ? messages : [])
    .map(m => ({
      id:clean(m.id).slice(0,200), sender:clean(m.sender).slice(0,300), receivedAt:clean(m.receivedAt),
      to:(Array.isArray(m.to) ? m.to : []).slice(0,20).map(item => clean(item).slice(0,300)),
      subject:clean(m.subject).slice(0,300), preview:clean(m.preview).slice(0,1200),
      attachments:(Array.isArray(m.attachments) ? m.attachments : []).slice(0,20).map(item => clean(item).slice(0,200)).filter(Boolean),
      hasAttachments:Boolean(m.hasAttachments)
    }))
    .filter(m => m.id && !sent.has(m.id))
    .filter(m => { const t = new Date(m.receivedAt).getTime(); return Number.isFinite(t) && (!Number.isFinite(startMs) || startMs <= 0 || t >= startMs); })
    .slice(0,50);
  return {reason:selected.length ? "ok" : "nothing_new", selected};
}

export function rememberSent(previous, ids){
  return [...(Array.isArray(previous) ? previous : []), ...ids].slice(-MAX_REMEMBERED);
}
