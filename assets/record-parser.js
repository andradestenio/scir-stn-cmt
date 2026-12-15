// Lê uma mensagem de WhatsApp (pedido de vaga/regulação) e separa os dados do Novo registro.
// Não salva nada: devolve o que entendeu para o plantonista conferir antes de aplicar.
(function(root){
  const norm = text => String(text || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const tidy = text => String(text || "").replace(/[*_~`]/g, "").replace(/[​-‏⁠﻿]/g, "").replace(/\s+/g, " ").trim();

  // Rótulos → campo. A ordem importa: o primeiro que casar vence.
  const LABELS = [
    ["patient", /^(nome do paciente|nome do pcte|paciente|pcte|pct|pac|nome|usuari[oa])$/],
    ["age", /^(idade)$/],
    ["origin", /^(unidade de origem|unidade solicitante|unidade|origem|procedencia|proveniente|local de origem|local|hospital de origem|hospital|instituicao|de)$/],
    ["hd", /^(hd|hds|hipotese diagnostica|hipoteses diagnosticas|hipotese|hipoteses|diagnostico|diagnosticos|dx|problemas?|quadro|quadro clinico|motivo)$/],
    ["destination", /^(destino|leito solicitado|vaga solicitada|solicita|solicitacao|necessidade|leito|vaga|setor|para)$/],
    ["profile", /^(perfil|perfil do paciente|tipo de leito|tipo de vaga)$/],
    ["source", /^(regulacao|central|via|origem da solicitacao)$/],
    ["time", /^(hora|horario|horario da solicitacao)$/]
  ];

  const ORIGINS = [
    [/\b(hepsjpii|hjpii|hjp ?2|jp ?ii|jp ?2|joao paulo)\b/, "HEPSJPII"],
    [/\b(hbap|hospital de base|h\.? ?base)\b/, "HBAP"],
    [/\bami\b/, "AMI"],
    [/\bupa\b.*\b(sul)\b/, "UPA ZONA SUL"],
    [/\bupa\b.*\b(leste)\b/, "UPA ZONA LESTE"],
    [/\bana adelaide\b/, "PA Ana Adelaide"],
    [/\bjose adelino\b/, "PA José Adelino"]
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

  // Nome de pessoa: 2 a 8 palavras só com letras (aceita "da", "de", "dos"...).
  function looksLikeName(text){
    const clean = tidy(text).replace(/[,;(].*$/, "").replace(/\b\d+\s*(anos?|a|m|meses)\b.*$/i, "").trim();
    const words = clean.split(" ").filter(Boolean);
    if(words.length < 2 || words.length > 8) return "";
    if(!words.every(w => /^[A-Za-zÀ-ÖØ-öø-ÿ']+$/.test(w))) return "";
    if(/\b(solicita|vaga|leito|uti|regula|transfer|hospital|upa|unidade|paciente|bom dia|boa tarde|boa noite|urgente|segue|favor)\b/i.test(norm(clean))) return "";
    return clean;
  }

  function parseRecordMessage(text){
    const result = {patient:"", age:"", origin:"", hd:"", destination:"", profile:[], source:"", time:"", notes:[], found:[]};
    const lines = String(text || "").split(/\r?\n/);
    for(const rawLine of lines){
      let line = rawLine;
      // Cabeçalho do WhatsApp ao copiar: "[15/12, 14:32] Fulano: texto"
      const header = /^\s*\[(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?),?\s*(\d{1,2}:\d{2})(?::\d{2})?\]\s*([^:]{1,60}):\s*(.*)$/.exec(line);
      if(header){
        if(!result.time) result.time = header[2].padStart(5, "0");
        line = header[4];
      }
      const clean = tidy(line).replace(/^[-•▪►>]+\s*/, "");
      if(!clean) continue;
      const labeled = /^([A-Za-zÀ-ÿ /.]{2,40}?)\s*[:\-–=]\s*(.+)$/.exec(clean);
      const field = labeled ? LABELS.find(([, re]) => re.test(norm(labeled[1]).replace(/\./g, "").trim()))?.[0] : null;
      if(field){
        const value = tidy(labeled[2]).replace(/[.;]+$/, "");
        if(field === "patient" && !result.patient){
          const age = /[,(]?\s*(\d{1,3})\s*(anos?|a)\b\)?/i.exec(value);
          if(age && !result.age) result.age = age[1];
          result.patient = value.replace(/[,(]?\s*\d{1,3}\s*(anos?|a)\b\)?.*$/i, "").replace(/[,;]+$/, "").trim().toUpperCase();
        }else if(field === "age" && !result.age) result.age = (/\d{1,3}/.exec(value) || [value])[0];
        else if(field === "origin" && !result.origin) result.origin = originName(value);
        else if(field === "hd") result.hd = result.hd ? `${result.hd} / ${value}` : value;
        else if(field === "destination" && !result.destination){ result.destination = value; result.profile.push(...profileKeys(value)); }
        else if(field === "profile") result.profile.push(...profileKeys(value));
        else if(field === "time" && !result.time){ const t = /(\d{1,2})[:h](\d{2})/.exec(value); if(t) result.time = `${t[1].padStart(2, "0")}:${t[2]}`; }
        else if(field === "source"){ if(/\bcrue\b/i.test(value)) result.source = "crue"; else if(/\bcerel\b/i.test(value)) result.source = "cerel"; }
        else result.notes.push(clean);
        continue;
      }
      // Sem rótulo: um nome de pessoa sozinho na linha é o paciente.
      if(!result.patient){
        const name = looksLikeName(clean);
        if(name){ result.patient = name.toUpperCase(); continue; }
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
      const age = /\b(\d{1,3})\s*(anos?|a)\b/i.exec(result.notes.join(" "));
      if(age) result.age = age[1];
    }
    if(!result.profile.length) result.profile = profileKeys(result.notes.join(" ")).filter(key => key !== "clinica_medica");
    result.profile = [...new Set(result.profile)];
    result.notes = result.notes.filter(line => !/^(bom dia|boa tarde|boa noite|ola|oi)[,!. ]*$/i.test(line));
    ["patient","age","origin","hd","destination","source","time"].forEach(key => { if(result[key]) result.found.push(key); });
    if(result.profile.length) result.found.push("profile");
    return result;
  }

  root.scirParseRecordMessage = parseRecordMessage;
  if(typeof module !== "undefined" && module.exports) module.exports = {parseRecordMessage};
})(typeof window !== "undefined" ? window : globalThis);
