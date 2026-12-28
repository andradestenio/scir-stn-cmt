// Traduz falhas da conexão IMAP com o Zimbra em mensagens claras para o NIR.
// Nunca inclui senha, conteúdo de e-mail ou dados de pacientes.

const NETWORK_CODES = new Set(["ETIMEDOUT","ECONNREFUSED","ECONNRESET","EHOSTUNREACH","ENETUNREACH","EPIPE","ESOCKET","ETIMEOUT"]);
const DNS_CODES = new Set(["ENOTFOUND","EAI_AGAIN"]);
const TLS_CODES = new Set([
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE","UNABLE_TO_GET_ISSUER_CERT_LOCALLY","SELF_SIGNED_CERT_IN_CHAIN",
  "DEPTH_ZERO_SELF_SIGNED_CERT","CERT_HAS_EXPIRED","ERR_TLS_CERT_ALTNAME_INVALID","CERT_NOT_YET_VALID"
]);

export function describeZimbraError(error){
  if(error?.publicMessage) return {code:error.code || "content", message:error.publicMessage, status:error.status || 400};
  const code = String(error?.code || error?.cause?.code || "").toUpperCase();
  const text = `${error?.message || ""} ${error?.responseText || ""} ${error?.serverResponseCode || ""}`;

  if(error?.authenticationFailed || /AUTHENTICATIONFAILED|authentication failed|invalid credentials|LOGIN failed/i.test(text)){
    return {code:"auth", status:502,
      message:"O Zimbra recusou a senha do e-mail do NIR. Abra “Configurar e-mail” e informe a senha atual."};
  }
  if(DNS_CODES.has(code) || /getaddrinfo/i.test(text)){
    return {code:"dns", status:502,
      message:"O servidor do Meu NIR não encontrou o endereço webmail.sesau.ro.gov.br (falha de DNS). Tente novamente em alguns minutos."};
  }
  if(TLS_CODES.has(code) || /certificate|self.signed|unable to verify/i.test(text)){
    return {code:"tls", status:502,
      message:"O certificado de segurança do servidor de e-mail não foi aceito. Peça à TI da SESAU a cadeia completa do certificado (variável ZIMBRA_TLS_CA) ou use a leitura pelo navegador."};
  }
  if(NETWORK_CODES.has(code) || /^(CONNECT_TIMEOUT|GREETING_TIMEOUT|NOCONNECTION|ECONNECTION)$/.test(code) || /timed? ?out|timeout|establish connection|connection (closed|refused|reset)|socket|handshake/i.test(text)){
    return {code:"network", status:504,
      message:"O servidor do Meu NIR na nuvem não conseguiu se conectar ao Zimbra (porta 993). Normalmente é bloqueio de rede da SESAU para acessos de fora. Use a leitura pelo navegador (conector) enquanto isso."};
  }
  return {code:"unknown", status:502,
    message:"Não foi possível consultar o Zimbra. Tente novamente ou use a leitura pelo navegador."};
}
