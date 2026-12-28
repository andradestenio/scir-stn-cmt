import {json, readJson} from "../lib/http.js";
import {requireAuth} from "../lib/auth.js";
import {getState, getControlRow, putControlRow} from "../lib/supabase.js";
import {
  WHATSAPP_CONTROL_ID, whatsappSettings, relayToken, relayTokenMatches,
  composeWhatsappText, planWhatsappMessages, sendWhatsapp, selectMessagesToNotify, rememberSent
} from "../lib/whatsapp.js";
import {telegramSettings, sendTelegram, discoverTelegramChat, sendTelegramDocument, attachmentsFromRaw} from "../lib/telegram.js";

// GET  ?config=1  (login principal) → token do conector e situação da configuração
// POST ?test=1    (login principal) → mensagem de teste
// POST            (conector, cabeçalho X-SCIR-Relay-Token) → {messages:[{id,sender,receivedAt}]}
export function createWhatsappRelayHandler({
  authorize=requireAuth, readPrimaryState=() => getState(""), readControl=() => getControlRow(WHATSAPP_CONTROL_ID),
  writeControl=state => putControlRow(WHATSAPP_CONTROL_ID, state), send=sendWhatsapp, settings=() => whatsappSettings(),
  telegram=() => telegramSettings(), sendTg=sendTelegram, discoverTg=discoverTelegramChat,
  sendTgDocument=sendTelegramDocument, parseAttachments=attachmentsFromRaw
}={}){
  // Telegram (quando o token existe) tem prioridade sobre o WhatsApp/CallMeBot.
  async function telegramChat(control, tg){
    if(tg.chatId) return {chatId:tg.chatId, control};
    if(control.telegramChatId) return {chatId:control.telegramChatId, control};
    const found = await discoverTg(tg.token);
    if(!found) return {chatId:"", control};
    const next = {...control, telegramChatId:found.chatId, telegramName:found.name || "", telegramLinkedAt:new Date().toISOString()};
    await writeControl(next);
    return {chatId:found.chatId, control:next};
  }
  async function deliver(texts, control){
    const tg = telegram();
    if(tg.configured){
      const linked = await telegramChat(control, tg);
      if(!linked.chatId) throw Object.assign(new Error("Abra o bot do NIR no Telegram e mande /start."), {code:"not_linked"});
      for(const text of texts) await sendTg(text, {token:tg.token, chatId:linked.chatId});
      return linked.control;
    }
    const config = settings();
    for(const text of texts) await send(text, {settings:config});
    return control;
  }
  const anyConfigured = () => telegram().configured || settings().configured;
  return async function handler(req,res){
    try{
      const params = new URL(req.url || "/","https://scir.local").searchParams;
      const relayHeader = req.headers?.["x-scir-relay-token"];
      // Anexos de um e-mail que acabou de ser avisado (conector 1.6): vão como documentos no Telegram.
      if(req.method === "POST" && relayHeader && params.get("attachments") === "1"){
        if(!relayTokenMatches(String(relayHeader))) return json(res,401,{error:"Token do conector inválido."});
        const tg = telegram();
        if(!tg.configured) return json(res,200,{sent:0, reason:"telegram_off"});
        const body = await readJson(req);
        const id = String(body.id || "").slice(0,200);
        let control = (await readControl()) || {};
        if(!id || !(control.sent || []).includes(id)) return json(res,200,{sent:0, reason:"not_notified"});
        if((control.attachmentsSent || []).includes(id)) return json(res,200,{sent:0, reason:"already_sent"});
        const linked = await telegramChat(control, tg);
        control = linked.control;
        if(!linked.chatId) return json(res,200,{sent:0, reason:"not_linked"});
        control = {...control, attachmentsSent:rememberSent(control.attachmentsSent, [id])};
        await writeControl(control);
        const subject = String(body.subject || "").slice(0,120);
        if(body.tooLarge || !body.raw){
          await sendTg(`📎 *Anexos grandes demais para o Telegram*${subject ? ` (${subject})` : ""}. Abra o e-mail no Meu NIR.`, {token:tg.token, chatId:linked.chatId});
          return json(res,200,{sent:0, reason:"too_large"});
        }
        const raw = Buffer.from(String(body.raw), "base64");
        const parsed = await parseAttachments(new Uint8Array(raw));
        let sent = 0;
        for(const file of parsed.attachments.slice(0,10)){
          try{
            await sendTgDocument({token:tg.token, chatId:linked.chatId, filename:file.filename, contentType:file.contentType, bytes:file.bytes,
              caption:`📎 ${file.filename}${(parsed.subject || subject) ? `\n${String(parsed.subject || subject).slice(0,200)}` : ""}`});
            sent += 1;
          }catch(error){
            console.error("Anexo no Telegram:", error?.message || error, error?.detail || "");
          }
        }
        return json(res,200,{sent, reason:"ok"});
      }
      if(req.method === "POST" && relayHeader && !params.get("test")){
        if(!relayTokenMatches(String(relayHeader))) return json(res,401,{error:"Token do conector inválido."});
        const config = settings();
        const body = await readJson(req);
        let control = (await readControl()) || {};
        // Sinal de vida do conector (gravado no máximo a cada 5 minutos).
        const lastPoll = new Date(control.lastPollAt || 0).getTime();
        if(!Number.isFinite(lastPoll) || Date.now() - lastPoll > 5 * 60 * 1000){
          control = {...control, lastPollAt:new Date().toISOString(), webmailOk:body.webmailOk !== false};
          await writeControl(control);
        }
        if(!Array.isArray(body.messages) || !body.messages.length) return json(res,200,{sent:0, reason:"heartbeat"});
        if(!anyConfigured()) return json(res,409,{error:"Aviso (Telegram/WhatsApp) não configurado no servidor.",code:"not_configured"});
        const row = await readPrimaryState();
        const {reason, selected} = selectMessagesToNotify(body.messages, {shift:row?.state?.shift, alreadySent:control.sent});
        if(!selected.length) return json(res,200,{sent:0, reason});
        // Registra antes de enviar: na dúvida, prefere não repetir o aviso.
        control = {...control, sent:rememberSent(control.sent, selected.map(m => m.id)), lastAttemptAt:new Date().toISOString()};
        await writeControl(control);
        try{
          control = await deliver(planWhatsappMessages(selected), control);
          await writeControl({...control, sent:rememberSent(control.sent, selected.map(m => m.id)), lastSentAt:new Date().toISOString(), lastError:null});
          return json(res,200,{sent:selected.length, reason:"ok"});
        }catch(error){
          await writeControl({...control, sent:rememberSent(control.sent, selected.map(m => m.id)), lastError:`${error.message} ${error.detail || ""}`.trim().slice(0,300), lastErrorAt:new Date().toISOString()});
          return json(res,502,{error:error.message, code:error.code || "provider"});
        }
      }
      const session = authorize(req,res);
      if(!session) return;
      if(!session.primary) return json(res,403,{error:"Apenas o login principal configura os avisos."});
      const config = settings();
      const tg = telegram();
      if(req.method === "GET"){
        const control = (await readControl()) || {};
        return json(res,200,{
          configured:config.configured || tg.configured,
          channel:tg.configured ? "telegram" : "whatsapp",
          telegramLinked:Boolean(tg.chatId || control.telegramChatId),
          telegramName:control.telegramName || "",
          phoneHint:config.phone ? `${config.phone.slice(0,5)}…${config.phone.slice(-2)}` : "",
          token:relayToken(),
          lastSentAt:control.lastSentAt || null,
          lastError:control.lastError || null,
          lastErrorAt:control.lastErrorAt || null,
          lastPollAt:control.lastPollAt || null,
          webmailOk:control.webmailOk !== false
        });
      }
      if(req.method === "POST" && params.get("test") === "1"){
        if(!anyConfigured()) return json(res,409,{error:"Cadastre o token do Telegram (ou o WhatsApp) na Vercel.",code:"not_configured"});
        const control = (await readControl()) || {};
        try{
          await deliver([`*Meu NIR · NIR CEMETRON*\nTeste: os avisos de e-mail no ${tg.configured ? "Telegram" : "WhatsApp"} estão funcionando.`], control);
        }catch(error){
          console.error("Teste do aviso:", error?.code || "", error?.message || error, error?.detail || "");
          if(error.code === "not_linked") return json(res,409,{error:"O bot ainda não recebeu o seu /start. Abra t.me/SCIR_NIR_CMT_bot, toque em Iniciar (ou envie /start) e teste de novo.", code:"not_linked"});
          return json(res,502,{error:`${error.message}${error.detail ? ` (${error.detail})` : ""}`, code:error.code || "provider"});
        }
        return json(res,200,{ok:true, channel:tg.configured ? "telegram" : "whatsapp"});
      }
      return json(res,405,{error:"Método não permitido."});
    }catch(error){
      console.error("Aviso de WhatsApp:", error?.code || "", error?.message || error);
      return json(res, error?.code === "provider" ? 502 : 500, {error:error?.message || "Falha no aviso de WhatsApp.", code:error?.code || "error"});
    }
  };
}
export default createWhatsappRelayHandler();
