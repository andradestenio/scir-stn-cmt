// Assistentes do plantão: vaga compatível com pendências, lembrete da passagem, histórico do paciente
// no formulário e modo noturno. Usa globais do index.html (state, $, escapeHtml, BED_CENSUS_LABELS, toast…).
(function(){
  const num = v => { const s = String(v ?? "").trim(); if(s === "") return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
  const norm = t => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

  // ───── 1. Vaga compatível: leitos livres no censo que servem para uma pendência em aberto ─────
  const INF = ["masc2","masc2Ppl","masc3","fem","tb","utiColetivo","utiIsolamento"].map(k => `infectologia.${k}`);
  const CLI = ["masc1","masc1Isolamento","fem","utiGeral"].map(k => `clinica.${k}`);
  const PA = ["masc","fem","isolamento"].map(k => `prontoAtendimento.${k}`);
  const PROFILE_FIELDS = {
    uti:["infectologia.utiColetivo","infectologia.utiIsolamento","clinica.utiGeral"],
    isolamento:["infectologia.tb","infectologia.utiIsolamento","clinica.masc1Isolamento","prontoAtendimento.isolamento"],
    infectologia:INF, clinica_medica:CLI, pronto_atendimento:PA,
    enfermaria:["infectologia.masc2","infectologia.masc2Ppl","infectologia.masc3","infectologia.fem","infectologia.tb","clinica.masc1","clinica.masc1Isolamento","clinica.fem"]
  };
  const SECTION_SHORT = {infectologia:"Infecto", clinica:"Clínica", prontoAtendimento:"PA"};
  function fieldLabel(path){
    const [sec, key] = path.split(".");
    const row = (BED_CENSUS_LABELS[sec] || []).find(([k]) => k === key);
    const label = row ? String(row[1]).replace(/ - Coletivo$/, "").replace(/ - /g, " ") : key;
    return `${label} (${SECTION_SHORT[sec]})`;
  }
  window.nirVacancyMatches = function(){
    const census = state.bedCensus || {};
    const out = [];
    (state.records || []).filter(r => r.module === "yellow").forEach(record => {
      const profiles = (typeof patientProfileKeys === "function" ? patientProfileKeys(record.patientProfile) : []).filter(p => PROFILE_FIELDS[p]);
      if(!profiles.length) return;
      let fields = PROFILE_FIELDS[profiles[0]];
      profiles.slice(1).forEach(p => { fields = fields.filter(f => PROFILE_FIELDS[p].includes(f)); });
      const beds = fields.map(path => {
        const [sec, key] = path.split("."); const value = num(census[sec]?.[key]);
        return value && value > 0 ? {path, label:fieldLabel(path), value, beds:String(census.availableBeds?.[sec]?.[key] || "").trim()} : null;
      }).filter(Boolean);
      if(beds.length) out.push({record, beds});
    });
    return out;
  };
  window.nirVacancyMarkup = function(){
    if(!state.shift || (typeof isShiftClosed === "function" && isShiftClosed())) return "";
    const matches = window.nirVacancyMatches();
    if(!matches.length) return "";
    notifyNewVacancies(matches);
    return `<div class="tl-vacancy"><div class="tl-vacancy-title"><svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 4v16"/><path d="M2 8h18a2 2 0 0 1 2 2v10"/><path d="M2 17h20"/><path d="M6 8v9"/></svg>Vaga compatível no censo (${matches.length})</div>${matches.map(m => `<button type="button" class="tl-vacancy-row" data-goto-record="${escapeHtml(m.record.id)}"><span class="tl-attention-name"><b>${escapeHtml(m.record.patient || "Paciente não informado")}</b><small>${escapeHtml(m.beds.map(b => `${b.label}: ${b.value}${b.beds ? ` · ${b.beds}` : ""}`).join(" | "))}</small></span><span class="tl-vacancy-badge">vaga</span></button>`).join("")}</div>`;
  };
  function notifyNewVacancies(matches){
    try{
      const key = `meunir-vacancy::${state.shift?.id || ""}`;
      const seen = new Set(JSON.parse(sessionStorage.getItem(key) || "[]"));
      const fresh = matches.filter(m => !seen.has(`${m.record.id}|${m.beds.map(b => b.path + b.value).join(",")}`));
      if(!fresh.length) return;
      matches.forEach(m => seen.add(`${m.record.id}|${m.beds.map(b => b.path + b.value).join(",")}`));
      sessionStorage.setItem(key, JSON.stringify([...seen]));
      const first = fresh[0];
      setTimeout(() => toast(`Vaga compatível: ${first.beds[0].label} para ${first.record.patient || "pendência em aberto"}${fresh.length > 1 ? ` e mais ${fresh.length - 1}` : ""}.`), 300);
    }catch(error){}
  }

  // ───── 3. Lembrete antes da passagem do plantão ─────
  function shiftEnd(){
    const shift = state.shift; if(!shift) return null;
    const m = /às\s*(\d{1,2})h(\d{2})/i.exec(String(shift.type || ""));
    const start = new Date(shift.startedAt || (shift.date ? `${shift.date}T07:00:00` : 0));
    if(!m || Number.isNaN(start.getTime())) return null;
    const end = new Date(start); end.setHours(Number(m[1]), Number(m[2]), 0, 0);
    if(end.getTime() <= start.getTime() + 30 * 60000) end.setDate(end.getDate() + 1);
    return end;
  }
  function censusAgeMinutes(){
    const c = state.bedCensus || {};
    const t = c.censusDate && c.censusTime ? new Date(`${c.censusDate}T${c.censusTime}:00`) : c.updatedAt ? new Date(c.updatedAt) : null;
    return t && !Number.isNaN(t.getTime()) ? Math.round((Date.now() - t.getTime()) / 60000) : null;
  }
  window.nirHandoffMarkup = function(){
    if(!state.shift || (typeof isShiftClosed === "function" && isShiftClosed())) return "";
    const end = shiftEnd(); if(!end) return "";
    const left = Math.round((end.getTime() - Date.now()) / 60000);
    if(left > 30 || left < -90) return "";
    const stale = (state.records || []).filter(r => r.module === "yellow").filter(r => {
      const t = new Date(r.updatedAt || r.createdAt || 0).getTime(); return t > 0 && Date.now() - t >= 3 * 3600000;
    });
    const age = censusAgeMinutes();
    const items = [];
    if(stale.length) items.push(`${stale.length} pendência${stale.length > 1 ? "s" : ""} sem atualização há +3h: ${stale.slice(0, 3).map(r => r.patient || "sem nome").join(", ")}${stale.length > 3 ? "…" : ""}`);
    if(age === null) items.push("Censo de leitos ainda não registrado neste plantão");
    else if(age >= 360) items.push(`Censo de leitos atualizado há ${formatMinutesLabel(age)}`);
    if(!items.length) items.push("Tudo em dia. Confira o SBAR antes de passar o plantão.");
    try{
      const key = `meunir-handoff::${state.shift.id || ""}`;
      if(!sessionStorage.getItem(key)){ sessionStorage.setItem(key, "1"); setTimeout(() => toast(left > 0 ? `Faltam ${left} min para a passagem do plantão.` : "Hora da passagem do plantão."), 400); }
    }catch(error){}
    const when = left > 0 ? `Passagem do plantão em ${left} min` : left === 0 ? "Passagem do plantão agora" : `Passagem do plantão: ${formatMinutesLabel(-left)} atrasada`;
    return `<div class="tl-handoff"><div class="tl-handoff-title"><svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2"/><path d="M5 3 2 6"/><path d="m22 6-3-3"/></svg>${escapeHtml(when)}<button type="button" class="tl-handoff-btn" data-goto-view="sbar">Abrir SBAR</button></div><ul>${items.map(t => `<li>${escapeHtml(t)}</li>`).join("")}</ul></div>`;
  };

  // ───── 4. Histórico do paciente no formulário do registro ─────
  const MODULE_LABEL = {yellow:"Pendência", green:"Autorização", red:"Negativa", blue:"Avaliação/Exame", transfer:"Transferência externa"};
  function patientHistory(name){
    const key = norm(name); if(key.length < 6) return [];
    const hits = [];
    const add = (record, shift, current) => {
      const k = norm(record.patient); if(!k || record.id === (typeof editingRecordId !== "undefined" ? editingRecordId : null)) return;
      if(!(k === key || k.startsWith(key) || key.startsWith(k) && k.length >= 8)) return;
      hits.push({record, date:shift?.date || "", current});
    };
    (state.records || []).forEach(r => add(r, state.shift, true));
    (state.history || []).forEach(h => (h.records || []).forEach(r => add(r, h.shift, false)));
    return hits.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }
  function renderPatientHistory(){
    const input = $("patient"); if(!input) return;
    let box = $("patientHistoryNote");
    if(!box){ box = document.createElement("div"); box.id = "patientHistoryNote"; box.className = "patient-history-note hidden"; input.insertAdjacentElement("afterend", box); }
    const hits = patientHistory(input.value);
    if(!hits.length){ box.classList.add("hidden"); box.innerHTML = ""; return; }
    const detail = h => {
      const r = h.record; const extra = r.module === "red" && typeof denialReasonText === "function" ? denialReasonText(r) : r.module === "green" ? (typeof recordDestinationText === "function" ? recordDestinationText(r) : r.destination) : "";
      return `<li><b>${h.current ? "Neste plantão" : escapeHtml(h.date ? formatDate(h.date) : "Plantão anterior")}</b> · ${MODULE_LABEL[r.module] || "Registro"}${extra ? ` — ${escapeHtml(extra)}` : ""}${r.origin ? ` <span>(${escapeHtml(r.origin)})</span>` : ""}</li>`;
    };
    box.innerHTML = `<strong>Já passou pelo NIR (${hits.length})</strong><ul>${hits.slice(0, 4).map(detail).join("")}</ul>${hits.length > 4 ? `<small>e mais ${hits.length - 4} registro${hits.length - 4 > 1 ? "s" : ""}.</small>` : ""}`;
    box.classList.remove("hidden");
  }
  let historyTimer = null;
  document.addEventListener("input", event => { if(event.target?.id === "patient"){ clearTimeout(historyTimer); historyTimer = setTimeout(renderPatientHistory, 250); } });
  document.addEventListener("change", event => { if(event.target?.id === "patient") renderPatientHistory(); });
  window.nirRenderPatientHistory = renderPatientHistory;


  // ───── Registro de ponto: abre o Portal do Servidor e pede confirmação; confirmado, marca no calendário ─────
  const PORTAL_URL = "https://portaldoservidor.sistemas.ro.gov.br/";
  let pontoContext = null;
  window.nirOpenPortal = function(){
    try{ return window.open(PORTAL_URL, "portalDoServidor", "noopener=no,width=1180,height=820"); }catch(error){ return null; }
  };
  const TURN_FROM_TYPE = [[/^tarde\s*\/\s*noite/i,"Tarde/Noite"],[/^manh/i,"Manhã"],[/^tarde/i,"Tarde"],[/^noite/i,"Noite"],[/^dia/i,"Dia (12h)"],[/^24/i,"24 horas"]];
  function calendarEntryFor(shift){
    state.calendarShifts = Array.isArray(state.calendarShifts) ? state.calendarShifts : [];
    const date = shift?.date || new Date().toISOString().slice(0, 10);
    const type = String(shift?.type || "");
    const turn = (TURN_FROM_TYPE.find(([re]) => re.test(type)) || [null, ""])[1];
    const sameDay = state.calendarShifts.filter(x => x.date === date && (x.sector || "NIR") === "NIR");
    let entry = sameDay.find(x => !turn || x.turn === turn) || sameDay[0];
    if(!entry){
      const m = /(\d{1,2})h(\d{2})\s*às\s*(\d{1,2})h(\d{2})/i.exec(type);
      const start = m ? `${m[1].padStart(2, "0")}:${m[2]}` : "";
      let hours = "";
      if(m){ let h = (Number(m[3]) * 60 + Number(m[4])) - (Number(m[1]) * 60 + Number(m[2])); if(h <= 0) h += 1440; hours = String(Math.round(h / 60)); }
      entry = {id:crypto.randomUUID ? crypto.randomUUID() : `calendar-${Date.now()}`, date, turn:turn || "Plantão", sector:"NIR", start, hours, end:typeof calculateShiftEnd === "function" ? calculateShiftEnd(start, hours) : ""};
      state.calendarShifts.push(entry);
    }
    return entry;
  }
  function closePonto(){ $("pontoDialog")?.close(); pontoContext = null; }
  window.nirPontoPrompt = function(kind, shift, {openPortal=true}={}){
    pontoContext = {kind, shift:shift ? {...shift} : (state.shift ? {...state.shift} : null)};
    if(openPortal) window.nirOpenPortal();
    const d = $("pontoDialog"); if(!d) return;
    $("pontoTitle").textContent = kind === "entrada" ? "Ponto de entrada" : "Ponto de saída";
    $("pontoText").textContent = `O Portal do Servidor foi aberto em outra janela. Você já registrou o ponto de ${kind === "entrada" ? "entrada" : "saída"}?`;
    if(typeof d.showModal === "function") d.showModal(); else d.setAttribute("open", "");
  };
  document.addEventListener("click", event => {
    const t = event.target.closest?.("[data-ponto]"); if(!t) return;
    const action = t.dataset.ponto;
    if(action === "portal"){ window.nirOpenPortal(); return; }
    if(action === "no"){ closePonto(); toast("Tudo bem. Não esqueça de registrar o ponto no Portal do Servidor."); return; }
    if(action === "yes" && pontoContext){
      const entry = calendarEntryFor(pontoContext.shift);
      const now = new Date(); const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
      if(pontoContext.kind === "entrada") entry.pontoEntrada = hhmm; else entry.pontoSaida = hhmm;
      const kind = pontoContext.kind;
      closePonto(); saveState();
      if(typeof renderCalendar === "function") try{ renderCalendar(); }catch(error){}
      toast(`Ponto de ${kind === "entrada" ? "entrada" : "saída"} marcado em Meus plantões (${hhmm}).`);
    }
  });
  // Selinhos de entrada/saída no evento do calendário.
  window.nirPontoBadges = function(entry){
    const b = [];
    if(entry?.pontoEntrada) b.push(`<span class="ponto-check">✓ Entrada ${escapeHtml(entry.pontoEntrada)}</span>`);
    if(entry?.pontoSaida) b.push(`<span class="ponto-check">✓ Saída ${escapeHtml(entry.pontoSaida)}</span>`);
    return b.length ? `<div class="ponto-checks">${b.join("")}</div>` : "";
  };

  // ───── 6. Modo noturno ─────
  const THEME_KEY = "meunir-theme";
  function applyTheme(dark){
    document.documentElement.classList.toggle("theme-dark", dark);
    const btn = $("themeToggle");
    if(btn){ btn.setAttribute("aria-pressed", dark ? "true" : "false"); btn.title = dark ? "Voltar ao modo claro" : "Modo noturno"; }
  }
  window.nirToggleTheme = function(){
    const dark = !document.documentElement.classList.contains("theme-dark");
    try{ localStorage.setItem(THEME_KEY, dark ? "dark" : "light"); }catch(error){}
    applyTheme(dark);
  };
  document.addEventListener("click", event => { if(event.target.closest?.("#themeToggle")) window.nirToggleTheme(); });
  try{ applyTheme(localStorage.getItem(THEME_KEY) === "dark"); }catch(error){}
})();
