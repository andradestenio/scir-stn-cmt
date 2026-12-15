// Leitor de mensagem de censo (texto que a enfermagem envia pelo WhatsApp).
// Identifica setor, quantidade de leitos disponíveis e identificação dos leitos (enf/leito).
// Não salva nada: devolve o que entendeu para o plantonista conferir antes de aplicar.
(function(root){
  const SECTORS = [
    {section:"infectologia", key:"masc2Ppl", label:"Masculina 2 - PPL"},
    {section:"infectologia", key:"masc2", label:"Masculina 2 - Coletivo"},
    {section:"infectologia", key:"masc3", label:"Masculina 3 - Coletivo"},
    {section:"infectologia", key:"fem", label:"Feminina - Coletivo (Infecto)"},
    {section:"infectologia", key:"tb", label:"Isolamento - TB"},
    {section:"infectologia", key:"utiColetivo", label:"UTI Coletivo (Infecto)"},
    {section:"infectologia", key:"utiIsolamento", label:"UTI Isolamento"},
    {section:"clinica", key:"masc1", label:"Masculina 1 - Coletivo"},
    {section:"clinica", key:"masc1Isolamento", label:"Masculina 1 - Isolamento"},
    {section:"clinica", key:"fem", label:"Feminina - Coletivo (Clínica)"},
    {section:"clinica", key:"utiGeral", label:"UTI Clínica/Geral - Coletivo"}
  ];
  const byId = Object.fromEntries(SECTORS.map(s => [`${s.section}.${s.key}`, s]));

  const norm = text => String(text || "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, " ")
    .replace(/[\u00A0\u200B-\u200F\u2060-\u2064\uFEFF]/g, " ")
    .replace(/[*_~`]/g, " ")
    .toLowerCase()
    // Siglas usadas pela enfermagem: CM1/CM2/CM3 = Masculina 1/2/3; CMF = Feminina.
    .replace(/\bcm\s*-?\s*([123])\b/g, "masc $1")
    .replace(/\bcmf\b/g, "fem")
    .replace(/\bii\b/g, "2").replace(/\biii\b/g, "3").replace(/\bi\b(?=\s*(?:-|:|coletiv|isol|$))/g, "1")
    .replace(/\s+/g, " ").trim();

  function sectionHint(line){
    if(/\binfect|\binfecto\b|\bdip\b/.test(line)) return "infectologia";
    if(/\bclinic[oa]s?\b|\bcm\b|\bclin\b/.test(line)) return "clinica";
    return null;
  }

  // Qual setor a linha cita (ou null). `section` é o bloco atual (Infecto / Clínica).
  function detectSector(line, section){
    const masc = /\bmasc(?:ulin[oa])?\.?\s*(\d)\b|\bm\s*(\d)\b(?=\s*(?:-|:|coletiv|isol|ppl|\(|$))/.exec(line);
    const n = masc ? (masc[1] || masc[2]) : null;
    if(/\bppl\b|privad[oa]s? de liberdade|\bprisional/.test(line)) return "infectologia.masc2Ppl";
    if(n === "2") return "infectologia.masc2";
    if(n === "3") return "infectologia.masc3";
    if(n === "1") return /isol/.test(line) ? "clinica.masc1Isolamento" : "clinica.masc1";
    if(/\buti\b|\bcti\b|terapia intensiva/.test(line)){
      if(/isol/.test(line)) return "infectologia.utiIsolamento";
      if(/\bgeral\b|clinic|\bcm\b/.test(line) || section === "clinica") return "clinica.utiGeral";
      return "infectologia.utiColetivo";
    }
    if(/\btb\b|tuberc|isolamento\s*-?\s*tb/.test(line)) return "infectologia.tb";
    if(/\bfem(?:inin[oa])?\b|\bfem\.?/.test(line)){
      if(/clinic|\bcm\b/.test(line)) return "clinica.fem";
      if(/infect|\bdip\b/.test(line)) return "infectologia.fem";
      return section === "clinica" ? "clinica.fem" : "infectologia.fem";
    }
    if(/\bisolamento\b/.test(line) && !/uti/.test(line)) return section === "clinica" ? "clinica.masc1Isolamento" : "infectologia.tb";
    return null;
  }

  // Leitos citados: "31/74", "enf 31 leito 74", "leito 4", "L4".
  const BED_RE = () => /\b(?:enf(?:ermaria)?\.?\s*)?(\d{1,3})\s*[\/\\]\s*(\d{1,3})\b|\benf(?:ermaria)?\.?\s*(\d{1,3})\s*(?:,|\/)?\s*(?:leito|l)\.?\s*(\d{1,3})\b|\b(?:leitos?|l)\.?\s*(\d{1,3}(?:\s*(?:,|e)\s*\d{1,3})*)\b(?!\s*(?:leitos?|vagas?))/g;
  function bedIds(text){
    const ids = [];
    const re = /\b(?:enf(?:ermaria)?\.?\s*)?(\d{1,3})\s*[\/\\]\s*(\d{1,3})\b(?!\s*[\/\\]\s*\d)|\benf(?:ermaria)?\.?\s*(\d{1,3})\s*(?:,|\/)?\s*(?:leito|l)\.?\s*(\d{1,3})\b|\b(?:leitos?|l)\.?\s*(\d{1,3}(?:\s*(?:,|e)\s*\d{1,3})*)\b/g;
    let m;
    while((m = re.exec(text))){
      if(m[1] && m[2]) ids.push(`${m[1]}/${m[2]}`);
      else if(m[3] && m[4]) ids.push(`${m[3]}/${m[4]}`);
      else if(m[5]) m[5].split(/\s*(?:,|e)\s*/).filter(Boolean).forEach(x => ids.push(`Leito ${x}`));
    }
    return [...new Set(ids)];
  }

  function removeSectorWords(line){
    return line
      .replace(/\bmasc(?:ulin[oa])?\.?\s*\d\b/g, " ")
      .replace(/\bm\s*\d\b(?=\s*(?:-|:|coletiv|isol|ppl|\(|$))/g, " ")
      .replace(/\bjp\s*(?:ii|2)\b|\bcovid\b|\binfluenza\b|\bmpox\b|\bclinic[oa]s?\b|\binfect[oa]?s?\b|\bleitos?\b(?=\s*(?:clinic|infect|\/|:))/g, " ")
      .replace(/\bfem(?:inin[oa])?\.?\b|\buti\b|\bcti\b|\bgeral\b|\bcoletiv[oa]s?\b|\bisolamento\b|\bisol\.?\b|\bppl\b|\btb\b|\binfecto(?:logia)?\b|\bclinica( medica)?\b|\bcm\b/g, " ");
  }

  function explicitCount(rest){
    if(/\b(sem vagas?|sem leitos?|nenhum|nenhuma|lotad[oa]s?|zerad[oa]|zero|indisponive(l|is)|bloquead[oa]s?|nao ha)\b/.test(rest)) return 0;
    const m = /(?:^|[:=\-–]|\s)(\d{1,2})\s*(?:leitos?|vagas?|disp|livres?|\(|$|\s*[-–:])/.exec(rest) || /^\s*[:=\-–]?\s*(\d{1,2})\s*$/.exec(rest);
    return m ? Number(m[1]) : null;
  }

  function parseCensusMessage(text){
    const lines = String(text || "").split(/\r?\n/);
    let section = null, current = null, femParent = false;
    const found = {};        // id -> {count, beds:[], lines:[]}
    const unrecognized = [], warnings = [], notes = [];
    for(const raw of lines){
      const line = norm(raw);
      if(!line) continue;
      // Avisos (previsão de alta, bloqueio, observação…) vão para Observações, não para um setor.
      if(/^(obs\b|observa|previs|aguard|bloquead|bloqueio|em higieniza|manutenc|atencao|importante)/.test(line)){
        notes.push(raw.trim().replace(/^[*_\s]+|[*_\s]+$/g, ""));
        continue;
      }
      if(/^(vagas? disponive|leitos? disponive|censo|bom dia|boa tarde|boa noite|segue)/.test(line)) continue;
      const hint = sectionHint(line);
      let sector = detectSector(line, hint || section);
      // Subitens de "CMF:" (Feminina tem leitos da Infecto e da Clínica): "* Leitos clínicos", "* Leitos infecto".
      if(femParent && (!sector || sector.endsWith(".fem")) && hint) sector = hint === "clinica" ? "clinica.fem" : "infectologia.fem";
      else if(sector) femParent = false;
      if(hint && !sector){ section = hint; current = null; continue; }
      // "CMF:" sozinho é só um cabeçalho: os leitos vêm nos subitens.
      if(sector && sector.endsWith(".fem") && !hint && /:\s*$/.test(line) && !bedIds(removeSectorWords(line)).length){
        femParent = true; current = null; continue;
      }
      if(hint) section = hint;
      if(sector){
        const entry = found[sector] || (found[sector] = {count:null, beds:[], lines:[]});
        entry.lines.push(raw.trim());
        const rest = removeSectorWords(line);
        const beds = bedIds(rest);
        beds.forEach(b => entry.beds.includes(b) || entry.beds.push(b));
        const count = explicitCount(rest.replace(BED_RE(), " "));
        // Mais de uma linha para o mesmo setor (ex.: dois isolamentos da Masc 1): soma.
        if(count !== null) entry.count = entry.count === null ? count : entry.count + count;
        else entry.implicit = (entry.implicit || 0) + beds.length;
        current = sector;
        const sec = byId[sector];
        if(sec.key === "fem" && !hint && !section && !femParent) warnings.push(`"${raw.trim()}": não ficou claro se é Feminina da Infectologia ou da Clínica Médica (considerei Infectologia). Confira.`);
        continue;
      }
      const beds = bedIds(line);
      if(current && beds.length){
        beds.forEach(b => found[current].beds.includes(b) || found[current].beds.push(b));
        found[current].lines.push(raw.trim());
        continue;
      }
      if(/^(bom dia|boa tarde|boa noite|ola|segue|censo|leitos? disponive|atualiza|obs)/.test(line)) continue;
      unrecognized.push(raw.trim());
    }
    const result = {infectologia:{}, clinica:{}, availableBeds:{infectologia:{}, clinica:{}}, items:[], unrecognized, warnings, notes};
    for(const [id, entry] of Object.entries(found)){
      const sec = byId[id];
      const count = entry.count !== null ? entry.count + (entry.implicit || 0) : entry.beds.length;
      if(entry.count !== null && entry.beds.length && count !== entry.beds.length){
        warnings.push(`${sec.label}: a mensagem diz ${count} leito(s), mas lista ${entry.beds.length} identificação(ões). Usei ${count}.`);
      }
      result[sec.section][sec.key] = String(count);
      result.availableBeds[sec.section][sec.key] = entry.beds.join(", ");
      result.items.push({id, section:sec.section, key:sec.key, label:sec.label, count, beds:entry.beds, lines:entry.lines});
    }
    const order = SECTORS.map(s => `${s.section}.${s.key}`);
    result.items.sort((a,b) => order.indexOf(a.id) - order.indexOf(b.id));
    return result;
  }

  root.scirParseCensus = parseCensusMessage;
  root.SCIR_CENSUS_SECTORS = SECTORS;
  if(typeof module !== "undefined" && module.exports) module.exports = {parseCensusMessage, SECTORS};
})(typeof window !== "undefined" ? window : globalThis);
