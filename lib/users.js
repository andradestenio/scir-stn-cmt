// Usuários e permissões administrados no Meu NIR (pelo login principal).
// Linha de controle no Supabase: {users:{<login>:{username, hash?, disabled, sections, createdAt, updatedAt}}}.
// - Logins da Vercel: podem ser bloqueados e ter as seções limitadas (a senha continua na Vercel ou trocada pelo usuário).
// - Logins criados aqui: têm a senha (hash scrypt) guardada nesta linha.
import {getControlRow, putControlRow} from "./supabase.js";
import {authConfiguration, normalizedLogin} from "./auth.js";

export const USERS_CONTROL_ID = "nir-cemetron-users";
export const MAX_MANAGED_USERS = 20;
// Seções que podem ser liberadas ou não. Dashboard e Configurações ficam sempre disponíveis.
export const SECTIONS = {
  registros:"Novo registro", caixaEntrada:"Caixa de entrada", demandasGrupos:"Demandas WhatsApp", relatorioPlantao:"Relatório do plantão",
  historicoPlantoes:"Histórico de plantões", estatisticas:"Estatísticas", calendarioPlantoes:"Meus plantões",
  consultarEscalas:"Consultar escalas", assinatura:"Assinatura VIDaaS", sbar:"Relatório SBAR",
  ocupacaoHospub:"Ocupação Hospub", mensagensPadrao:"Mensagens padrão"
};

export function cleanSections(list){
  if(list === null || list === undefined) return null;
  return [...new Set((Array.isArray(list) ? list : []).filter(key => Object.hasOwn(SECTIONS, key)))];
}

export async function readDirectory(read=() => getControlRow(USERS_CONTROL_ID)){
  try{ return (await read())?.users || {}; }
  catch(error){ console.error("Usuários administrados indisponíveis:", error?.message || error); return {}; }
}

export async function writeDirectory(users, write=state => putControlRow(USERS_CONTROL_ID, state)){
  await write({users, updatedAt:new Date().toISOString()});
}

// Todos os logins ativos (Vercel + criados no Meu NIR), para leituras entre logins (passagem, escalas).
export async function allUsernames(read){
  const config = authConfiguration();
  const directory = await readDirectory(read);
  const list = config.users.filter(user => user.slot === 1 || !directory[user.normalized]?.disabled).map(user => ({username:user.username, primary:user.slot === 1}));
  const env = new Set(config.users.map(user => user.normalized));
  Object.entries(directory).forEach(([login, entry]) => {
    if(!env.has(login) && entry?.hash && !entry.disabled) list.push({username:entry.username || login, primary:false});
  });
  return list;
}

// Seções liberadas para um login (null = todas).
export function sectionsFor(username, {primary=false}={}, directory={}){
  if(primary) return null;
  const entry = directory[normalizedLogin(username)];
  return entry && Array.isArray(entry.sections) ? cleanSections(entry.sections) : null;
}

export function validLoginName(name){
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]{2,39}$/.test(String(name || ""));
}
