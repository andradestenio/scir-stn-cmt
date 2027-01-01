// Lê uma mensagem de WhatsApp (pedido de vaga/regulação) e separa os dados do Novo registro.
// Não salva nada: devolve o que entendeu para o plantonista conferir antes de aplicar.
(function(root){
  const norm = text => String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  // Tira negrito/itálico do WhatsApp, emojis, caracteres invisíveis e espaços repetidos.
  const tidy = text => String(text || "")
    .replace(/[*_~`]/g, "")
    .replace(/[\u200B-\u200F\u2060\uFEFF\u00AD]/g, "")
    .replace(/\p{Extended_Pictographic}|[\uFE0E\uFE0F\u20E3]|[\u{1F1E6}-\u{1F1FF}]|[\u{1F3FB}-\u{1F3FF}]/gu, " ")
    .replace(/\u00A0/g, " ")
    .replace(/\s+/g, " ").trim();

  // Rótulos → campo. Comparados sem acento, sem pontuação e sem o que estiver entre parênteses.
  const LABELS = [
    ["patient", /^(nome do paciente|nome do pcte|nome do pct|nome completo|nome completo do paciente|nome paciente|paciente|pcte|pct|pac|pte|nome|usuari[oa]|identificacao|identificacao do paciente|dados do paciente)$/],
    ["age", /^(idade|id)$/],
    ["sex", /^(sexo|genero|sexo biologico)$/],
    ["cns", /^(cns|cartao sus|cartao do sus|cartao nacional de saude|n do cartao sus|numero do cartao sus|n cartao sus|n cns|numero cns|cartao|sus|carteira do sus)$/],
    ["birth", /^(dn|data de nascimento|data nascimento|nascimento|dt nasc|dt nascimento|d n)$/],
    ["origin", /^(unidade de origem|unidade solicitante|unidade de saude|unidade|origem|procedencia|proveniente|local de origem|local|hospital de origem|hospital solicitante|hospital|instituicao|estabelecimento|estabelecimento solicitante|servico de origem|onde esta|internado em|de)$/],
    ["hd", /^(hd|hds|hipotese diagnostica|hipoteses diagnosticas|hipotese|hipoteses|diagnostico|diagnosticos|diagnostico principal|diagnostico inicial|dx|problemas?|quadro|quadro clinico|motivo|motivo da solicitacao|motivo da transferencia|cid|cid 10)$/],
    ["destination", /^(destino|leito solicitado|vaga solicitada|leito pretendido|leito necessario|solicita|solicitacao|necessidade|leito|vaga|setor|setor de destino|para|especialidade|especialidade solicitada|tipo de solicitacao)$/],
    ["profile", /^(perfil|perfil do paciente|perfil do leito|tipo de leito|tipo de leito solicitado|tipo de vaga)$/],
    ["source", /^(regulacao|central|central de regulacao|via|origem da solicitacao)$/],
    ["time", /^(hora|horario|horario da solicitacao|hora da solicitacao)$/]
  ];
  const labelKey = label => norm(label).replace(/\([^)]*\)/g, " ").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  const fieldOfKey = key => LABELS.find(([, re]) => re.test(key))?.[0] || null;
  // "Nome do paciente/Idade" ou "Nome do paciente e idade": vale o primeiro rótulo.
  const fieldOf = label => { const key = labelKey(label); return fieldOfKey(key) || fieldOfKey(key.split(/\s*\/\s*|\s+e\s+/)[0].trim()); };

  const ORIGINS = [
    [/\b(hepsjpii|hjpii|hjp ?2|jp ?ii|jp ?2|joao paulo)\b/, "HEPSJPII"],
    [/\b(hbap|hospital de base|h\.? ?base)\b/, "HBAP"],
    [/\bami\b/, "AMI"],
    [/\bupa\b.*\b(sul)\b/, "UPA · Zona Sul"],
    [/\bupa\b.*\b(leste)\b/, "UPA · Zona Leste"],
    [/\bana adelaide\b/, "Policlínica Ana Adelaide"],
    [/\bjose adelino\b/, "Policlínica José Adelino"]
  ];

  function profileKeys(text){
    const t = norm(text);
    const keys = [];
    if(/\b(uti|cti|terapia intensiva|leito de uti)\b/.test(t)) keys.push("uti");
    if(/\benfermaria\b/.test(t)) keys.push("enfermaria");
    if(/\bisolamento\b/.test(t)) keys.push("isolamento");
    if(/\binfecto(logia)?\b/.test(t)) keys.push("infectologia");
    if(/\bclinica medica\b|\bcm\b/.test(t)) keys.push("clinica_medica");
    if(/\bpronto atendimento\b|\bpronto-socorro\b/.test(t)) keys.push("pronto_atendimento");
    return keys;
  }

  function originName(text){
    const t = norm(text);
    const hit = ORIGINS.find(([re]) => re.test(t));
    return hit ? hit[1] : tidy(text).replace(/[.;,]+$/, "");
  }

  const NAME_WORD = /^[A-Za-zÀ-ÖØ-öø-ÿ']+$/;
  const NOT_NAME = /\b(solicita|solicito|solicitamos|vaga|leito|uti|regula|transfer|hospital|upa|unidade|paciente|bom dia|boa tarde|boa noite|urgente|segue|favor|sexo|masculino|feminino|anos|idade|internado|internada|diagnostico|hipotese|setor|enfermaria|isolamento|identificacao|solicitante|dados|informacoes|historico|clinico|clinica|exame|exames|fisico|conduta|medico|medica|responsavel|contato|telefone|endereco|procedencia|motivo|evolucao|sinais|vitais|resumo|anamnese|laudo|regulacao|profissional|assistente|hda|hpp|quadro|observacoes|documento|documentos)\b/;
  // Cabeçalho de seção de quem pede (médico, unidade, contato): o "Nome:" dali não é o paciente.
  const OTHER_SECTION = /\b(solicitante|medic[oa]|profissional|responsavel|contato|assistente|acompanhante|mae|pai|enfermeir[oa]|regulador[a]?)\b/;

  // Tira um cabeçalho "Nome do paciente" que tenha vindo junto do nome.
  const NAME_HEADER = /^\s*(?:nome(?:\s+completo)?(?:\s+social)?(?:\s+d[oa](?:\s*\(a\))?)?\s+(?:paciente|pcte|pct|usu[aá]ri[oa])|nome\s+completo|paciente\s*\(?nome\)?)\s*[:\-–]?\s*/i;
  const stripNameHeader = value => String(value || "").replace(NAME_HEADER, "").trim();

  // Nome do paciente a partir de um valor: corta idade, sexo, documentos e o que vier depois de vírgula, traço, barra ou parêntese.
  function cleanName(value){
    let v = stripNameHeader(tidy(value))
      .replace(/^(o|a)?\s*(sr|sra|senhor|senhora|paciente|pcte|pct)\.?\s+/i, "")
      .split(/\s*(?:[,;|/(\[]|\s[-–—]\s|\d)/)[0]
      .replace(/\b(idade|sexo|dn|cns|cpf|rg|prontuario|prontuário)\b.*$/i, "")
      .replace(/[-–—.:]+$/, "").trim();
    const words = v.split(" ").filter(Boolean);
    if(!words.length || !words.every(w => NAME_WORD.test(w))) return "";
    return v.toUpperCase();
  }

  // Nome de pessoa sozinho na linha: 2 a 8 palavras só com letras (aceita "da", "de", "dos"...).
  function looksLikeName(text){
    const clean = tidy(text).replace(/[,;(].*$/, "").replace(/\s[-–—]\s.*$/, "").replace(/\b\d+\s*(anos?|a|m|meses)\b.*$/i, "").trim();
    const words = clean.split(" ").filter(Boolean);
    if(words.length < 2 || words.length > 8) return "";
    if(!words.every(w => NAME_WORD.test(w))) return "";
    if(NOT_NAME.test(norm(clean))) return "";
    return clean;
  }

  // Nome no meio do texto: "paciente JOÃO DA SILVA, 45 anos" (nome em maiúsculas depois de paciente/pcte/sr).
  function nameInText(text){
    const t = tidy(text);
    const m = /\b(?:paciente|pcte|pct|pte|usuári[oa]|usuari[oa]|sr\.?|sra\.?)\s*[:\-]?\s+((?:[A-ZÀ-ÖØ-Þ']{2,}|D[AEO]S?|E)(?:\s+(?:[A-ZÀ-ÖØ-Þ']{2,}|D[AEO]S?|E)){1,7})\b/.exec(t);
    if(!m) return "";
    const words = [];
    for(const w of m[1].split(/\s+/)){ if(NOT_NAME.test(norm(w))) break; words.push(w); }
    const name = words.join(" ").replace(/(\s+(D[AEO]S?|E))+$/, "").trim();
    return name.split(" ").length >= 2 ? name : "";
  }

  // Sexo provável pelo primeiro nome (só quando está claro; na dúvida, fica em branco).
  const MALE_A = new Set("luca lucca joshua nikita jonatha jonata elias isaias jeremias tobias matias josias ananias zacarias messias garcia andrea sasha ilya kaua".split(" "));
  const FEMALE_NAMES = new Set("beatriz raquel isabel isabelle rachel ester esther ruth rute lais thais gabrielle gabriele michele michelle rafaele rafaelle daniele danielle denise alice aline cleide eliane elaine irene ines liz luz mirian miriam suelen suellen simone yasmin jasmin yasmim carmem carmen ivone yvone ingrid nicole noemi rose rosimeire rosemeire jaqueline jacqueline joice joyce kelly keli karen carol lourdes mercedes dolores socorro conceicao assuncao aparecida fatima graca lucimar marly marli neide nilce ivete elizabete elisabete elizete lizete marlene arlene darlene helen hellen ellen juliane jane janete rosilene cristiane viviane tatiane gislaine edilene adriene beth regiane josiane vivian lilian liliane marilene marinete janice clarice cleonice berenice eunice alcione eloise lorraine iris doris ketlen kethellen evelyn evelin abigail emily emilly sophie iasmin shirley stefany stephanie tifany isis luz solange rosane rosiane ivane geane jeane gleice gleyce".split(" "));
  const MALE_NAMES = new Set("jose joao luiz luis rafael gabriel daniel manoel manuel samuel miguel ezequiel davi david levi lucas mateus matheus marcos thiago tiago jorge henrique felipe filipe andre alexandre vicente cesar wesley wellington washington junior ruan renan alan allan yuri juan ivan adriel abel isaac isaque jonas thomas tomas enzo noah benjamin artur arthur heitor william willian raul saul joel noel ariel nathan natan kevin edson nelson wilson gerson anderson jefferson emerson cleber kleber diogo hugo igor ygor vitor victor francisco antonio raimundo sebastiao cristiano luciano adriano juliano mariano jaime jaimes moises moisés aziz josue josué".split(" "));
  function guessSexFromName(name){
    const first = norm(String(name || "").trim().split(/\s+/)[0] || "").replace(/[^a-z]/g, "");
    if(first.length < 3) return "";
    if(FEMALE_NAMES.has(first)) return "F";
    if(MALE_NAMES.has(first)) return "M";
    if(MALE_A.has(first)) return "";
    if(/a$/.test(first)) return "F";
    if(/(o|son|el|or|ur|us)$/.test(first)) return "M";
    return "";
  }

  function ageFromBirth(value, today = new Date()){
    const m = /(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})/.exec(value);
    if(!m) return "";
    let year = +m[3]; if(year < 100) year += year > (today.getFullYear() % 100) ? 1900 : 2000;
    let age = today.getFullYear() - year;
    if(today.getMonth() + 1 < +m[2] || (today.getMonth() + 1 === +m[2] && today.getDate() < +m[1])) age--;
    return age >= 0 && age < 130 ? String(age) : "";
  }

  // Cabeçalho que o WhatsApp põe ao copiar várias mensagens:
  //   WhatsApp Web/Windows: "[14:32, 15/12/2026] Fulano: texto"
  //   WhatsApp do Mac/iPhone: "[15/12/26, 14:32:10] Fulano: texto"
  //   Conversa exportada: "15/12/2026 14:32 - Fulano: texto"
  function stripHeader(line){
    let m = /^\s*\[(\d{1,2}:\d{2})(?::\d{2})?,?\s*(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\]\s*([^:]{1,60}):\s?(.*)$/.exec(line);
    if(m) return {time:m[1], text:m[4]};
    m = /^\s*\[(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?),?\s*(\d{1,2}:\d{2})(?::\d{2})?\]\s*([^:]{1,60}):\s?(.*)$/.exec(line);
    if(m) return {time:m[2], text:m[4]};
    m = /^\s*(\d{1,2}\/\d{1,2}\/\d{2,4}),?\s+(\d{1,2}:\d{2})(?::\d{2})?\s+-\s+([^:]{1,60}):\s?(.*)$/.exec(line);
    if(m) return {time:m[2], text:m[4]};
    return null;
  }

  // Quebra "Paciente: X | Idade: 45 | HD: Y" (ou com ponto e vírgula / vários rótulos na mesma linha) em partes.
  function splitInlineLabels(line){
    const parts = [];
    const re = /(?:^|[|;•]\s*|\s{2,}|,\s+|\s+[-–]\s+)([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ /.º()]{1,40}?)\s*:\s*/g;
    let m, cuts = [];
    while((m = re.exec(line))){
      if(fieldOf(m[1])) cuts.push(m.index + m[0].indexOf(m[1]));
    }
    if(cuts.length < 2) return [line];
    if(cuts[0] > 0) parts.push(line.slice(0, cuts[0]));
    cuts.forEach((cut, i) => parts.push(line.slice(cut, cuts[i + 1] ?? line.length)));
    return parts.map(p => p.replace(/[|;,•\s–-]+$/, "").trim()).filter(Boolean);
  }

  function parseRecordMessage(text){
    const result = {patient:"", sex:"", age:"", cns:"", origin:"", hd:"", destination:"", profile:[], source:"", time:"", notes:[], found:[]};
    const lines = [];
    for(const rawLine of String(text || "").split(/\r?\n/)){
      let line = rawLine;
      const header = stripHeader(line);
      if(header){
        if(!result.time) result.time = header.time.padStart(5, "0");
        line = header.text;
      }
      if(/^\s*(encaminhada|forwarded|<m[ií]dia oculta>|<media omitted>|mensagem apagada)\s*$/i.test(line)) continue;
      const clean = tidy(line).replace(/^(?:[-•▪►>→✓]+|\d{1,2}\s*[.)-])\s*/, "").trim();
      if(clean) lines.push(...splitInlineLabels(clean));
    }

    let pending = null; // rótulo sozinho na linha ("PACIENTE:"): o valor vem na linha de baixo
    const take = (field, value, raw) => {
      value = tidy(value).replace(/[.;]+$/, "");
      if(!value) return false;
      if(field === "patient"){
        if(result.patient) return result.notes.push(raw), true;
        const age = /(?:^|[\s,(\-–])(\d{1,3})\s*(anos?|a)\b/i.exec(value);
        if(age && !result.age) result.age = age[1];
        const name = cleanName(value);
        if(name && !NOT_NAME.test(norm(name))) result.patient = name; else result.notes.push(raw);
      }else if(field === "age"){ if(!result.age){ const a = /\d{1,3}/.exec(value); if(a) result.age = a[0]; } }
      else if(field === "birth"){ if(!result.age) result.age = ageFromBirth(value); result.notes.push(raw); }
      else if(field === "sex"){ if(!result.sex){ const v = norm(value); if(/^(f|fem|feminino|mulher)\b/.test(v)) result.sex = "F"; else if(/^(m|masc|masculino|homem)\b/.test(v)) result.sex = "M"; } }
      else if(field === "cns"){ if(!result.cns){ const d = value.replace(/\D/g, ""); if(d.length === 15) result.cns = d; else result.notes.push(raw); } }
      else if(field === "origin"){ if(!result.origin) result.origin = originName(value); else result.notes.push(raw); }
      else if(field === "hd") result.hd = result.hd ? `${result.hd} / ${value}` : value;
      else if(field === "destination"){ if(!result.destination){ result.destination = value; } else result.notes.push(raw); result.profile.push(...profileKeys(value)); }
      else if(field === "profile") result.profile.push(...profileKeys(value));
      else if(field === "time"){ if(!result.time){ const t = /(\d{1,2})\s*[:h]\s*(\d{2})/.exec(value); if(t) result.time = `${t[1].padStart(2, "0")}:${t[2]}`; } }
      else if(field === "source"){
        if(/\bcrue\b/i.test(value)) result.source = "crue"; else if(/\bcerel\b/i.test(value)) result.source = "cerel";
        result.notes.push(raw);
      }
      return true;
    };

    let otherSection = false; // dentro de "IDENTIFICAÇÃO DO SOLICITANTE" / "MÉDICO" etc.
    for(const clean of lines){
      const key = norm(clean.replace(/:\s*$/, ""));
      const isHeader = !/:\s*\S/.test(clean) && key.split(" ").length <= 6 && NOT_NAME.test(key);
      if(isHeader && OTHER_SECTION.test(key)){ otherSection = true; pending = null; result.notes.push(clean); continue; }
      if(isHeader && /\bpaciente|usuari/.test(key)) otherSection = false;
      if(pending){
        const field = pending.field; const label = pending.label; pending = null;
        const headerLike = field === "patient" && NOT_NAME.test(norm(clean));
        if(!headerLike && (!/^[^:]{2,40}:/.test(clean) || !fieldOf(clean.split(":")[0]))){ take(field, clean, `${label}: ${clean}`); continue; }
      }
      const labeled = /^([^:=]{1,45}?)\s*[:=]\s*(.*)$/.exec(clean) || /^([A-Za-zÀ-ÿ /.º]{2,30}?)\s+[-–]\s+(.+)$/.exec(clean);
      let field = labeled ? fieldOf(labeled[1]) : null;
      if(field === "patient" && otherSection && !/paciente|pcte|pct|usuari/.test(norm(labeled[1]))) field = null;
      if(field === "patient" && labeled[2].trim() && (!cleanName(labeled[2]) ? NOT_NAME.test(norm(labeled[2])) : NOT_NAME.test(norm(cleanName(labeled[2]))))) field = null;
      if(field){
        if(!labeled[2].trim()){ pending = {field, label:tidy(labeled[1])}; continue; }
        take(field, labeled[2], clean);
        continue;
      }
      // "NOME DO PACIENTE JOSÉ DA SILVA" (cabeçalho sem dois-pontos seguido do nome).
      if(!result.patient && NAME_HEADER.test(clean)){
        const rest = stripNameHeader(clean).replace(/^[^:]{0,25}:\s*/, "");
        if(!rest){ pending = {field:"patient", label:"Paciente"}; continue; }
        const name = cleanName(rest);
        if(name){ result.patient = name; const a = /(?:^|[\s,(\-–])(\d{1,3})\s*(anos?|a)\b/i.exec(rest); if(a && !result.age) result.age = a[1]; continue; }
      }
      // Sem rótulo: um nome de pessoa sozinho na linha é o paciente.
      if(!result.patient && !otherSection){
        const name = looksLikeName(clean) || nameInText(clean);
        if(name){
          result.patient = name.toUpperCase();
          const age = /(?:^|[\s,(\-–])(\d{1,3})\s*(anos?|a)\b/i.exec(clean);
          if(age && !result.age) result.age = age[1];
          if(looksLikeName(clean) && tidy(clean).length - name.length < 12) continue;
        }
      }
      result.notes.push(clean);
    }
    const whole = norm(text);
    if(!result.source){
      if(/\bcrue\b/.test(whole)) result.source = "crue";
      else if(/\bcerel\b/.test(whole)) result.source = "cerel";
    }
    if(!result.origin){
      const hit = ORIGINS.find(([re]) => re.test(whole));
      if(hit) result.origin = hit[1];
    }
    if(!result.age){
      const age = /(?:^|[\s,(\-–])(\d{1,3})\s*(anos?|a)\b/i.exec(result.notes.join(" "));
      if(age) result.age = age[1];
    }
    if(!result.age){
      const birth = /\b(?:dn|d\.n\.|nasc\w*|data de nascimento)\b\s*[:\-]?\s*(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4})/i.exec(tidy(text));
      if(birth) result.age = ageFromBirth(birth[1]);
    }
    if(!result.sex){
      const w = norm(text);
      if(/\b(sexo\s*[:\-]?\s*f\b|feminino|gestante|puerpera)\b/.test(w)) result.sex = "F";
      else if(/\b(sexo\s*[:\-]?\s*m\b|masculino)\b/.test(w)) result.sex = "M";
    }
    if(!result.cns){
      const cns = /\b(?:cns|cart[aã]o\s*(?:do\s*)?sus|cart[aã]o nacional de sa[uú]de)\b[^0-9]{0,20}((?:\d[\s.-]?){15})/i.exec(tidy(text));
      if(cns){ const d = cns[1].replace(/\D/g, ""); if(d.length === 15) result.cns = d; }
    }
    if(!result.age){
      const a = /\bidade\s*[:\-]?\s*(\d{1,3})\b/i.exec(tidy(text));
      if(a) result.age = a[1];
    }
    if(result.patient) result.patient = stripNameHeader(result.patient).replace(/^(?:pct|pcte|pte|paciente|sr|sra)\.?\s+/i, "").toUpperCase() || "";
    if(!result.sex && result.patient){ result.sex = guessSexFromName(result.patient); result.sexGuessed = Boolean(result.sex); }
    if(!result.profile.length) result.profile = profileKeys(result.notes.join(" ")).filter(key => key !== "clinica_medica");
    result.profile = [...new Set(result.profile)];
    result.notes = result.notes.filter(line => !/^(bom dia|boa tarde|boa noite|ola|olá|oi)[,!. ]*$/i.test(line));
    ["patient","sex","age","cns","origin","hd","destination","source","time"].forEach(key => { if(result[key]) result.found.push(key); });
    if(result.profile.length) result.found.push("profile");
    return result;
  }

  root.scirParseRecordMessage = parseRecordMessage;
  root.scirGuessSexFromName = guessSexFromName;
  if(typeof module !== "undefined" && module.exports) module.exports = {parseRecordMessage};
})(typeof window !== "undefined" ? window : globalThis);
