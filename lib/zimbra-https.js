// Acesso ao Zimbra pelo webmail (HTTPS, porta 443), usado quando a porta IMAP 993
// está bloqueada para o servidor do Meu NIR. Somente leitura: autentica com a mesma
// senha já configurada, lista a Caixa de entrada e baixa a mensagem original.
// Nunca marca como lida, move, exclui ou envia mensagens.
import crypto from "node:crypto";

export const ZIMBRA_WEB_ORIGIN = "https://webmail.sesau.ro.gov.br";
const REQUEST_TIMEOUT_MS = 15_000;
const TOKEN_TTL_MS = 30 * 60 * 1000;
export const HTTPS_LIST_LIMIT = 40;

let tokenCache = null; // {token, key, expires}

function httpsError(code, message, extra={}){
  return Object.assign(new Error(message), {code, ...extra});
}

async function request(path, {method="GET", body, token, fetchImpl=fetch}={}){
  let response;
  try{
    response = await fetchImpl(`${ZIMBRA_WEB_ORIGIN}${path}`, {
      method,
      headers:{
        ...(body ? {"Content-Type":"application/json"} : {}),
        ...(token ? {Cookie:`ZM_AUTH_TOKEN=${token}`} : {})
      },
      body:body ? JSON.stringify(body) : undefined,
      redirect:"manual",
      signal:AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
  }catch(error){
    const cause = error?.cause || error;
    throw httpsError(cause?.code || (error?.name === "TimeoutError" ? "ETIMEDOUT" : "HTTPS_FAILED"),
      `webmail (443): ${cause?.message || error?.message || "falha de conexão"}`);
  }
  return response;
}

export async function httpsLogin(username, password, {fetchImpl}={}){
  const key = crypto.createHash("sha256").update(`${username}\0${password}`).digest("hex");
  if(tokenCache && tokenCache.key === key && tokenCache.expires > Date.now()) return tokenCache.token;
  const response = await request("/service/soap/AuthRequest", {method:"POST", fetchImpl, body:{
    Header:{context:{_jsns:"urn:zimbra"}},
    Body:{AuthRequest:{_jsns:"urn:zimbraAccount", account:{by:"name", _content:username}, password:{_content:password}}}
  }});
  const data = await response.json().catch(() => null);
  const fault = data?.Body?.Fault;
  if(fault){
    const code = fault?.Detail?.Error?.Code || "";
    if(/AUTH_FAILED/i.test(code)) throw httpsError("AUTH", "AUTHENTICATIONFAILED (webmail)", {authenticationFailed:true});
    throw httpsError("ZIMBRA_FAULT", `webmail recusou o login: ${code || fault?.Reason?.Text || "erro"}`);
  }
  const token = data?.Body?.AuthResponse?.authToken?.[0]?._content;
  if(!response.ok || !token) throw httpsError("HTTPS_FAILED", `webmail respondeu ${response.status} sem token de acesso`);
  tokenCache = {token, key, expires:Date.now() + TOKEN_TTL_MS};
  return token;
}

export function resetHttpsSession(){ tokenCache = null; }

async function authorized(path, token, opts){
  const response = await request(path, {...opts, token});
  if(response.status === 401 || response.status === 403 || (response.status >= 300 && response.status < 400)){
    resetHttpsSession();
    throw httpsError("AUTH_EXPIRED", "sessão do webmail expirou; tente novamente");
  }
  if(response.status === 404) throw httpsError("NOT_FOUND", "mensagem não encontrada no webmail");
  if(!response.ok) throw httpsError("HTTPS_FAILED", `webmail respondeu ${response.status}`);
  return response;
}

function summarize(m){
  const from = (m.e || []).filter(e => e.t === "f").map(e => e.p ? `${e.p} <${e.a}>` : e.a).filter(Boolean).join(", ");
  const flags = String(m.f || "");
  const clean = value => String(value || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return {
    zimbraId:String(m.id),
    messageId:m.mid ? clean(m.mid).slice(0,200) : "",
    from:clean(from).slice(0,300) || "Remetente não identificado",
    subject:clean(m.su).slice(0,500) || "Sem assunto",
    preview:clean(m.fr).slice(0,200),
    receivedAt:new Date(Number(m.d) || Date.now()).toISOString(),
    size:Number(m.s || 0),
    unread:flags.includes("u"),
    hasAttachments:flags.includes("a")
  };
}

export async function httpsListInbox(token, {limit=HTTPS_LIST_LIMIT, fetchImpl}={}){
  const response = await authorized(`/service/home/~/inbox?fmt=json&auth=co&types=message&limit=${Math.min(limit, HTTPS_LIST_LIMIT)}`, token, {fetchImpl});
  const text = await response.text();
  let data = {};
  if(text.trim()){
    try{data = JSON.parse(text);}catch{throw httpsError("HTTPS_FAILED", "o webmail não devolveu a lista em JSON");}
  }
  return (data.m || []).map(summarize).sort((a,b) => new Date(b.receivedAt) - new Date(a.receivedAt));
}

export async function httpsFindByMessageId(token, messageId, {fetchImpl}={}){
  const clean = String(messageId || "").replace(/["\\\r\n]/g, "");
  if(!clean) return null;
  const response = await authorized(`/service/home/~/?fmt=json&auth=co&types=message&limit=2&query=${encodeURIComponent(`msgid:"${clean}"`)}`, token, {fetchImpl});
  const text = await response.text();
  const found = text.trim() ? (JSON.parse(text).m || []) : [];
  return found.length === 1 ? String(found[0].id) : null;
}

export async function httpsRawMessage(token, zimbraId, maxBytes, {fetchImpl}={}){
  if(!/^\d{1,12}$/.test(String(zimbraId))) throw httpsError("BAD_ID", "identificador inválido");
  const response = await authorized(`/service/home/~/?auth=co&id=${zimbraId}`, token, {fetchImpl});
  const declared = Number(response.headers.get("content-length") || 0);
  if(declared > maxBytes) throw Object.assign(new Error("Mensagem acima de 25 MB. Utilize o webmail."), {status:413, publicMessage:"Mensagem acima de 25 MB. Utilize o webmail."});
  const buffer = Buffer.from(await response.arrayBuffer());
  if(buffer.length > maxBytes) throw Object.assign(new Error("Mensagem acima de 25 MB. Utilize o webmail."), {status:413, publicMessage:"Mensagem acima de 25 MB. Utilize o webmail."});
  if(/^\s*(<!doctype|<html)/i.test(buffer.subarray(0,200).toString("latin1"))){
    resetHttpsSession();
    throw httpsError("AUTH_EXPIRED", "o webmail devolveu uma página em vez da mensagem (sessão expirada)");
  }
  return buffer;
}
