// Resumo do plantão para o widget do iPhone. Este resumo é público (o widget não guarda senha),
// então só saem totais, tipos, horários e situação: nunca paciente, HD, origem, destino,
// motivo de negativa, observações, plantonista ou identificadores.
const TZ_OFFSET_MS = 4 * 3600000; // America/Porto_Velho, sem horário de verão.
const DAY = 86400000;
const PENDING_STATUS = {monitorar:"Monitorar", em_fila:"Em fila", aguardando_resposta:"Aguardando resposta"};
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
function statusOf(record){
  if(record.module === "yellow"){
    const raw = Array.isArray(record.pendingStatus) ? record.pendingStatus : [record.pendingStatus];
    return Object.keys(PENDING_STATUS).filter(key => raw.includes(key)).map(key => PENDING_STATUS[key]).join(" · ") || "Monitorar";
  }
  if(record.module === "transfer") return record.externalTransferStatus === "autorizada" ? "Autorizada" : waitingTransfer(record) ? "Aguardando resposta" : "";
  if(record.module === "blue") return ({autorizado:"Autorizado", pendente:"Pendente", negado:"Negado"})[record.blueOutcome] || "";
  return "";
}

export function shiftWidgetSummary(state, now=Date.now()){
  const shift = state?.shift;
  const started = timeOf(shift?.startedAt);
  if(!shift || started === null) return {hasShift:false};
  const active = String(shift.status || "").toUpperCase() !== "ENCERRADO";
  const records = (Array.isArray(state.records) ? state.records : []).filter(r => KINDS.includes(r?.module));
  const counts = Object.fromEntries(KINDS.map(kind => [kind, records.filter(r => r.module === kind).length]));
  const reference = active ? now : timeOf(shift.endedAt) ?? now;
  return {
    hasShift:true,
    active,
    type:String(shift.type || "").split("—")[0].trim().slice(0, 20),
    startedAt:started,
    endsAt:plannedEnd(shift.type, started),
    endedAt:active ? null : timeOf(shift.endedAt),
    pending:records.filter(r => r.module === "yellow" || waitingTransfer(r) || bluePending(r)).length,
    counts,
    events:records
      .map(r => ({kind:r.module === "blue" && r.blueRecordType === "exame" ? "exam" : r.module, at:requestAt(r, started, reference), status:statusOf(r)}))
      .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
      .slice(0, 20)
  };
}
