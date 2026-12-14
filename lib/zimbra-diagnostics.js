import dns from "node:dns/promises";
import net from "node:net";
import tls from "node:tls";
import {ZIMBRA_CONFIG, openMailbox, httpsToken} from "./zimbra.js";
import {httpsListInbox} from "./zimbra-https.js";
import {getEmailIntegration} from "./supabase.js";
import {decryptEmailPassword} from "./email-credentials.js";
import {describeZimbraError} from "./zimbra-errors.js";
import {parseEmailSource, loadSanitizer, parserStatus} from "./email-content.js";

// Diagnóstico passo a passo da conexão servidor → Zimbra.
// Não devolve senha, chave, conteúdo de e-mail nem dados de pacientes.

const STEP_TIMEOUT_MS = 9000;

function withTimeout(promise, ms, label){
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {timer = setTimeout(() => reject(Object.assign(new Error(`${label}: sem resposta em ${ms / 1000} s`),{code:"ETIMEDOUT"})), ms);})
  ]).finally(() => clearTimeout(timer));
}

function detail(error){
  return `${error?.code ? `${error.code}: ` : ""}${String(error?.message || error || "erro desconhecido").slice(0,240)}`;
}

function tcpProbe(host, port){
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const socket = net.connect({host, port});
    socket.setTimeout(STEP_TIMEOUT_MS, () => {socket.destroy();reject(Object.assign(new Error(`porta ${port} sem resposta em ${STEP_TIMEOUT_MS / 1000} s (pacotes descartados — típico de firewall)`),{code:"ETIMEDOUT"}));});
    socket.once("connect", () => {socket.destroy();resolve(`porta ${port} aberta em ${Date.now() - started} ms`);});
    socket.once("error", error => {socket.destroy();reject(error);});
  });
}

function tlsProbe(host, port){
  return new Promise((resolve, reject) => {
    const socket = tls.connect({host, port, servername:host, rejectUnauthorized:false});
    socket.setTimeout(STEP_TIMEOUT_MS, () => {socket.destroy();reject(Object.assign(new Error("handshake TLS sem resposta"),{code:"ETIMEDOUT"}));});
    socket.once("secureConnect", () => {
      const cert = socket.getPeerCertificate() || {};
      const info = `certificado ${socket.authorized ? "válido" : `NÃO aceito (${socket.authorizationError})`}; emissor: ${cert.issuer?.O || cert.issuer?.CN || "?"}; válido até ${cert.valid_to || "?"}`;
      const ok = socket.authorized;
      socket.destroy();
      ok ? resolve(info) : reject(Object.assign(new Error(info),{code:String(socket.authorizationError || "TLS")}));
    });
    socket.once("error", error => {socket.destroy();reject(error);});
  });
}

export async function diagnoseZimbra({
  getIntegration=getEmailIntegration, decrypt=decryptEmailPassword, connect=openMailbox,
  lookup=dns.lookup, tcp=tcpProbe, tlsCheck=tlsProbe, env=process.env,
  login=httpsToken, listHttps=httpsListInbox
}={}){
  const steps = [];
  let stop = false;
  async function step(name, fn){
    if(stop){steps.push({name, ok:null, detail:"não executado (passo anterior falhou)"});return null;}
    const started = Date.now();
    try{
      const value = await withTimeout(Promise.resolve().then(fn), STEP_TIMEOUT_MS + 3000, name);
      steps.push({name, ok:true, detail:typeof value === "string" ? value : "ok", ms:Date.now() - started});
      return value;
    }catch(error){
      steps.push({name, ok:false, detail:detail(error), ms:Date.now() - started});
      stop = true;
      return null;
    }
  }

  await step("Bibliotecas de leitura de e-mail", async () => {
    await parseEmailSource(Buffer.from("Subject: teste\r\n\r\nok\r\n"));
    await loadSanitizer();
    const parser = parserStatus.mailparser === "ok" ? "mailparser ok" : `mailparser falhou (${parserStatus.mailparser}) → usando postal-mime`;
    const sanitizer = parserStatus.sanitizer === "ok" ? "sanitize-html ok" : `sanitize-html falhou (${parserStatus.sanitizer}) → só versão em texto`;
    return `${parser}; ${sanitizer}`;
  });
  stop = false; // falha de biblioteca não impede testar a conexão
  await step("Configuração do servidor", () => {
    const missing = ["SUPABASE_URL","SUPABASE_SECRET_KEY","SESSION_SECRET"].filter(k => !env[k]);
    if(missing.length) throw new Error(`variáveis ausentes na Vercel: ${missing.join(", ")}`);
    return `região ${env.VERCEL_REGION || "desconhecida"}; Node ${process.version}`;
  });
  let integration = null;
  await step("Configuração do e-mail no banco", async () => {
    integration = await getIntegration();
    if(!integration?.password_ciphertext) throw new Error("senha do Zimbra ainda não configurada");
    return `configurado; último erro registrado: ${integration.last_error || "nenhum"}`;
  });
  let password = null;
  await step("Leitura da senha protegida", () => {
    password = decrypt(integration.password_ciphertext);
    if(!password) throw new Error("senha vazia");
    return "ok (SESSION_SECRET compatível)";
  });
  await step(`DNS de ${ZIMBRA_CONFIG.host}`, async () => {
    const found = await lookup(ZIMBRA_CONFIG.host);
    return `resolve para ${found.address}`;
  });
  await step(`Conexão TCP na porta ${ZIMBRA_CONFIG.port}`, () => tcp(ZIMBRA_CONFIG.host, ZIMBRA_CONFIG.port));
  await step("Certificado TLS", () => tlsCheck(ZIMBRA_CONFIG.host, ZIMBRA_CONFIG.port));
  await step("Login IMAP e Caixa de entrada", async () => {
    let connection;
    try{connection = await connect(password);}
    catch(error){throw Object.assign(new Error(`${describeZimbraError(error).message} [${detail(error)}${error?.responseText ? ` — ${String(error.responseText).slice(0,120)}` : ""}]`),{code:error?.code});}
    const {client, mailbox} = connection;
    try{return `login aceito; ${mailbox?.exists ?? "?"} mensagens na Caixa de entrada`;}
    finally{if(client?.usable) await client.logout().catch(() => {});}
  });

  const imapOk = steps.at(-1)?.ok === true;

  // Caminho alternativo: webmail por HTTPS (porta 443), testado mesmo se o IMAP falhar.
  stop = !password;
  await step("Webmail HTTPS (porta 443): login", async () => {
    try{await login(password);}
    catch(error){throw Object.assign(new Error(`${describeZimbraError(error).code === "auth" ? "senha recusada pelo webmail" : detail(error)}`),{code:error?.code});}
    return "login aceito pelo webmail";
  });
  await step("Webmail HTTPS: leitura da Caixa de entrada", async () => {
    const messages = await listHttps(await login(password));
    return `${messages.length} mensagens recentes listadas`;
  });
  const httpsOk = steps.at(-1)?.ok === true;

  const failed = steps.find(s => s.ok === false);
  return {
    ok:imapOk || httpsOk,
    checkedAt:new Date().toISOString(),
    summary:imapOk ? "Servidor conectado ao Zimbra pelo IMAP (porta 993)."
      : httpsOk ? "IMAP bloqueado para a nuvem, mas o servidor lê os e-mails pelo webmail (HTTPS). Avisos e leitura funcionam pelo servidor."
      : `Falhou em: ${failed?.name || "conexão"}.`,
    steps
  };
}
