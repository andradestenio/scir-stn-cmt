import crypto from "node:crypto";
import {openMailbox, messageToNotification, imapAvailable, isImapTransportFailure, markImapBlocked, httpsToken} from "./zimbra.js";
import {httpsFindByMessageId, httpsRawMessage} from "./zimbra-https.js";
import {getEmailIntegration, getEmailNotification, canAccessNotification} from "./supabase.js";
import {decryptEmailPassword} from "./email-credentials.js";

export const MAX_MESSAGE_BYTES = 25 * 1024 * 1024;
export const CHUNK_BYTES = 3 * 1024 * 1024;
export function contentError(status, message){
  return Object.assign(new Error(message), {status, publicMessage:message});
}
// As bibliotecas de decodificação são carregadas só ao abrir um e-mail.
// Se alguma falhar no ambiente da Vercel, a listagem e o diagnóstico continuam
// funcionando e o motivo aparece por escrito, em vez de derrubar a função inteira.
export const parserStatus = {mailparser:null, sanitizer:null};
let sanitizeHtmlImpl;
export async function loadSanitizer(){
  if(sanitizeHtmlImpl !== undefined) return sanitizeHtmlImpl;
  try{sanitizeHtmlImpl = (await import("sanitize-html")).default; parserStatus.sanitizer = "ok";}
  catch(error){sanitizeHtmlImpl = null; parserStatus.sanitizer = `${error?.code || ""} ${error?.message || error}`.trim(); console.error("sanitize-html indisponível:", parserStatus.sanitizer);}
  return sanitizeHtmlImpl;
}
let mailparserImpl;
async function loadMailparser(){
  if(mailparserImpl !== undefined) return mailparserImpl;
  try{mailparserImpl = (await import("mailparser")).simpleParser; parserStatus.mailparser = "ok";}
  catch(error){mailparserImpl = null; parserStatus.mailparser = `${error?.code || ""} ${error?.message || error}`.trim(); console.error("mailparser indisponível:", parserStatus.mailparser);}
  return mailparserImpl;
}
function addressText(value){
  const list = Array.isArray(value) ? value : value ? [value] : [];
  return list.map(item => item.group ? addressText(item.group) : item.name && item.address ? `${item.name} <${item.address}>` : item.address || item.name || "").filter(Boolean).join(", ");
}
// Converte para o mesmo formato do mailparser usando postal-mime (sem dependências).
async function parseWithPostalMime(source){
  const {default:PostalMime} = await import("postal-mime");
  const parsed = await PostalMime.parse(source, {attachmentEncoding:"arraybuffer"});
  return {
    subject:parsed.subject, html:parsed.html || "", text:parsed.text || "",
    from:{text:addressText(parsed.from)}, to:{text:addressText(parsed.to)}, cc:{text:addressText(parsed.cc)},
    attachments:(parsed.attachments || []).map(item => ({
      filename:item.filename, contentType:item.mimeType,
      content:Buffer.from(item.content instanceof ArrayBuffer ? new Uint8Array(item.content) : item.content || "")
    }))
  };
}
export async function parseEmailSource(source){
  const simpleParser = await loadMailparser();
  if(simpleParser) return simpleParser(source,{skipImageLinks:true,skipTextToHtml:true});
  return parseWithPostalMime(source);
}
export async function safeEmailHtml(html){
  const sanitizeHtml = await loadSanitizer();
  if(!sanitizeHtml) return ""; // sem sanitizador, só o texto puro é exibido
  return sanitizeHtml(html || "", {
    allowedTags:["p","br","div","span","strong","b","em","i","u","s","blockquote","pre","code","ul","ol","li","table","thead","tbody","tfoot","tr","th","td","h1","h2","h3","h4","hr"],
    allowedAttributes:{td:["colspan","rowspan"],th:["colspan","rowspan"]},
    disallowedTagsMode:"discard"
  });
}
export function safeFilename(value, index=0){
  return String(value || `anexo-${index + 1}`).replace(/[\x00-\x1f\x7f/\\]/g,"_").slice(0,180) || `anexo-${index + 1}`;
}
export function attachmentMetadata(attachment, index){
  return {id:index, filename:safeFilename(attachment.filename,index),
    contentType:attachment.contentType || "application/octet-stream", size:attachment.content.length,
    sha256:crypto.createHash("sha256").update(attachment.content).digest("hex")};
}

// Every read opens INBOX read-only. No flags, moves, deletions or body persistence.
export async function readEmailContent(eventKey, {
  shiftId=null, access=null,
  getNotification=getEmailNotification, getIntegration=getEmailIntegration,
  connect=openMailbox, decrypt=decryptEmailPassword,
  login=httpsToken, findHttps=httpsFindByMessageId, rawHttps=httpsRawMessage
}={}){
  const notification = await getNotification(eventKey, shiftId);
  if(!notification) throw contentError(404,"Aviso de e-mail não encontrado.");
  if(access && !canAccessNotification(notification, access)) throw contentError(404,"Aviso de e-mail não encontrado.");
  const integration = await getIntegration();
  if(!integration?.password_ciphertext) throw contentError(409,"Configure o e-mail do NIR antes de abrir a mensagem.");
  const password = decrypt(integration.password_ciphertext);
  const viaHttps = async () => {
    const token = await login(password);
    const id = notification.zimbra_id || (!eventKey.startsWith("zimbra") ? await findHttps(token, eventKey) : null);
    if(!id) throw contentError(404,"A mensagem não foi localizada pelo webmail. Ela pode ter sido movida ou excluída; consulte o webmail.");
    return buildDetail(await rawHttps(token, id, MAX_MESSAGE_BYTES), notification);
  };
  if(notification.zimbra_id || !imapAvailable()) return viaHttps();
  try{
    return await readViaImap();
  }catch(error){
    if(!isImapTransportFailure(error)) throw error;
    markImapBlocked();
    return viaHttps();
  }
  async function readViaImap(){
  let client;
  try{
    const connection = await connect(password);
    client = connection.client;
    let uid;
    if(notification.imap_uid && String(notification.imap_uid_validity) === String(connection.mailbox.uidValidity)){
      uid = notification.imap_uid;
    }else if(!eventKey.startsWith("zimbra:")){
      const matches = await client.search({header:{"Message-ID":eventKey}}, {uid:true});
      if(matches?.length === 1) uid = matches[0];
    }else{
      // Legacy notifications without Message-ID are only resolved when the
      // integration still has the same UID namespace; date is verified below.
      const match = /^zimbra:(\d+):/.exec(eventKey);
      if(match && String(integration.uid_validity) === String(connection.mailbox.uidValidity)) uid = Number(match[1]);
    }
    if(!uid) throw contentError(404,"A mensagem não foi localizada com segurança na Caixa de entrada. Ela pode ter sido movida ou excluída; consulte o webmail.");
    const meta = await client.fetchOne(uid,{uid:true,envelope:true,internalDate:true,size:true},{uid:true});
    if(!meta || messageToNotification(meta).event_key !== eventKey ||
      new Date(meta.internalDate).getTime() !== new Date(notification.received_at).getTime()){
      throw contentError(404,"A mensagem original não está mais disponível na Caixa de entrada.");
    }
    return await fetchParsedMessage(client, uid, meta, notification);
  }finally{
    if(client?.usable) await client.logout().catch(() => {});
  }
  }
}

async function fetchParsedMessage(client, uid, meta, fallback={}){
  if(!Number.isFinite(meta.size) || meta.size > MAX_MESSAGE_BYTES){
    throw contentError(413,"Esta mensagem excede o limite de 25 MB do leitor. Abra-a pelo webmail.");
  }
  const message = await client.fetchOne(uid,{source:{start:0,maxLength:MAX_MESSAGE_BYTES + 1}},{uid:true});
  if(!message?.source) throw contentError(404,"Conteúdo da mensagem indisponível.");
  if(message.source.length > MAX_MESSAGE_BYTES) throw contentError(413,"Mensagem acima de 25 MB. Utilize o webmail.");
  const summary = messageToNotification(meta);
  return buildDetail(message.source, {subject:fallback.subject || summary.subject, sender:fallback.sender || summary.sender,
    received_at:fallback.received_at || summary.received_at});
}

async function buildDetail(source, fallback={}){
  const parsed = await parseEmailSource(source);
  const html = await safeEmailHtml(parsed.html);
  const text = parsed.text || "";
  if(Buffer.byteLength(text) + Buffer.byteLength(html) > 2 * 1024 * 1024){
    throw contentError(413,"O texto desta mensagem é muito extenso para o leitor. Consulte o conteúdo completo no webmail.");
  }
  return {
    detail:{subject:parsed.subject || fallback.subject || "Sem assunto", from:parsed.from?.text || fallback.sender || "",
      to:parsed.to?.text || "", cc:parsed.cc?.text || "", receivedAt:fallback.received_at || new Date().toISOString(),
      text, html, attachments:(parsed.attachments || []).map(attachmentMetadata)},
    attachments:parsed.attachments || []
  };
}

// Abre qualquer mensagem da Caixa de entrada pelo UID (somente leitura, sem marcar como lida).
export async function readEmailByUid(uid, uidValidity, {
  getIntegration=getEmailIntegration, connect=openMailbox, decrypt=decryptEmailPassword
}={}){
  const integration = await getIntegration();
  if(!integration?.password_ciphertext) throw contentError(409,"Configure o e-mail do NIR antes de abrir a mensagem.");
  let client;
  try{
    const connection = await connect(decrypt(integration.password_ciphertext));
    client = connection.client;
    if(String(uidValidity) !== String(connection.mailbox.uidValidity)){
      throw contentError(409,"A caixa de entrada mudou desde a última listagem. Atualize a lista e abra o e-mail novamente.");
    }
    const meta = await client.fetchOne(uid,{uid:true,envelope:true,internalDate:true,size:true},{uid:true});
    if(!meta) throw contentError(404,"A mensagem não está mais na Caixa de entrada. Ela pode ter sido movida ou excluída.");
    return await fetchParsedMessage(client, uid, meta);
  }finally{
    if(client?.usable) await client.logout().catch(() => {});
  }
}

// Abre uma mensagem pelo webmail (HTTPS) usando o identificador do Zimbra.
export async function readEmailByZimbraId(zimbraId, {
  getIntegration=getEmailIntegration, decrypt=decryptEmailPassword, login=httpsToken, rawHttps=httpsRawMessage
}={}){
  const integration = await getIntegration();
  if(!integration?.password_ciphertext) throw contentError(409,"Configure o e-mail do NIR antes de abrir a mensagem.");
  const token = await login(decrypt(integration.password_ciphertext));
  return buildDetail(await rawHttps(token, zimbraId, MAX_MESSAGE_BYTES));
}
