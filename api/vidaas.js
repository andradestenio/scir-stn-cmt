import {json, readJson} from "../lib/http.js";
import {requireAuth} from "../lib/auth.js";
import {getControlRow, putControlRow} from "../lib/supabase.js";
import {
  VIDAAS_APP_ROW, vidaasUserRow, ALLOWED_HOURS, validCpf, onlyDigits, maskCpf,
  registerApplication, startPushAuthorization, pollPushAuthorization, discoverCertificate, signerFromCertificate, signHash
} from "../lib/vidaas.js";
import {signPdf} from "../lib/pdf-sign.js";
import {renderDocumentPdf} from "../lib/pdf-render.js";

// Profissão e conselho de quem assina (ex.: "Médico, CRM/RO 6.115"), vindos do perfil do Meu NIR.
function signerRoleText(value){
  return String(value || "").replace(/[<>"'`\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 80);
}

// GET  /api/vidaas                 → situação da assinatura deste login
// POST /api/vidaas?action=setup    → cadastra o Meu NIR no VIDaaS (login principal, uma vez)
// POST /api/vidaas?action=authorize {cpf?, hours} → pede aprovação no celular (sessão de X horas)
// POST /api/vidaas?action=poll     → confere se foi aprovado
// POST /api/vidaas?action=sign     {pdf(base64), filename} → devolve o PDF assinado
// POST /api/vidaas?action=signHtml {html, filename} → gera o PDF do documento e devolve assinado
// POST /api/vidaas?action=renderHtml {html} → gera o PDF do documento sem assinatura
// POST /api/vidaas?action=revoke   → encerra a sessão de assinatura neste Meu NIR

const APP_URL = "https://scir-stn-cmt.vercel.app/";

export function createVidaasHandler({authorize=requireAuth, readRow=getControlRow, writeRow=putControlRow, provider={}}={}){
  const api = {registerApplication, startPushAuthorization, pollPushAuthorization, discoverCertificate, signHash, signPdf, renderDocumentPdf, ...provider};
  // getControlRow já devolve o próprio estado guardado (não a linha inteira).
  const readState = async id => (await readRow(id)) || {};

  function publicStatus(app, user){
    const authorized = Boolean(user.accessToken && new Date(user.expiresAt).getTime() > Date.now());
    return {
      configured:Boolean(app.clientId),
      cpfSet:Boolean(user.cpf), cpfMasked:maskCpf(user.cpf),
      authorized, expiresAt:authorized ? user.expiresAt : null,
      pending:Boolean(user.pending && !authorized && Date.now() - new Date(user.pending.startedAt).getTime() < 5 * 60000),
      signerName:user.signerName || null,
      hoursOptions:ALLOWED_HOURS
    };
  }

  return async function handler(req, res){
    try{
      const session = authorize(req, res);
      if(!session) return;
      const params = new URL(req.url || "/", "https://scir.local").searchParams;
      const action = params.get("action") || "";
      const userId = vidaasUserRow(session.username);
      const app = await readState(VIDAAS_APP_ROW);
      const user = await readState(userId);

      if(req.method === "GET") return json(res, 200, publicStatus(app, user));
      if(req.method !== "POST") return json(res, 405, {error:"Método não permitido."});
      const body = await readJson(req).catch(() => ({}));

      // PDF do documento sem assinatura (para anexar em e-mail quando não se quer assinar).
      if(action === "renderHtml"){
        const html = String(body.html || "");
        if(html.length < 50 || html.length > 4_200_000) return json(res, 400, {error:"Documento vazio ou grande demais.", code:"html_size"});
        try{
          const pdf = await api.renderDocumentPdf(html, null);
          return json(res, 200, {pdf:Buffer.from(pdf).toString("base64")});
        }catch(error){
          return json(res, 502, {error:error.message || "Não foi possível gerar o PDF.", code:"render_failed"});
        }
      }


      if(action === "setup"){
        if(!session.primary) return json(res, 403, {error:"Só o login principal ativa a assinatura no Meu NIR."});
        if(app.clientId) return json(res, 200, {ok:true, already:true});
        const email = String(body.email || "").trim();
        if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json(res, 400, {error:"Informe um e-mail válido para contato do VIDaaS."});
        const registered = await api.registerApplication({email, appUrl:APP_URL});
        await writeRow(VIDAAS_APP_ROW, registered);
        return json(res, 200, {ok:true});
      }

      if(!app.clientId) return json(res, 409, {error:"A assinatura VIDaaS ainda não foi ativada no Meu NIR.", code:"not_configured"});

      if(action === "authorize"){
        const cpf = body.cpf ? onlyDigits(body.cpf) : user.cpf;
        if(!validCpf(cpf)) return json(res, 400, {error:"Informe um CPF válido (o mesmo do certificado VIDaaS)."});
        const hours = Number(body.hours);
        if(!ALLOWED_HOURS.includes(hours)) return json(res, 400, {error:"Escolha 4, 8, 12 ou 24 horas."});
        const pending = await api.startPushAuthorization({app, cpf, hours});
        await writeRow(userId, {...user, cpf, pending, accessToken:null, expiresAt:null});
        return json(res, 200, {pending:true});
      }

      if(action === "poll"){
        if(!user.pending) return json(res, 200, publicStatus(app, user));
        if(Date.now() - new Date(user.pending.startedAt).getTime() > 5 * 60000){
          await writeRow(userId, {...user, pending:null});
          return json(res, 200, {...publicStatus(app, {...user, pending:null}), timedOut:true});
        }
        const result = await api.pollPushAuthorization({app, pending:user.pending});
        if(result.state === "pending") return json(res, 200, publicStatus(app, user));
        if(result.state === "denied"){
          await writeRow(userId, {...user, pending:null});
          return json(res, 200, {...publicStatus(app, {...user, pending:null}), denied:true});
        }
        const cert = await api.discoverCertificate({accessToken:result.accessToken}).catch(() => null);
        const info = cert ? signerFromCertificate(cert.pem) : null;
        const next = {...user, pending:null, accessToken:result.accessToken, expiresAt:result.expiresAt,
          certificateAlias:cert?.alias || null, signerName:info?.name || user.signerName || null};
        await writeRow(userId, next);
        return json(res, 200, publicStatus(app, next));
      }

      if(action === "revoke"){
        await writeRow(userId, {...user, pending:null, accessToken:null, expiresAt:null});
        return json(res, 200, {ok:true});
      }

      if(action === "signHtml"){
        const status = publicStatus(app, user);
        if(!status.authorized) return json(res, 401, {error:"Autorize a assinatura VIDaaS antes de assinar.", code:"not_authorized"});
        const html = String(body.html || "");
        if(html.length < 50 || html.length > 4_200_000) return json(res, 400, {error:"Documento vazio ou grande demais.", code:"html_size"});
        const signedAt = new Date().toISOString();
        const signerName = user.signerName || "Titular do certificado";
        const role = signerRoleText(body.role);
        try{
          const pdf = await api.renderDocumentPdf(html, {signerName, crm:role, cpfMasked:maskCpf(user.cpf), signedAt});
          const signed = await api.signPdf(pdf, {
            signerName, cpfMasked:maskCpf(user.cpf), signedAt, stamp:false,
            signHash:hash => api.signHash({accessToken:user.accessToken, hash, alias:user.certificateAlias})
          });
          return json(res, 200, {pdf:Buffer.from(signed).toString("base64"), signerName});
        }catch(error){
          if(error.code === "vidaas_expired") await writeRow(userId, {...user, accessToken:null, expiresAt:null});
          const code = error.code || "render_failed";
          return json(res, code === "vidaas_expired" ? 401 : 502, {error:error.message || "Não foi possível gerar o PDF assinado.", code});
        }
      }

      if(action === "sign"){
        const status = publicStatus(app, user);
        if(!status.authorized) return json(res, 401, {error:"Autorize a assinatura VIDaaS antes de assinar.", code:"not_authorized"});
        const pdf = Buffer.from(String(body.pdf || ""), "base64");
        try{
          const signed = await api.signPdf(pdf, {
            signerName:user.signerName || "Titular do certificado",
            role:signerRoleText(body.role),
            cpfMasked:maskCpf(user.cpf),
            signHash:hash => api.signHash({accessToken:user.accessToken, hash, alias:user.certificateAlias})
          });
          return json(res, 200, {pdf:Buffer.from(signed).toString("base64"), signerName:user.signerName || null});
        }catch(error){
          if(error.code === "vidaas_expired") await writeRow(userId, {...user, accessToken:null, expiresAt:null});
          const status = ["pdf_size","pdf_invalid","pdf_signed"].includes(error.code) ? 400 : error.code === "vidaas_expired" ? 401 : 502;
          return json(res, status, {error:error.message || "Não foi possível assinar o PDF.", code:error.code || "sign_failed"});
        }
      }

      return json(res, 400, {error:"Ação desconhecida."});
    }catch(error){
      console.error("vidaas", error?.message || error);
      return json(res, error.code?.startsWith?.("vidaas") ? 502 : 500, {error:error.message || "Falha na assinatura VIDaaS.", code:error.code || "vidaas_failed"});
    }
  };
}

export default createVidaasHandler();
