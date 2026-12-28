import crypto from "node:crypto";

// Assinatura com certificado em nuvem VIDaaS (Valid), pela API padrão de PSC ICP-Brasil
// (DOC-ICP-17.01) no modo PUSH: o titular aprova no app do celular e a sessão vale X horas.

export const VIDAAS_APP_ROW = "nir-cemetron-vidaas-app";
export const vidaasUserRow = username => `nir-cemetron-vidaas:${String(username || "").toLowerCase()}`;
export const PUSH_REDIRECT = "push://";
export const ALLOWED_HOURS = [4, 8, 12, 24];
const SHA256_OID = "2.16.840.1.101.3.4.2.1";

export function vidaasBase(env=process.env){
  return String(env.VIDAAS_BASE_URL || "https://certificado.vidaas.com.br").replace(/\/+$/,"");
}

export function onlyDigits(value){ return String(value || "").replace(/\D/g,""); }

export function validCpf(value){
  const cpf = onlyDigits(value);
  if(cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  const digit = len => {
    let sum = 0;
    for(let i = 0; i < len; i++) sum += Number(cpf[i]) * (len + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return digit(9) === Number(cpf[9]) && digit(10) === Number(cpf[10]);
}

export function maskCpf(value){
  const cpf = onlyDigits(value);
  return cpf.length === 11 ? `***.${cpf.slice(3,6)}.${cpf.slice(6,9)}-**` : "";
}

// O VIDaaS às vezes responde em texto "chave=valor" (form-urlencoded) em vez de JSON.
export function field(body, name){
  if(body && typeof body === "object" && body[name] !== undefined && body[name] !== null) return String(body[name]);
  const raw = String(body?.raw || "");
  if(!raw) return "";
  try{
    const params = new URLSearchParams(raw.replace(/^[?#]/,"").trim());
    if(params.get(name)) return params.get(name);
  }catch{}
  const match = new RegExp(`${name}["']?\\s*[=:]\\s*["']?([\\w.~+/=-]+)`).exec(raw);
  return match ? match[1] : "";
}

export function pkcePair(){
  const verifier = crypto.randomBytes(48).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return {verifier, challenge};
}

async function call(fetchImpl, url, options={}){
  let response;
  try{
    response = await fetchImpl(url, {...options, signal:AbortSignal.timeout(20000)});
  }catch(error){
    throw Object.assign(new Error("O serviço VIDaaS não respondeu. Tente de novo em instantes."),{code:"vidaas_network", cause:error});
  }
  const text = await response.text().catch(() => "");
  let body = {};
  try{ body = text ? JSON.parse(text) : {}; }catch{ body = {raw:text.slice(0,2000)}; }
  return {status:response.status, ok:response.ok, body};
}

function providerError(prefix, result){
  const detail = result.body?.error_description || result.body?.message || result.body?.error || result.body?.raw || "";
  return Object.assign(new Error(`${prefix} (VIDaaS respondeu ${result.status}${detail ? `: ${String(detail).slice(0,160)}` : ""}).`),{code:"vidaas_provider", status:result.status});
}

// 1) Cadastro da aplicação (uma vez). Devolve client_id e client_secret.
// O VIDaaS valida o formato do endereço de retorno; tentamos os formatos usuais em ordem.
export function redirectCandidates(appUrl){
  const origin = new URL(appUrl).origin;
  return [
    [`${origin}/vidaas/retorno`],
    [origin],
    [`${origin}/`],
    `${origin}/vidaas/retorno`
  ];
}

export async function registerApplication({email, appUrl, fetchImpl=fetch, env=process.env, log=console}){
  let last = null;
  for(const redirect of redirectCandidates(appUrl)){
    const result = await call(fetchImpl, `${vidaasBase(env)}/v0/oauth/application`, {
      method:"POST",
      headers:{"Content-Type":"application/json", Accept:"application/json"},
      body:JSON.stringify({
        name:"Meu NIR - NIR CEMETRON",
        comments:"Assinatura de documentos do Sistema de Controle Interno de Regulacoes do NIR CEMETRON",
        redirect_uris:redirect,
        email
      })
    });
    const clientId = result.body?.client_id, clientSecret = result.body?.client_secret;
    log?.info?.("vidaas cadastro", JSON.stringify(redirect), result.status, JSON.stringify(result.body).slice(0,300).replace(/"client_secret":"[^"]*"/,'"client_secret":"***"'));
    if(result.ok && clientId && clientSecret) return {clientId, clientSecret, redirectUris:redirect, registeredAt:new Date().toISOString()};
    last = result;
    const text = JSON.stringify(result.body);
    if(!(result.status === 400 && /uri|redirect/i.test(text))) break;
  }
  throw providerError("Não foi possível cadastrar o Meu NIR no VIDaaS", last || {status:0, body:{}});
}

// 2) Pedido de autorização por PUSH: o celular do titular recebe a solicitação.
export async function startPushAuthorization({app, cpf, hours, fetchImpl=fetch, env=process.env}){
  const {verifier, challenge} = pkcePair();
  const lifetime = Math.round(Number(hours) * 3600);
  const query = new URLSearchParams({
    client_id:app.clientId, code_challenge:challenge, code_challenge_method:"S256",
    response_type:"code", scope:"signature_session", login_hint:onlyDigits(cpf),
    lifetime:String(lifetime), redirect_uri:PUSH_REDIRECT
  });
  const result = await call(fetchImpl, `${vidaasBase(env)}/v0/oauth/authorize?${query}`, {headers:{Accept:"application/json"}});
  const code = field(result.body, "code");
  if(!result.ok || !code){
    if(result.status === 404 || /certificad|usu[aá]rio|not.?found/i.test(JSON.stringify(result.body))) {
      throw Object.assign(new Error("Nenhum certificado VIDaaS ativo foi encontrado para este CPF."),{code:"vidaas_no_certificate"});
    }
    throw providerError("O VIDaaS recusou o pedido de autorização", result);
  }
  return {code, verifier, lifetime, startedAt:new Date().toISOString()};
}

// 3) Consulta se o titular já aprovou no celular; se sim, troca pelo token da sessão.
export async function pollPushAuthorization({app, pending, fetchImpl=fetch, env=process.env}){
  const auth = await call(fetchImpl, `${vidaasBase(env)}/valid/api/v1/trusted-services/authentications?code=${encodeURIComponent(pending.code)}`, {headers:{Accept:"application/json"}});
  const authorizationToken = field(auth.body, "authorizationToken");
  console.info?.("vidaas autenticação", auth.status, authorizationToken ? "aprovada" : JSON.stringify(auth.body).slice(0,200));
  if(!authorizationToken){
    if(auth.status === 401 || auth.status === 403 || /denied|recus|negad|expir/i.test(JSON.stringify(auth.body))) return {state:"denied"};
    return {state:"pending"};
  }
  const form = new URLSearchParams({
    grant_type:"authorization_code", client_id:app.clientId, client_secret:app.clientSecret,
    code:authorizationToken, redirect_uri:PUSH_REDIRECT, code_verifier:pending.verifier
  });
  const token = await call(fetchImpl, `${vidaasBase(env)}/v0/oauth/token`, {
    method:"POST", headers:{"Content-Type":"application/x-www-form-urlencoded", Accept:"application/json"}, body:form.toString()
  });
  const accessToken = field(token.body, "access_token");
  if(!accessToken) console.info?.("vidaas token", token.status, JSON.stringify(token.body).slice(0,200));
  if(!token.ok || !accessToken) throw providerError("O VIDaaS não liberou a sessão de assinatura", token);
  const seconds = Number(field(token.body, "expires_in")) || pending.lifetime || 3600;
  return {state:"authorized", accessToken, expiresAt:new Date(Date.now() + seconds * 1000).toISOString()};
}

// 4) Certificado do titular (para nome e CPF do carimbo).
export async function discoverCertificate({accessToken, fetchImpl=fetch, env=process.env}){
  const result = await call(fetchImpl, `${vidaasBase(env)}/v0/oauth/certificate-discovery`, {headers:{Authorization:`Bearer ${accessToken}`, Accept:"application/json"}});
  const first = Array.isArray(result.body?.certificates) ? result.body.certificates[0] : null;
  if(!result.ok || !first?.certificate) return null;
  return {alias:first.alias || null, pem:first.certificate};
}

export function signerFromCertificate(pem){
  try{
    const cert = new crypto.X509Certificate(pem.includes("BEGIN") ? pem : `-----BEGIN CERTIFICATE-----\n${pem}\n-----END CERTIFICATE-----`);
    const cn = (/CN=([^\n,]+)/.exec(cert.subject) || [])[1] || "";
    const [name, doc] = cn.split(":");
    return {name:(name || cn).trim(), cpf:onlyDigits(doc || ""), validTo:cert.validTo};
  }catch{ return null; }
}

// 5) Assinatura: envia só o hash SHA-256 e recebe a assinatura CMS (PKCS#7 destacada).
export async function signHash({accessToken, hash, alias, fetchImpl=fetch, env=process.env}){
  const result = await call(fetchImpl, `${vidaasBase(env)}/v0/oauth/signature`, {
    method:"POST",
    headers:{"Content-Type":"application/json", Accept:"application/json", Authorization:`Bearer ${accessToken}`},
    body:JSON.stringify({
      ...(alias ? {certificate_alias:alias} : {}),
      hashes:[{id:"scir-pdf", alias:"Documento Meu NIR (PDF)", hash:Buffer.from(hash).toString("base64"), hash_algorithm:SHA256_OID, signature_format:"CMS"}]
    })
  });
  const raw = Array.isArray(result.body?.signatures) ? result.body.signatures[0]?.raw_signature : null;
  if(result.status === 401) throw Object.assign(new Error("A autorização do VIDaaS expirou. Autorize de novo."),{code:"vidaas_expired"});
  if(!result.ok || !raw) throw providerError("O VIDaaS não devolveu a assinatura", result);
  return Buffer.from(raw, "base64");
}
