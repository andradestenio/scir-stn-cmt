// Passagem de plantão: localiza o plantão encerrado imediatamente anterior (de qualquer login)
// e devolve só o necessário para a passagem — quem passou e o que ficou em aberto.

function clean(value, size=160){
  const text = String(value ?? "").replace(/\s+/g," ").trim();
  return text.length > size ? `${text.slice(0,size - 1).trim()}…` : text;
}

function closedShifts(appState){
  const list = [];
  const seen = new Set();
  const push = (shift, records) => {
    if(!shift?.endedAt || seen.has(shift.id || shift.endedAt)) return;
    seen.add(shift.id || shift.endedAt);
    list.push({shift, records:Array.isArray(records) ? records : []});
  };
  if(appState?.shift && String(appState.shift.status || "").toUpperCase() === "ENCERRADO") push(appState.shift, appState.records);
  for(const item of Array.isArray(appState?.history) ? appState.history : []) push(item?.shift, item?.records);
  return list;
}

export function openItemsAtEnd(records){
  return (Array.isArray(records) ? records : [])
    .filter(r => r?.module === "yellow" || (r?.module === "transfer" && (r.externalTransferStatus === "aguardando" || r.externalTransferStatus === "solicitada")))
    .map(r => ({
      kind:r.module === "transfer" ? "transfer" : "yellow",
      patient:clean(r.patient,120) || "Paciente não informado",
      requestTime:clean(r.requestTime,8),
      destination:clean(r.destination,120),
      status:clean(r.status,160)
    }))
    .slice(0,40);
}

// Escolhe o plantão encerrado cujo fim fica mais perto do início do plantão atual
// (de 24 h antes até 8 h depois), ignorando o próprio plantão atual.
export function findPreviousHandoff(states, {startedAt, excludeShiftId=null, now=Date.now()}={}){
  const start = new Date(startedAt || now).getTime();
  let best = null;
  for(const appState of Array.isArray(states) ? states : []){
    for(const {shift, records} of closedShifts(appState)){
      if(excludeShiftId && shift.id === excludeShiftId) continue;
      const ended = new Date(shift.endedAt).getTime();
      if(!Number.isFinite(ended) || ended > now || ended < start - 24 * 3600000 || ended > start + 8 * 3600000) continue;
      const distance = Math.abs(ended - start);
      if(!best || distance < best.distance) best = {distance, shift, records};
    }
  }
  if(!best) return {found:false};
  return {
    found:true,
    professional:clean(best.shift.professional,160),
    date:clean(best.shift.date,10),
    type:clean(best.shift.type,80),
    endedAt:best.shift.endedAt,
    shiftId:best.shift.id || null,
    openItems:openItemsAtEnd(best.records)
  };
}
