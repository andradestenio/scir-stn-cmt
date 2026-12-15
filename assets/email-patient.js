// Tenta achar o nome do paciente no assunto do e-mail (ex.: "SOLICITAÇÃO DE VAGA - JOÃO DA SILVA - UPA LESTE").
// Devolve "" quando não há um nome claro — nesse caso o campo fica vazio para o plantonista preencher.
(function(root){
  const CONNECTORS = new Set(["da","de","do","das","dos","e","d"]);
  // Palavras que indicam que o trecho NÃO é um nome de pessoa.
  const STOP = new RegExp("\\b(" + [
    "solicita\\w*","vaga\\w*","transfer\\w*","regula\\w*","interna\\w*","leito\\w*","uti","cti","enfermaria","clinica\\w*","medic\\w*",
    "parecer\\w*","avalia\\w*","exame\\w*","consulta\\w*","cirurg\\w*","resposta","urgente","urgencia","emergencia","prioridade","pedido",
    "upa","hospital","hb","hbap","hospub","cemetron","crue","cerel","nir","sesau","semusa","policlinica","pronto","socorro","unidade",
    "setor","especialidade","infecto\\w*","isolamento","covid","influenza","mpox","tuberculose","hiv","sepse","pneumonia","alta","obito",
    "retorno","reavalia\\w*","encaminha\\w*","documento\\w*","anexo\\w*","laudo\\w*","resultado\\w*","informa\\w*","comunicado","oficio",
    "memorando","censo","plantao","escala","aih","sus","cns","cpf","prontuario","atendimento","paciente","pcte","pct","nome","idade","anos",
    "masculino","feminino","adulto","pediatric\\w*","rondonia","porto","velho","leste","oeste","sul","norte","zona","cidade","municipio",
    "referente","ref","assunto","re","res","enc","fw","fwd","tr","confirma\\w*","cancela\\w*","negativa","negado","aceite","aceito","ciente"
  ].join("|") + ")\\b", "i");

  const strip = text => String(text || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

  function cleanCandidate(text){
    return String(text || "")
      .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
      .replace(/\b\d+\s*(anos?|a|m|meses|dias?)\b/gi, " ")
      .replace(/[0-9]+/g, " ")
      .replace(/[^A-Za-zÀ-ÖØ-öø-ÿ'\s]/g, " ")
      .replace(/\s+/g, " ").trim();
  }

  function looksLikeName(text){
    const words = text.split(" ").filter(Boolean);
    if(words.length < 2 || words.length > 8) return false;
    const real = words.filter(w => !CONNECTORS.has(w.toLowerCase()));
    if(real.length < 2 || real.some(w => w.length < 2)) return false;
    if(STOP.test(strip(text))) return false;
    return true;
  }

  function score(text){
    const words = text.split(" ");
    let s = words.length;
    if(text === text.toUpperCase()) s += 2;
    if(words.every(w => CONNECTORS.has(w.toLowerCase()) || /^[A-ZÀ-Ö]/.test(w))) s += 1;
    return s;
  }

  function patientFromSubject(subject){
    let s = String(subject || "").replace(/\s+/g, " ").trim();
    // Tira prefixos de resposta/encaminhamento (RE:, ENC:, FW:, RES:, TR:), mesmo repetidos.
    for(let i = 0; i < 5; i++) s = s.replace(/^\s*(re|res|resp|enc|fw|fwd|tr)\s*:\s*/i, "");
    // 1) "Paciente: NOME", "Pcte NOME", "Nome: NOME"
    const labeled = /\b(?:paciente|pcte|pct|pac|nome|usu[aá]ri[oa])\b\.?\s*[:\-–]?\s*([A-Za-zÀ-ÖØ-öø-ÿ' ]{5,}?)(?=\s*(?:[-–|,;/:(\[]|\bidade\b|\bcns\b|\bcpf\b|\bprontu|\d|$))/i.exec(s);
    if(labeled){
      const cand = cleanCandidate(labeled[1]);
      if(looksLikeName(cand)) return cand.toUpperCase();
    }
    // 2) Trechos separados por " - ", "|", ";", ":" ou "/" (com espaços).
    const parts = s.split(/\s+[-–—]\s+|\s*[|;]\s*|:\s+|\s+\/\s+|\s*,\s+/).map(cleanCandidate).filter(Boolean);
    const names = parts.filter(looksLikeName);
    if(!names.length) return "";
    names.sort((a, b) => score(b) - score(a));
    return names[0].toUpperCase();
  }

  root.scirPatientFromSubject = patientFromSubject;
  if(typeof module !== "undefined" && module.exports) module.exports = {patientFromSubject};
})(typeof window !== "undefined" ? window : globalThis);
