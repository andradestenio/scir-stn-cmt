import {json} from "../lib/http.js";
import {requireAuth} from "../lib/auth.js";
import {readEmailContent, readEmailByUid, CHUNK_BYTES, contentError} from "../lib/email-content.js";
import {listInboxMessages} from "../lib/zimbra.js";
import {describeZimbraError} from "../lib/zimbra-errors.js";

// GET ?list=inbox                          → mensagens recentes da Caixa de entrada
// GET ?eventKey=…                          → e-mail de um aviso do plantão
// GET ?uid=…&uidValidity=…                 → qualquer e-mail da Caixa de entrada
// + &attachment=N&offset=…&sha256=…        → trecho de um anexo
export function createEmailMessageHandler({
  authorize=requireAuth, read=readEmailContent, readByUid=readEmailByUid, list=listInboxMessages
}={}){
  return async function handler(req,res){
    try{
      if(!authorize(req,res)) return;
      if(req.method !== "GET") return json(res,405,{error:"Método não permitido."});
      const params = new URL(req.url || "/","https://scir.local").searchParams;

      if(params.get("list") === "inbox") return json(res,200,await list());

      const key = params.get("eventKey");
      const uid = params.get("uid");
      const uidValidity = params.get("uidValidity");
      let result;
      if(key !== null){
        if(!key || key.length > 200 || /[\r\n\x00]/.test(key)) throw contentError(400,"Identificador de e-mail inválido.");
      }else if(!/^\d{1,10}$/.test(uid || "") || !/^\d{1,12}$/.test(uidValidity || "")){
        throw contentError(400,"Identificador de e-mail inválido.");
      }
      const part = params.get("attachment");
      const offset = params.get("offset") || "0";
      if(part !== null && (!/^\d{1,4}$/.test(part) || !/^\d{1,9}$/.test(offset))) throw contentError(400,"Anexo inválido.");
      result = key !== null ? await read(key) : await readByUid(Number(uid), uidValidity);
      if(part === null) return json(res,200,result.detail);
      const attachment = result.attachments[Number(part)];
      const meta = result.detail.attachments[Number(part)];
      if(!attachment || !meta) throw contentError(404,"Anexo não encontrado.");
      if(params.get("sha256") !== meta.sha256) throw contentError(409,"O anexo mudou. Feche e reabra o e-mail.");
      const start = Number(offset);
      if(start >= attachment.content.length && !(start === 0 && attachment.content.length === 0)) throw contentError(416,"Trecho do anexo inválido.");
      res.statusCode = 200;
      res.setHeader("Cache-Control","no-store, private");
      res.setHeader("Content-Type","application/octet-stream");
      res.setHeader("X-Content-Type-Options","nosniff");
      res.setHeader("Content-Disposition","attachment");
      return res.end(attachment.content.subarray(start,start + CHUNK_BYTES));
    }catch(error){
      if(!error?.publicMessage) console.error("Falha ao ler e-mail no Zimbra:", error?.code || "", error?.message || error);
      const problem = describeZimbraError(error);
      return json(res,problem.status,{error:problem.message, code:problem.code});
    }
  };
}
export default createEmailMessageHandler();
