import {json,readJson} from "../../lib/http.js";
import {
  authConfiguration,
  sessionFromRequest,
  verifyCredentials,
  hashPassword,
  newPasswordProblem,
  normalizedLogin,
  PASSWORD_CONTROL_ID
} from "../../lib/auth.js";
import {getControlRow,putControlRow} from "../../lib/supabase.js";

// GET: sessão atual. POST {action:"changePassword", currentPassword, newPassword}: o próprio usuário troca a senha.
export function createSessionHandler({readControl=() => getControlRow(PASSWORD_CONTROL_ID), writeControl=state => putControlRow(PASSWORD_CONTROL_ID,state)}={}){
  return async function handler(req,res){
    res.setHeader("Cache-Control","no-store");
    const config = authConfiguration();
    if(!config.ready){
      return json(res,503,{
        authenticated:false,
        error:"O acesso seguro ainda não foi configurado na Vercel.",
        code:"AUTH_NOT_CONFIGURED"
      });
    }
    const session = sessionFromRequest(req);
    if(!session){
      return json(res,401,{authenticated:false,code:"AUTH_REQUIRED",error:"Sua sessão expirou. Entre de novo."});
    }
    if(req.method === "GET"){
      return json(res,200,{
        authenticated:true,
        user:{username:session.username,primary:Boolean(session.primary)},
        expiresAt:new Date(session.expiresAt * 1000).toISOString()
      });
    }
    if(req.method !== "POST") return json(res,405,{error:"Método não permitido."});
    try{
      const body = await readJson(req);
      if(body.action !== "changePassword") return json(res,400,{error:"Ação inválida."});
      const current = String(body.currentPassword || "").slice(0,512);
      const next = String(body.newPassword || "").slice(0,512);
      const control = (await readControl()) || {};
      const users = control.users || {};
      if(!verifyCredentials(session.username,current,users).ok) return json(res,403,{error:"A senha atual não confere.",code:"AUTH_INVALID_CREDENTIALS"});
      const problem = newPasswordProblem(next,current);
      if(problem) return json(res,400,{error:problem});
      users[normalizedLogin(session.username)] = {hash:hashPassword(next),changedAt:new Date().toISOString()};
      await writeControl({...control,users});
      return json(res,200,{ok:true});
    }catch(error){
      console.error("Falha ao trocar a senha:",error?.message || error);
      return json(res,500,{error:"Não foi possível trocar a senha agora. Tente de novo."});
    }
  };
}

export default createSessionHandler();
