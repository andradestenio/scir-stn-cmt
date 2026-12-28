import {json, readJson} from "../lib/http.js";
import {getState, putState} from "../lib/supabase.js";
import {requireAuth, userStorageKey} from "../lib/auth.js";
import {allUsernames} from "../lib/users.js";
import {backupStorageKey as backupKey} from "../lib/supabase.js";
import {findPreviousHandoff} from "../lib/handoff.js";
import {fetchDrivePdf} from "../lib/drive.js";
import {shiftWidgetSummary, shiftWidgetText} from "../lib/shift-widget.js";

function databaseErrorCode(error){
  if(error?.code) return error.code;
  if(String(error?.message || "").includes("Supabase não configurado")) return "SUPABASE_NOT_CONFIGURED";
  if(error?.status === 401 || error?.status === 403) return "SUPABASE_AUTH_FAILED";
  if(error?.status === 404 || error?.databaseCode === "42P01" || error?.databaseCode === "PGRST205") return "SUPABASE_RESOURCE_NOT_FOUND";
  if(error?.databaseCode === "42703") return "SUPABASE_SCHEMA_INVALID";
  if(error?.status === 400) return "SUPABASE_REQUEST_REJECTED";
  if(error?.status === 408 || error?.status === 504) return "SUPABASE_TIMEOUT";
  if(error?.status === 429) return "SUPABASE_RATE_LIMITED";
  if(error?.status >= 500) return "SUPABASE_SERVICE_UNAVAILABLE";
  return "SUPABASE_UNAVAILABLE";
}

function databaseErrorMessage(code){
  const messages = {
    SUPABASE_NOT_CONFIGURED:"As variáveis SUPABASE_URL e SUPABASE_SECRET_KEY não estão configuradas na Vercel.",
    SUPABASE_CONFIGURATION_INVALID:"A URL configurada para o Supabase é inválida.",
    SUPABASE_PUBLIC_KEY_NOT_ALLOWED:"Foi configurada uma chave pública. Use a Secret key iniciada por sb_secret_.",
    SUPABASE_AUTH_FAILED:"O Supabase rejeitou a chave configurada.",
    SUPABASE_RESOURCE_NOT_FOUND:"A tabela public.app_state não foi encontrada no Supabase.",
    SUPABASE_SCHEMA_INVALID:"A tabela app_state está desatualizada. Execute novamente o arquivo supabase/schema.sql.",
    SUPABASE_REQUEST_REJECTED:"O Supabase rejeitou a consulta. Verifique a tabela app_state.",
    SUPABASE_TIMEOUT:"O Supabase não respondeu dentro do tempo esperado.",
    SUPABASE_RATE_LIMITED:"O Supabase limitou temporariamente as solicitações.",
    SUPABASE_NETWORK_ERROR:"A função da Vercel não conseguiu alcançar o Supabase.",
    SUPABASE_INVALID_RESPONSE:"O Supabase devolveu uma resposta inválida.",
    SUPABASE_SERVICE_UNAVAILABLE:"O serviço do Supabase está temporariamente indisponível.",
    SUPABASE_UNAVAILABLE:"Não foi possível concluir a comunicação com o Supabase."
  };
  return messages[code] || messages.SUPABASE_UNAVAILABLE;
}

function databaseHttpStatus(code){
  if(code === "SUPABASE_REQUEST_REJECTED" || code === "SUPABASE_CONFIGURATION_INVALID" || code === "SUPABASE_PUBLIC_KEY_NOT_ALLOWED") return 400;
  if(code === "SUPABASE_AUTH_FAILED") return 502;
  if(code === "SUPABASE_RESOURCE_NOT_FOUND" || code === "SUPABASE_SCHEMA_INVALID") return 503;
  if(code === "SUPABASE_RATE_LIMITED") return 429;
  return 503;
}

const countOf = st => (Array.isArray(st?.records) ? st.records.length : 0) + (Array.isArray(st?.history) ? st.history.reduce((n, item) => n + 1 + (Array.isArray(item?.records) ? item.records.length : 0), 0) : 0);
export function needsBackup(current, incoming){
  if(!current || typeof current !== "object") return false;
  if(countOf(current) === 0) return false;
  if((current.shift?.id || "") !== (incoming?.shift?.id || "") && !(Array.isArray(incoming?.history) && incoming.history.some(item => item?.shift?.id === current.shift?.id))) return true;
  return countOf(incoming) < countOf(current);
}
// Uma cópia a cada 10 minutos no máximo (a mais recente daquela janela).
export function backupStamp(now=new Date()){
  const p = n => String(n).padStart(2, "0");
  return `${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}${p(now.getUTCHours())}${p(Math.floor(now.getUTCMinutes() / 10) * 10)}`;
}

export function createStateHandler({authorize=requireAuth, read=getState, write=putState, users=() => allUsernames(), keyFor=userStorageKey, drivePdf=fetchDrivePdf}={}){
  return async function handler(req, res){
  // Widget do iPhone (1) e Atalho do Apple Watch (texto): resumo público e somente leitura do plantão do login principal.
  // Sai antes do login porque o widget não guarda senha; não contém dado de paciente.
  const widget = req.method === "GET" ? new URL(req.url || "/", "https://scir.local").searchParams.get("widget") : null;
  if(widget === "1" || widget === "texto"){
    try{
      const row = await read("");
      const summary = shiftWidgetSummary(row?.state);
      if(widget === "1") return json(res, 200, summary);
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      return res.end(shiftWidgetText(summary));
    }catch(error){
      console.error("Resumo do widget:", error?.message || error);
      return json(res, 503, {error:"Resumo indisponível."});
    }
  }
  try{
    const session = authorize(req,res);
    if(!session) return;
    const ownKey = keyFor(session.username);
    if(ownKey === null) return json(res, 403, {error:"Login não autorizado.", code:"AUTH_FORBIDDEN"});
    const params = new URL(req.url || "/", "https://scir.local").searchParams;
    if(req.method === "GET"){
      // Somente o login principal consulta outros logins, e apenas para leitura.
      if(params.get("users") === "1"){
        if(!session.primary) return json(res, 403, {error:"Apenas o login principal pode consultar outros logins.", code:"AUTH_FORBIDDEN"});
        return json(res, 200, {users:await users()});
      }
      if(params.get("all") === "1"){
        if(!session.primary) return json(res, 403, {error:"Apenas o login principal pode consultar outros logins.", code:"AUTH_FORBIDDEN"});
        const list = [];
        for(const user of await users()){
          const row = await read(keyFor(user.username));
          list.push({username:user.username, primary:user.primary, exists:Boolean(row), state:row?.state || null, updatedAt:row?.updated_at || null});
        }
        return json(res, 200, {users:list});
      }
      // Escala por link do Google Drive: o servidor baixa o PDF (o navegador não consegue por CORS).
      if(params.get("drivePdf")){
        const result = await drivePdf(params.get("drivePdf"));
        if(!result.ok) return json(res, result.status || 400, {error:result.error});
        return json(res, 200, {fileName:result.fileName, base64:result.base64});
      }
      // Escalas compartilhadas: a escala do NIR e as dos outros setores enviadas em qualquer login
      // (a mais recente de cada), para todos os plantonistas usarem a mesma.
      if(params.get("scales") === "1"){
        let nirScale = null;
        const sectors = new Map();
        const newer = (a, b) => new Date(a?.importedAt || 0).getTime() > new Date(b?.importedAt || 0).getTime();
        for(const user of await users()){
          const row = await read(keyFor(user.username));
          const st = row?.state;
          if(st?.nirScale?.people?.length && (!nirScale || newer(st.nirScale, nirScale))) nirScale = st.nirScale;
          (Array.isArray(st?.sectorScales) ? st.sectorScales : []).forEach(scale => {
            if(!scale?.people?.length || !scale.sector) return;
            const key = `${String(scale.sector).toLowerCase()}|${scale.month}|${scale.year}`;
            if(!sectors.has(key) || newer(scale, sectors.get(key))) sectors.set(key, scale);
          });
        }
        return json(res, 200, {nirScale, sectorScales:[...sectors.values()]});
      }
      // Passagem de plantão: qualquer login vê quem passou o plantão anterior e o que ficou
      // em aberto — só isso; o restante dos dados de cada login continua separado.
      if(params.get("handoff") === "1"){
        const states = [];
        for(const user of await users()){
          const row = await read(keyFor(user.username));
          if(row?.state) states.push(row.state);
        }
        return json(res, 200, findPreviousHandoff(states, {startedAt:params.get("startedAt"), excludeShiftId:params.get("shiftId")}));
      }
      const target = params.get("user");
      let key = ownKey;
      if(target){
        const targetKey = keyFor(target);
        if(targetKey === null) return json(res, 404, {error:"Login não encontrado."});
        if(targetKey !== ownKey && !session.primary) return json(res, 403, {error:"Apenas o login principal pode consultar outros logins.", code:"AUTH_FORBIDDEN"});
        key = targetKey;
      }
      const row = await read(key);
      return json(res, 200, row ? {exists:true, state:row.state, updatedAt:row.updated_at} : {exists:false});
    }
    if(req.method === "PUT"){
      // Cada login grava somente a própria linha, sem exceção.
      if(params.get("user")) return json(res, 403, {error:"Os dados de outro login são somente leitura.", code:"READ_ONLY"});
      const body = await readJson(req);
      if(!body.state || typeof body.state !== "object" || Array.isArray(body.state)) return json(res, 400, {error:"Estado inválido."});
      // Nunca grava num login os dados marcados como de outro login.
      if(body.state.owner && String(body.state.owner).trim().toLowerCase() !== String(session.username).trim().toLowerCase()){
        return json(res, 409, {error:"Estes dados pertencem a outro login e não foram gravados. Recarregue a página.", code:"FOREIGN_STATE"});
      }
      // Antes de gravar algo que troca o plantão ou tem menos registros/histórico, guarda uma cópia do anterior.
      try{
        const current = (await read(ownKey))?.state;
        if(needsBackup(current, body.state)) await write(current, backupKey(ownKey, backupStamp()));
      }catch(error){
        console.error("Cópia de segurança não gravada:", error?.message || error);
      }
      const row = await write(body.state, ownKey);
      return json(res, 200, {ok:true, updatedAt:row?.updated_at || new Date().toISOString()});
    }
    return json(res, 405, {error:"Método não permitido."});
  }catch(error){
    console.error(error);
    const code = databaseErrorCode(error);
    return json(res, databaseHttpStatus(code), {
      error:databaseErrorMessage(code),
      code
    });
  }
}
}

export default createStateHandler();
