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
import {getControlRow,putControlRow,getState,putState,backupStorageKey} from "../../lib/supabase.js";
import {userStorageKey} from "../../lib/auth.js";
import {USERS_CONTROL_ID,SECTIONS,MAX_MANAGED_USERS,cleanSections,sectionsFor,validLoginName} from "../../lib/users.js";

// GET: sessão atual (+ seções liberadas). POST {action}:
//  - changePassword: o próprio usuário troca a senha.
//  - listUsers / saveUser / setPassword / resetPassword / removeUser: só o login principal (administração).
export function createSessionHandler({
  readControl=() => getControlRow(PASSWORD_CONTROL_ID), writeControl=state => putControlRow(PASSWORD_CONTROL_ID,state),
  readUsers=() => getControlRow(USERS_CONTROL_ID), writeUsers=state => putControlRow(USERS_CONTROL_ID,state),
  readState=key => getState(key), writeState=(state,key) => putState(state,key)
}={}){
  const loadDirectory = async () => { try{ return (await readUsers())?.users || {}; }catch{ return {}; } };
  return async function handler(req,res){
    res.setHeader("Cache-Control","no-store");
    const config = authConfiguration();
    if(!config.ready){
      return json(res,503,{authenticated:false,error:"O acesso seguro ainda não foi configurado na Vercel.",code:"AUTH_NOT_CONFIGURED"});
    }
    const session = sessionFromRequest(req);
    if(!session){
      return json(res,401,{authenticated:false,code:"AUTH_REQUIRED",error:"Sua sessão expirou. Entre de novo."});
    }
    const directory = await loadDirectory();
    const entry = directory[normalizedLogin(session.username)];
    // Acesso bloqueado (ou usuário criado no Meu NIR que foi removido): a sessão deixa de valer.
    if(!session.primary && (entry?.disabled || (session.managed && !entry?.hash))){
      return json(res,401,{authenticated:false,code:"AUTH_BLOCKED",error:"Seu acesso ao Meu NIR foi bloqueado pelo administrador."});
    }
    if(req.method === "GET"){
      return json(res,200,{
        authenticated:true,
        user:{username:session.username,primary:Boolean(session.primary)},
        sections:sectionsFor(session.username,session,directory),
        expiresAt:new Date(session.expiresAt * 1000).toISOString()
      });
    }
    if(req.method !== "POST") return json(res,405,{error:"Método não permitido."});
    try{
      const body = await readJson(req);
      if(body.action === "changePassword") return changeOwnPassword(body,session,res,directory);
      if(!session.primary) return json(res,403,{error:"Apenas o administrador pode gerenciar usuários.",code:"AUTH_FORBIDDEN"});
      return adminAction(body,res,directory);
    }catch(error){
      console.error("Falha na sessão/administração:",error?.message || error);
      return json(res,500,{error:"Não foi possível concluir agora. Tente de novo."});
    }
  };

  async function changeOwnPassword(body,session,res,directory){
    const current = String(body.currentPassword || "").slice(0,512);
    const next = String(body.newPassword || "").slice(0,512);
    const control = (await readControl()) || {};
    const overrides = control.users || {};
    if(!verifyCredentials(session.username,current,overrides,directory).ok) return json(res,403,{error:"A senha atual não confere.",code:"AUTH_INVALID_CREDENTIALS"});
    const problem = newPasswordProblem(next,current);
    if(problem) return json(res,400,{error:problem});
    const login = normalizedLogin(session.username);
    if(session.managed){
      directory[login] = {...directory[login], hash:hashPassword(next), updatedAt:new Date().toISOString()};
      await writeUsers({users:directory, updatedAt:new Date().toISOString()});
    }else{
      overrides[login] = {hash:hashPassword(next),changedAt:new Date().toISOString()};
      await writeControl({...control,users:overrides});
    }
    return json(res,200,{ok:true});
  }

  async function adminAction(body,res,directory){
    const builtin = new Map(config().users.map(user => [user.normalized,user]));
    const passwords = (await readControl()) || {};
    const overrides = passwords.users || {};
    const save = () => writeUsers({users:directory, updatedAt:new Date().toISOString()});
    const list = () => {
      const rows = [...builtin.values()].map(user => ({
        username:user.username, login:user.normalized, primary:user.slot === 1, builtin:true,
        disabled:user.slot !== 1 && Boolean(directory[user.normalized]?.disabled),
        sections:user.slot === 1 ? null : sectionsFor(user.username,{},directory),
        passwordChanged:Boolean(overrides[user.normalized]?.hash)
      }));
      Object.entries(directory).forEach(([login,entry]) => {
        if(builtin.has(login) || !entry?.hash) return;
        rows.push({username:entry.username || login, login, primary:false, builtin:false, disabled:Boolean(entry.disabled), sections:sectionsFor(login,{},directory), passwordChanged:false, createdAt:entry.createdAt || null});
      });
      return rows;
    };
    const action = body.action;
    if(action === "listUsers") return json(res,200,{users:list(), sections:SECTIONS});
    const name = String(body.username || "").trim();
    const login = normalizedLogin(name);
    const isBuiltin = builtin.has(login);
    const existing = directory[login];
    if(isBuiltin && builtin.get(login).slot === 1) return json(res,400,{error:"O login do administrador não pode ser alterado aqui."});
    if(action === "saveUser"){
      const isNew = !isBuiltin && !existing?.hash;
      if(isNew){
        if(!validLoginName(name)) return json(res,400,{error:"Use de 3 a 40 letras, números, ponto, hífen ou sublinhado no login (sem espaços)."});
        const managedCount = Object.entries(directory).filter(([key,entry]) => !builtin.has(key) && entry?.hash).length;
        if(managedCount >= MAX_MANAGED_USERS) return json(res,400,{error:`Limite de ${MAX_MANAGED_USERS} usuários criados no Meu NIR.`});
        const problem = newPasswordProblem(body.password);
        if(problem) return json(res,400,{error:problem});
      }
      directory[login] = {
        ...existing,
        username:isBuiltin ? builtin.get(login).username : (existing?.username || name),
        ...(isNew ? {hash:hashPassword(body.password), createdAt:new Date().toISOString()} : {}),
        disabled:Boolean(body.disabled),
        sections:body.sections === null ? null : cleanSections(body.sections),
        updatedAt:new Date().toISOString()
      };
      await save();
      return json(res,200,{ok:true, users:list()});
    }
    if(!isBuiltin && !existing?.hash) return json(res,404,{error:"Usuário não encontrado."});
    if(action === "setPassword"){
      const problem = newPasswordProblem(body.password);
      if(problem) return json(res,400,{error:problem});
      if(isBuiltin){
        overrides[login] = {hash:hashPassword(body.password),changedAt:new Date().toISOString(),byAdmin:true};
        await writeControl({...passwords,users:overrides});
      }else{
        directory[login] = {...existing, hash:hashPassword(body.password), updatedAt:new Date().toISOString()};
        await save();
      }
      return json(res,200,{ok:true, users:list()});
    }
    if(action === "resetPassword"){
      if(!isBuiltin) return json(res,400,{error:"Use “Definir senha” para usuários criados no Meu NIR."});
      delete overrides[login];
      await writeControl({...passwords,users:overrides});
      return json(res,200,{ok:true, users:list()});
    }
    // Apaga os dados (registros, histórico, censo, calendário…) de um login, guardando antes uma cópia de segurança.
    if(action === "resetUserData"){
      const key = userStorageKey(isBuiltin ? builtin.get(login).username : name);
      if(key === null || key === "") return json(res,400,{error:"Login inválido."});
      const current = (await readState(key))?.state;
      const stamp = new Date().toISOString().replace(/\D/g,"").slice(0,14);
      if(current) await writeState(current, backupStorageKey(key, `reset-${stamp}`));
      const now = new Date().toISOString();
      await writeState({resetAt:now, owner:isBuiltin ? builtin.get(login).username : (existing?.username || name)}, key);
      return json(res,200,{ok:true, backup:Boolean(current), users:list()});
    }
    if(action === "removeUser"){
      if(isBuiltin) return json(res,400,{error:"Logins cadastrados na Vercel não podem ser removidos aqui; bloqueie o acesso."});
      delete directory[login];
      await save();
      return json(res,200,{ok:true, users:list()});
    }
    return json(res,400,{error:"Ação inválida."});
  }
}

function config(){ return authConfiguration(); }

export default createSessionHandler();
