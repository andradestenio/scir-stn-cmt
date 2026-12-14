import {json, readJson} from "../lib/http.js";
import {requireAuth} from "../lib/auth.js";
import {getState, getControlRow, putControlRow} from "../lib/supabase.js";
import {
  WHATSAPP_CONTROL_ID, whatsappSettings, relayToken, relayTokenMatches,
  composeWhatsappText, planWhatsappMessages, sendWhatsapp, selectMessagesToNotify, rememberSent
} from "../lib/whatsapp.js";

// GET  ?config=1  (login principal) → token do conector e situação da configuração
// POST ?test=1    (login principal) → mensagem de teste
// POST            (conector, cabeçalho X-SCIR-Relay-Token) → {messages:[{id,sender,receivedAt}]}
export function createWhatsappRelayHandler({
  authorize=requireAuth, readPrimaryState=() => getState(""), readControl=() => getControlRow(WHATSAPP_CONTROL_ID),
  writeControl=state => putControlRow(WHATSAPP_CONTROL_ID, state), send=sendWhatsapp, settings=() => whatsappSettings()
}={}){
  return async function handler(req,res){
    try{
      const params = new URL(req.url || "/","https://scir.local").searchParams;
      const relayHeader = req.headers?.["x-scir-relay-token"];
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
        if(!config.configured) return json(res,409,{error:"WhatsApp não configurado no servidor.",code:"not_configured"});
        const row = await readPrimaryState();
        const {reason, selected} = selectMessagesToNotify(body.messages, {shift:row?.state?.shift, alreadySent:control.sent});
        if(!selected.length) return json(res,200,{sent:0, reason});
        // Registra antes de enviar: na dúvida, prefere não repetir o aviso.
        await writeControl({...control, sent:rememberSent(control.sent, selected.map(m => m.id)), lastAttemptAt:new Date().toISOString()});
        try{
          for(const text of planWhatsappMessages(selected)) await send(text, {settings:config});
          await writeControl({...control, sent:rememberSent(control.sent, selected.map(m => m.id)), lastSentAt:new Date().toISOString(), lastError:null});
          return json(res,200,{sent:selected.length, reason:"ok"});
        }catch(error){
          await writeControl({...control, sent:rememberSent(control.sent, selected.map(m => m.id)), lastError:`${error.message} ${error.detail || ""}`.trim().slice(0,300), lastErrorAt:new Date().toISOString()});
          return json(res,502,{error:error.message, code:error.code || "provider"});
        }
      }
      const session = authorize(req,res);
      if(!session) return;
      if(!session.primary) return json(res,403,{error:"Apenas o login principal configura o WhatsApp."});
      const config = settings();
      if(req.method === "GET"){
        const control = (await readControl()) || {};
        return json(res,200,{
          configured:config.configured,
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
        if(!config.configured) return json(res,409,{error:"Cadastre WHATSAPP_PHONE e CALLMEBOT_APIKEY na Vercel.",code:"not_configured"});
        await send("SCIR · NIR CEMETRON\nTeste: os avisos de e-mail no WhatsApp estão funcionando.", {settings:config});
        return json(res,200,{ok:true});
      }
      return json(res,405,{error:"Método não permitido."});
    }catch(error){
      console.error("Aviso de WhatsApp:", error?.code || "", error?.message || error);
      return json(res, error?.code === "provider" ? 502 : 500, {error:error?.message || "Falha no aviso de WhatsApp.", code:error?.code || "error"});
    }
  };
}
export default createWhatsappRelayHandler();
