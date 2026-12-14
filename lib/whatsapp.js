import crypto from "node:crypto";

// Aviso de e-mail no WhatsApp do login principal (CallMeBot, uso pessoal).
// Só o remetente e o horário: o assunto pode conter nome de paciente.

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

export function composeWhatsappText(messages){
  if(messages.length === 1){
    const at = timeLabel(messages[0].receivedAt);
    return `SCIR · NIR CEMETRON\nNovo e-mail de ${senderLabel(messages[0].sender)}${at ? ` às ${at}` : ""}.\nAbra o SCIR para ler.`;
  }
  const senders = [...new Set(messages.map(m => senderLabel(m.sender)))];
  const list = senders.slice(0,4).join(", ") + (senders.length > 4 ? ` e mais ${senders.length - 4}` : "");
  return `SCIR · NIR CEMETRON\n${messages.length} novos e-mails (de: ${list}).\nAbra o SCIR para ler.`;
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
    .map(m => ({id:clean(m.id).slice(0,200), sender:clean(m.sender).slice(0,300), receivedAt:clean(m.receivedAt)}))
    .filter(m => m.id && !sent.has(m.id))
    .filter(m => { const t = new Date(m.receivedAt).getTime(); return Number.isFinite(t) && (!Number.isFinite(startMs) || startMs <= 0 || t >= startMs); })
    .slice(0,50);
  return {reason:selected.length ? "ok" : "nothing_new", selected};
}

export function rememberSent(previous, ids){
  return [...(Array.isArray(previous) ? previous : []), ...ids].slice(-MAX_REMEMBERED);
}
