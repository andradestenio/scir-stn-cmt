import {
  createHash,
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual
} from "node:crypto";
import {json} from "./http.js";

export const SESSION_COOKIE_NAME = "scir_session";
export const SESSION_MAX_AGE_SECONDS = 24 * 60 * 60;

function cleanEnvironmentValue(value){
  const cleaned = String(value || "").trim();
  if(cleaned.length >= 2 && ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'")))){
    return cleaned.slice(1,-1).trim();
  }
  return cleaned;
}

function configuredSessionSecret(){
  return cleanEnvironmentValue(process.env.SESSION_SECRET);
}

function normalizeUsername(value){
  return String(value || "").trim().normalize("NFKC").toLocaleLowerCase("pt-BR");
}

function safeEqualText(left, right){
  const leftDigest = createHash("sha256").update(String(left)).digest();
  const rightDigest = createHash("sha256").update(String(right)).digest();
  return timingSafeEqual(leftDigest, rightDigest);
}

function verifyScryptPassword(password, encodedHash){
  const [algorithm,saltEncoded,hashEncoded] = String(encodedHash || "").split("$");
  if(algorithm !== "scrypt" || !saltEncoded || !hashEncoded) return false;
  try{
    const salt = Buffer.from(saltEncoded,"base64url");
    const expected = Buffer.from(hashEncoded,"base64url");
    if(!salt.length || expected.length < 32 || expected.length > 128) return false;
    const actual = scryptSync(String(password || ""),salt,expected.length);
    return timingSafeEqual(actual,expected);
  }catch{
    return false;
  }
}

// Usuários autorizados. O principal usa ADMIN_USERNAME / ADMIN_PASSWORD (ou
// ADMIN_PASSWORD_HASH). Os adicionais usam o mesmo padrão com sufixo _2 e _3,
// por exemplo ADMIN_USERNAME_2 / ADMIN_PASSWORD_2.
export const MAX_USERS = 3;

function configuredUsers(){
  const users = [];
  for(let index = 1; index <= MAX_USERS; index++){
    const suffix = index === 1 ? "" : `_${index}`;
    const username = cleanEnvironmentValue(process.env[`ADMIN_USERNAME${suffix}`]);
    const password = cleanEnvironmentValue(process.env[`ADMIN_PASSWORD${suffix}`]);
    const passwordHash = cleanEnvironmentValue(process.env[`ADMIN_PASSWORD_HASH${suffix}`]);
    if(index > 1 && !username) continue;
    users.push({slot:index, username, normalized:normalizeUsername(username), password, passwordHash});
  }
  return users;
}

export function authConfiguration(){
  const users = configuredUsers();
  const primary = users[0];
  const sessionSecret = configuredSessionSecret();
  const missing = [];
  if(!primary.username) missing.push("ADMIN_USERNAME");
  if(!primary.password && !primary.passwordHash) missing.push("ADMIN_PASSWORD");
  if(sessionSecret.length < 32) missing.push("SESSION_SECRET");
  // Usuário adicional sem senha fica desativado (nunca entra sem senha).
  const activeUsers = users.filter(user => user.username && (user.password || user.passwordHash));
  const seen = new Set();
  const uniqueUsers = activeUsers.filter(user => !seen.has(user.normalized) && seen.add(user.normalized));
  return {
    ready:missing.length === 0,
    missing,
    username:primary.username,
    password:primary.password,
    passwordHash:primary.passwordHash,
    users:uniqueUsers,
    sessionSecret
  };
}

function passwordMatches(user, password, overrides={}){
  // Senha trocada pelo próprio usuário (guardada só como hash scrypt) tem prioridade sobre a da Vercel.
  const changed = overrides?.[user.normalized]?.hash;
  if(changed) return verifyScryptPassword(password,changed);
  return user.passwordHash ? verifyScryptPassword(password,user.passwordHash) : safeEqualText(password,user.password);
}

// Linha de controle (Supabase) com as senhas trocadas pelos usuários: {users:{<login>:{hash,changedAt}}}.
export const PASSWORD_CONTROL_ID = "nir-cemetron-auth-passwords";

export function hashPassword(password){
  const salt = randomBytes(16);
  const hash = scryptSync(String(password),salt,64);
  return `scrypt$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export function normalizedLogin(username){ return normalizeUsername(username); }

export function newPasswordProblem(password, current=""){
  const text = String(password || "");
  if(text.length < 8) return "A nova senha precisa ter pelo menos 8 caracteres.";
  if(text.length > 200) return "A nova senha é longa demais.";
  if(current && text === String(current)) return "A nova senha precisa ser diferente da atual.";
  if(!/[A-Za-zÀ-ÿ]/.test(text) || !/\d/.test(text)) return "Use letras e números na nova senha.";
  return "";
}

// directory: usuários administrados no Meu NIR ({<login>:{username, hash, disabled, sections}}).
// Os da Vercel podem ser bloqueados por ele; os criados no Meu NIR só existem nele.
export function verifyCredentials(username, password, overrides={}, directory={}){
  const config = authConfiguration();
  if(!config.ready) return {ok:false,configurationError:true};
  const wanted = normalizeUsername(username);
  let matched = null;
  // Confere todos os usuários para o tempo de resposta não revelar quem existe.
  for(const user of config.users){
    const nameOk = safeEqualText(wanted,user.normalized);
    const passOk = passwordMatches(user,password,overrides);
    const blocked = user.slot !== 1 && Boolean(directory?.[user.normalized]?.disabled);
    if(nameOk && passOk && !blocked && !matched) matched = user;
  }
  if(matched) return {ok:true,configurationError:false,username:matched.username,primary:matched.slot === 1,managed:false};
  const envNames = new Set(config.users.map(user => user.normalized));
  for(const [login, entry] of Object.entries(directory || {})){
    if(envNames.has(login) || !entry?.hash || entry.disabled) continue;
    const nameOk = safeEqualText(wanted,login);
    const passOk = verifyScryptPassword(password,entry.hash);
    if(nameOk && passOk && !matched) matched = {username:entry.username || login};
  }
  return {ok:Boolean(matched),configurationError:false,username:matched?.username || null,primary:false,managed:Boolean(matched)};
}

export function isConfiguredUser(username){
  return Boolean(findUser(authConfiguration(), username));
}

// Usuários criados no Meu NIR: a sessão é assinada com o segredo do servidor + o login.
function managedSigningKey(config, login){
  return createHmac("sha256",config.sessionSecret).update("scir-managed-session-v1").update(login).digest();
}

function findUser(config, username){
  const wanted = normalizeUsername(username);
  return config.users.find(user => user.normalized === wanted) || null;
}

function sessionSigningKey(config, user){
  const credentialMaterial = user.passwordHash || user.password;
  const credentialVersion = createHash("sha256")
    .update(user.normalized)
    .update("\0")
    .update(credentialMaterial)
    .digest();
  return createHmac("sha256",config.sessionSecret)
    .update("scir-session-signing-v1")
    .update(credentialVersion)
    .digest();
}

function signPayload(encodedPayload, config, user){
  return createHmac("sha256",sessionSigningKey(config,user)).update(encodedPayload).digest("base64url");
}

export function createSessionToken(username, now=Date.now(), {managed=false}={}){
  const config = authConfiguration();
  if(!config.ready) throw new Error(`Autenticação não configurada: ${config.missing.join(", ")}`);
  const user = findUser(config, username);
  const issuedAt = Math.floor(now / 1000);
  if(!user && managed){
    const login = normalizeUsername(username);
    const payload = Buffer.from(JSON.stringify({sub:String(username), iat:issuedAt, exp:issuedAt + SESSION_MAX_AGE_SECONDS, m:1})).toString("base64url");
    return `${payload}.${createHmac("sha256",managedSigningKey(config,login)).update(payload).digest("base64url")}`;
  }
  if(!user) throw new Error("Usuário não autorizado.");
  const payload = Buffer.from(JSON.stringify({
    sub:user.username,
    iat:issuedAt,
    exp:issuedAt + SESSION_MAX_AGE_SECONDS
  })).toString("base64url");
  return `${payload}.${signPayload(payload,config,user)}`;
}

export function verifySessionToken(token, now=Date.now()){
  const config = authConfiguration();
  if(!config.ready) return null;
  const [payload,signature,...remainder] = String(token || "").split(".");
  if(!payload || !signature || remainder.length) return null;
  try{
    const session = JSON.parse(Buffer.from(payload,"base64url").toString("utf8"));
    const nowSecondsManaged = Math.floor(now / 1000);
    if(session?.m === 1){
      const login = normalizeUsername(session.sub);
      if(!login || findUser(config, session.sub)) return null;
      const expected = createHmac("sha256",managedSigningKey(config,login)).update(payload).digest("base64url");
      if(!safeEqualText(signature,expected)) return null;
      if(!Number.isInteger(session.iat) || !Number.isInteger(session.exp)) return null;
      if(session.iat > nowSecondsManaged + 60 || session.exp <= nowSecondsManaged || session.exp - session.iat > SESSION_MAX_AGE_SECONDS) return null;
      return {username:String(session.sub),primary:false,managed:true,issuedAt:session.iat,expiresAt:session.exp};
    }
    // A assinatura depende da senha do próprio usuário: trocar a senha de um
    // usuário (ou removê-lo) encerra só as sessões dele.
    const user = findUser(config, session?.sub);
    if(!user || session.sub !== user.username) return null;
    if(!safeEqualText(signature,signPayload(payload,config,user))) return null;
    const nowSeconds = Math.floor(now / 1000);
    if(!Number.isInteger(session.iat) || !Number.isInteger(session.exp)) return null;
    if(session.iat > nowSeconds + 60 || session.exp <= nowSeconds || session.exp - session.iat > SESSION_MAX_AGE_SECONDS) return null;
    return {username:session.sub,primary:user.slot === 1,issuedAt:session.iat,expiresAt:session.exp};
  }catch{
    return null;
  }
}

function parseCookies(header){
  return String(header || "").split(";").reduce((cookies,part) => {
    const separator = part.indexOf("=");
    if(separator < 1) return cookies;
    const name = part.slice(0,separator).trim();
    const value = part.slice(separator + 1).trim();
    if(name) cookies[name] = value;
    return cookies;
  },{});
}

export function sessionFromRequest(req){
  const cookieHeader = req?.headers?.cookie || req?.headers?.Cookie || "";
  return verifySessionToken(parseCookies(cookieHeader)[SESSION_COOKIE_NAME]);
}

function secureRequest(req){
  const forwardedProtocol = String(req?.headers?.["x-forwarded-proto"] || "").split(",")[0].trim();
  return forwardedProtocol === "https" || Boolean(process.env.VERCEL);
}

export function sessionCookie(req, token){
  const attributes = [
    `${SESSION_COOKIE_NAME}=${token}`,
    "Path=/",
    `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
    "HttpOnly",
    "SameSite=Strict"
  ];
  if(secureRequest(req)) attributes.push("Secure");
  return attributes.join("; ");
}

export function expiredSessionCookie(req){
  const attributes = [
    `${SESSION_COOKIE_NAME}=`,
    "Path=/",
    "Max-Age=0",
    "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    "HttpOnly",
    "SameSite=Strict"
  ];
  if(secureRequest(req)) attributes.push("Secure");
  return attributes.join("; ");
}

export function requireAuth(req, res){
  const config = authConfiguration();
  if(!config.ready){
    json(res,503,{
      error:"O acesso seguro ainda não foi configurado na Vercel.",
      code:"AUTH_NOT_CONFIGURED"
    });
    return null;
  }
  const session = sessionFromRequest(req);
  if(!session){
    json(res,401,{
      error:"Sua sessão expirou ou não foi autenticada.",
      code:"AUTH_REQUIRED"
    });
    return null;
  }
  return session;
}

// Nomes dos logins configurados (para o login principal escolher de quem ver os dados).
export function configuredUsernames(){
  return authConfiguration().users.map(user => ({username:user.username, primary:user.slot === 1}));
}

// Chave de armazenamento de cada login. O principal mantém a chave histórica.
export function userStorageKey(username){
  const config = authConfiguration();
  const user = config.users.find(item => item.normalized === normalizeUsername(username));
  // Usuário criado no Meu NIR (só chega aqui com sessão válida): dados numa chave própria.
  if(!user){
    const login = normalizeUsername(username).replace(/[^a-z0-9._-]/g,"_");
    return login ? `u_${login}` : null;
  }
  return user.slot === 1 ? "" : user.normalized.replace(/[^a-z0-9._-]/g,"_");
}
