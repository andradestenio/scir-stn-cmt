// Resumo do plantão para o widget do iPhone. Este resumo é público (o widget não guarda senha),
// então só saem totais e horários do plantão: nunca paciente, HD, origem, destino,
// motivo de negativa, observações, plantonista, nomes ou telefones das escalas, números de leito,
// remetente ou assunto de e-mail, nem identificadores.
const TZ_OFFSET_MS = 4 * 3600000; // America/Porto_Velho, sem horário de verão.
const DAY = 86400000;
const KINDS = ["yellow","green","red","blue","transfer"];
const waitingTransfer = r => r.module === "transfer" && (r.externalTransferStatus === "aguardando" || r.externalTransferStatus === "solicitada");
const bluePending = r => r.module === "blue" && r.blueOutcome === "pendente";

const timeOf = value => { const ms = new Date(value || NaN).getTime(); return Number.isFinite(ms) ? ms : null; };
// Hora local (minutos desde a meia-noite) mais próxima e posterior a "from".
function localClock(from, minutes){
  const midnight = Math.floor((from - TZ_OFFSET_MS) / DAY) * DAY + TZ_OFFSET_MS;
  return midnight + minutes * 60000;
}
// Mesma regra da Linha do plantão (sbarRequestTimestamp).
function requestAt(record, started, now){
  const match = /^(\d{1,2}):(\d{2})/.exec(String(record?.requestTime || ""));
  if(!match) return timeOf(record?.createdAt);
  let ms = localClock(started, Number(match[1]) * 60 + Number(match[2]));
  if(ms < started - 3 * 3600000) ms += DAY;
  if(ms > now + 5 * 60000) ms -= DAY;
  return ms;
}
// Fim previsto, lido do turno: "Noite — 19h00 às 07h00".
function plannedEnd(type, started){
  const match = /(\d{1,2})h(\d{2})\s*às\s*(\d{1,2})h(\d{2})/.exec(String(type || ""));
  if(!match) return null;
  const from = Number(match[1]) * 60 + Number(match[2]), to = Number(match[3]) * 60 + Number(match[4]);
  let begin = localClock(started, from);
  // O início real pode ser antes ou depois da hora do turno: usa a mais próxima.
  if(begin - started > DAY / 2) begin -= DAY;
  if(started - begin > DAY / 2) begin += DAY;
  return begin + ((to - from + 1440) % 1440 || 1440) * 60000;
}
// Leitos livres por setor (soma), com a UTI à parte. null = não informado.
const CENSUS = [
  ["infectologia", ["masc2","masc2Ppl","masc3","fem","tb"], ["utiColetivo","utiIsolamento"]],
  ["clinica", ["masc1","masc1Isolamento","fem"], ["utiGeral"]],
  ["prontoAtendimento", ["masc","fem","isolamento"], []]
];
function sumOf(values, keys){
  const list = keys.map(key => String(values?.[key] ?? "").trim()).filter(text => text !== "").map(Number).filter(Number.isFinite);
  return list.length ? list.reduce((total, n) => total + Math.max(0, n), 0) : null;
}
function censusSummary(census){
  const sections = CENSUS.map(([key, ward, uti]) => ({key, ward:sumOf(census?.[key], ward), uti:sumOf(census?.[key], uti),
    beds:Object.fromEntries([...ward, ...uti].map(name => [name, sumOf(census?.[key], [name])]))}));
  if(sections.every(item => item.ward === null && item.uti === null)) return null;
  const typed = /^\d{4}-\d{2}-\d{2}$/.test(census?.censusDate || "") && /^\d{2}:\d{2}/.test(census?.censusTime || "")
    ? timeOf(`${census.censusDate}T${census.censusTime.slice(0, 5)}:00-04:00`) : null;
  return {at:typed ?? timeOf(census?.updatedAt), sections};
}
// Setores com gente de plantão agora: só quantos são e até que horas.
function onDutySummary(scales, now){
  const rows = [];
  for(const scale of Array.isArray(scales) ? scales : []){
    let count = 0, until = null;
    for(const person of Array.isArray(scale?.people) ? scale.people : []){
      const at = (day, text) => { const [h, m] = String(text).split(":").map(Number); return Date.UTC(scale.year, scale.month - 1, day, h, m || 0) + TZ_OFFSET_MS; };
      const ends = (Array.isArray(person?.shifts) ? person.shifts : []).filter(shift => shift?.start && shift?.end && !shift.absence).map(shift => {
        const start = at(shift.day, shift.start);
        let end = at(shift.day, shift.end);
        if(end <= start) end += DAY;
        return start <= now && end > now ? end : null;
      }).filter(end => end !== null);
      if(ends.length){ count++; until = Math.max(until ?? 0, ...ends); }
    }
    if(count) rows.push({sector:String(scale.sector || "Setor").replace(/\s+/g, " ").trim().slice(0, 28), count, until});
  }
  return rows.slice(0, 12);
}
// E-mails do plantão sem ciência nem resposta (mesmo recorte da Caixa de entrada): só a quantidade.
function openEmails(state, started, ended){
  const box = state.inboxMail;
  if(!box || box.shiftId !== state.shift.id) return 0;
  return Object.values(box.items || {}).filter(item => {
    if(!item || item.excludedAt || item.respondedAt || item.acknowledgedAt) return false;
    const at = timeOf(item.receivedAt);
    return at === null || (at >= started - 60000 && at <= (ended ?? Infinity));
  }).length;
}
// Próximo plantão do NIR no calendário do login principal.
function nextShift(shifts, now){
  const list = (Array.isArray(shifts) ? shifts : [])
    .filter(item => (item?.sector || "NIR") === "NIR" && /^\d{4}-\d{2}-\d{2}$/.test(item?.date || "") && /^\d{2}:\d{2}/.test(item?.start || ""))
    .map(item => ({at:timeOf(`${item.date}T${item.start.slice(0, 5)}:00-04:00`), turn:String(item.turn || "").slice(0, 20)}))
    .filter(item => item.at !== null && item.at > now)
    .sort((a, b) => a.at - b.at);
  return list[0] || null;
}

export function shiftWidgetSummary(state, now=Date.now()){
  const shift = state?.shift;
  const started = timeOf(shift?.startedAt);
  const shared = {census:censusSummary(state?.bedCensus), onDuty:onDutySummary(state?.sectorScales, now), nextShift:nextShift(state?.calendarShifts, now)};
  if(!shift || started === null) return {hasShift:false, ...shared};
  const active = String(shift.status || "").toUpperCase() !== "ENCERRADO";
  const records = (Array.isArray(state.records) ? state.records : []).filter(r => KINDS.includes(r?.module));
  const counts = Object.fromEntries(KINDS.map(kind => [kind, records.filter(r => r.module === kind).length]));
  const endedAt = active ? null : timeOf(shift.endedAt);
  const reference = endedAt ?? now;
  const open = records.filter(r => r.module === "yellow" || waitingTransfer(r) || bluePending(r));
  const waits = open.map(r => requestAt(r, started, reference)).filter(at => at !== null);
  return {
    hasShift:true,
    ...shared,
    active,
    type:String(shift.type || "").split("—")[0].trim().slice(0, 20),
    startedAt:started,
    endsAt:plannedEnd(shift.type, started),
    endedAt,
    pending:open.length,
    oldestAt:waits.length ? Math.min(...waits) : null,
    emails:openEmails(state, started, endedAt),
    counts
  };
}

// O mesmo resumo em texto curto, para o Atalho do Apple Watch. Nada além do que o resumo já traz.
export function shiftWidgetText(summary, now=Date.now()){
  const local = ms => new Date(ms - TZ_OFFSET_MS), two = n => String(n).padStart(2, "0");
  const clock = ms => `${two(local(ms).getUTCHours())}:${two(local(ms).getUTCMinutes())}`;
  const day = ms => `${two(local(ms).getUTCDate())}/${two(local(ms).getUTCMonth() + 1)}`;
  const span = ms => { const m = Math.max(0, Math.round(ms / 60000)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${two(m % 60)}`; };
  const next = summary.nextShift ? `Próximo: ${day(summary.nextShift.at)} às ${clock(summary.nextShift.at)}` : "";
  const blocks = [];
  if(!summary.hasShift) blocks.push(["Sem plantão aberto", next]);
  else{
    const n = summary.pending, end = summary.endedAt ?? now;
    blocks.push([
      n ? `${n} ${n === 1 ? "pendência" : "pendências"}` : "Sem pendências",
      n && summary.oldestAt ? `Mais antiga: ${span(end - summary.oldestAt)}` : "",
      summary.emails ? `E-mails sem resposta: ${summary.emails}` : ""
    ]);
    blocks.push(summary.active
      ? [`Início ${clock(summary.startedAt)}`, `Decorrido ${span(now - summary.startedAt)}`]
      : [summary.endedAt ? `Encerrado às ${clock(summary.endedAt)}` : "Plantão encerrado", next]);
  }
  if(summary.census){
    const names = {infectologia:"Infecto", clinica:"Clínica", prontoAtendimento:"PA"};
    const wards = {
      infectologia:{masc2:"Masc 2", masc2Ppl:"Masc 2 PPL", masc3:"Masc 3", fem:"Fem", tb:"Isol. TB", utiColetivo:"UTI coletivo", utiIsolamento:"UTI isol."},
      clinica:{masc1:"Masc 1", masc1Isolamento:"Masc 1 isol.", fem:"Fem", utiGeral:"UTI geral"},
      prontoAtendimento:{masc:"Masc", fem:"Fem", isolamento:"Isol."}
    };
    // Só os tipos com vaga; o setor informado e sem nenhuma aparece como "sem vaga".
    blocks.push([`VAGAS${summary.census.at ? ` ${day(summary.census.at)} ${clock(summary.census.at)}` : ""}`,
      ...summary.census.sections.filter(x => x.ward !== null || x.uti !== null).map(x => {
        const free = Object.entries(wards[x.key]).filter(([key]) => x.beds[key] > 0).map(([key, label]) => `${label} ${x.beds[key]}`);
        return `${names[x.key]}: ${free.join(", ") || "sem vaga"}`;
      })]);
  }
  if(summary.onDuty.length) blocks.push(["NO PLANTÃO", ...summary.onDuty.map(x => `${x.sector}: ${x.count}, até ${clock(x.until)}`)]);
  return blocks.map(lines => lines.filter(Boolean).join("\n")).join("\n\n");
}
