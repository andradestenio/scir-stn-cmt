(() => {
  // Caixa de entrada do NIR — lista as mensagens recentes (somente leitura).
  const AUTO_REFRESH_MS = 60 * 1000;
  const esc = value => String(value ?? "").replace(/[&<>"']/g,c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const $ = id => document.getElementById(id);
  let messages = [], source = null, loading = false, timer = null, controller = null;

  function formatDate(value){
    const date = new Date(value);
    const now = new Date();
    const sameDay = date.toLocaleDateString("pt-BR",{timeZone:"America/Porto_Velho"}) === now.toLocaleDateString("pt-BR",{timeZone:"America/Porto_Velho"});
    return sameDay
      ? date.toLocaleTimeString("pt-BR",{timeZone:"America/Porto_Velho",hour:"2-digit",minute:"2-digit"})
      : date.toLocaleString("pt-BR",{timeZone:"America/Porto_Velho",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"});
  }
  function diagnostic(kind,title,text){
    const node = $("inboxDiagnostic");
    if(!node) return;
    node.className = `inbox-diagnostic ${kind}`;
    node.innerHTML = `<strong>${esc(title)}</strong>${esc(text)}`;
    node.hidden = false;
  }
  // ───── E-mails do plantão ativo, com lido / ciente / respondido ─────
  const keyOf = m => m.messageId || (m.zimbraId ? `zimbra:${m.zimbraId}` : (m.uid ? `uid:${m.uid}` : ""));
  const icon = name => window.scirInbox?.icon?.(name) || "";
  const STATUS = {
    pending:{label:"Novo", cls:"pending"},
    read:{label:"Lido", cls:"read"},
    acknowledged:{label:"Ciente", cls:"acknowledged", icon:"thumbs-up"},
    responded:{label:"Respondido", cls:"responded", icon:"send"}
  };
  function statusOf(entry){
    if(!entry) return "pending";
    if(entry.respondedAt) return "responded";
    if(entry.acknowledgedAt) return "acknowledged";
    if(entry.readAt) return "read";
    return "pending";
  }
  function shiftFilter(list){
    const win = window.scirInbox?.shiftWindow?.();
    if($("inboxShowAll")?.checked || !win) return list;
    const start = new Date(win.startedAt).getTime();
    const end = win.active ? Infinity : new Date(win.endedAt || Date.now()).getTime();
    return list.filter(m => { const t = new Date(m.receivedAt).getTime(); return Number.isFinite(t) && t >= start && t <= end; });
  }
  function shiftNote(){
    const note = $("inboxShiftNote");
    if(!note) return;
    const win = window.scirInbox?.shiftWindow?.();
    if($("inboxShowAll")?.checked){ note.textContent = "Mostrando todas as mensagens recentes (inclusive fora do plantão)."; return; }
    if(!win){ note.textContent = "Inicie um plantão para ver e controlar os e-mails dele."; return; }
    const when = new Date(win.startedAt).toLocaleString("pt-BR",{timeZone:"America/Porto_Velho",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"});
    note.textContent = win.active ? `E-mails recebidos desde o início do plantão (${when}).` : `Plantão encerrado: e-mails recebidos durante o último plantão (início ${when}).`;
  }
  function render(){
    const list = $("inboxList");
    if(!list) return;
    shiftNote();
    const term = ($("inboxSearch")?.value || "").trim().toLocaleLowerCase("pt-BR");
    const onlyUnread = $("inboxOnlyUnread")?.checked;
    const scoped = shiftFilter(messages);
    const visible = scoped.filter(m => (!onlyUnread || statusOf(window.scirInbox?.status?.(keyOf(m))) === "pending") &&
      (!term || `${m.from} ${m.subject} ${m.preview || ""}`.toLocaleLowerCase("pt-BR").includes(term)));
    $("inboxCount").textContent = scoped.length ? `${visible.length} de ${scoped.length} e-mail(s)` : "";
    if(!visible.length){
      list.innerHTML = `<div class="inbox-empty">${loading ? "Carregando a caixa de entrada…" : scoped.length ? "Nenhuma mensagem corresponde ao filtro." : messages.length ? "Nenhum e-mail recebido neste plantão até agora." : "Nenhuma mensagem para exibir."}</div>`;
      return;
    }
    const overdueMs = (window.scirInbox?.overdueMinutes || 30) * 60000;
    list.innerHTML = visible.map(m => {
      const key = keyOf(m);
      const entry = window.scirInbox?.status?.(key);
      const status = statusOf(entry);
      const meta = STATUS[status];
      const late = entry && !entry.acknowledgedAt && !entry.respondedAt && Date.now() - new Date(m.receivedAt).getTime() > overdueMs;
      const age = Math.round((Date.now() - new Date(m.receivedAt).getTime()) / 60000);
      const ageLabel = age < 60 ? `${age} min` : `${Math.floor(age / 60)}h${String(age % 60).padStart(2,"0")}`;
      return `<div class="inbox-item status-${meta.cls}${late ? " late" : ""}" data-inbox-index="${messages.indexOf(m)}">
        <button type="button" class="inbox-open" data-inbox-open="${messages.indexOf(m)}">
          <span><span class="inbox-from">${esc(m.from)}</span><br><span class="inbox-subject">${esc(m.subject)}</span></span>
          <span class="inbox-meta">${esc(formatDate(m.receivedAt))}${m.hasAttachments ? `<span class="inbox-clip" title="Possui anexo" aria-label="Possui anexo">${icon("attach")}</span>` : ""}</span>
          ${m.preview ? `<span class="inbox-preview">${esc(m.preview)}</span>` : ""}
        </button>
        ${entry ? `<div class="inbox-status-bar">
          <span class="inbox-status-tag ${meta.cls}">${meta.icon ? icon(meta.icon) : ""}${meta.label}</span>
          ${late ? `<span class="inbox-late-tag" title="Sem ciência ou resposta">${icon("alarm")}há ${ageLabel}</span>` : ""}
          <span class="inbox-status-actions">
            ${status !== "acknowledged" && status !== "responded" ? `<button type="button" class="inbox-action" data-inbox-key="${esc(key)}" data-inbox-action="acknowledged">${icon("thumbs-up")}Ciente</button>` : ""}
            ${status !== "responded" ? `<button type="button" class="inbox-action" data-inbox-key="${esc(key)}" data-inbox-action="responded">${icon("send")}Respondido</button>` : ""}
            <select class="inbox-status-select" data-inbox-key="${esc(key)}" aria-label="Alterar status">
              ${Object.entries(STATUS).map(([value, st]) => `<option value="${value}"${value === status ? " selected" : ""}>${st.label}</option>`).join("")}
            </select>
          </span>
        </div>` : ""}
      </div>`;
    }).join("");
  }
  async function load(){
    if(loading) return;
    loading = true; controller?.abort(); controller = new AbortController();
    const button = $("inboxRefresh"); if(button) button.disabled = true;
    render();
    let serverError = null;
    try{
      // O servidor do SCIR é bloqueado pela rede da SESAU: com o conector do Chrome presente, ele vem primeiro.
      if(window.scirEmailBridge?.available){
        try{
          const result = await window.scirEmailBridge.listInbox();
          messages = result.messages || []; source = "browser";
          diagnostic("ok","Lendo pelo webmail deste computador (conector do Chrome).",` Atualizado às ${formatDate(new Date())}.`);
          return;
        }catch(bridgeError){ /* tenta pelo servidor */ }
      }
      const result = await window.scirEmailServer.listInbox(controller.signal);
      messages = result.messages || []; source = "server";
      diagnostic("ok",`Conectado ao Zimbra pelo servidor do SCIR${result.transport === "https" ? " (via webmail HTTPS — a porta IMAP está bloqueada para a nuvem)" : ""}.`,` Atualizado às ${formatDate(new Date())}.`);
    }catch(error){
      if(error.name === "AbortError" || error.code === "session"){loading = false; if(button) button.disabled = false; return;}
      serverError = error;
      try{
        const result = await window.scirEmailBridge.listInbox();
        messages = result.messages || []; source = "browser";
        diagnostic("warn","Lendo pelo webmail deste computador (conector do Chrome).",` O servidor do SCIR não alcançou o Zimbra: ${error.message}`);
      }catch(browserError){
        messages = []; source = null;
        diagnostic("error","Não foi possível abrir a caixa de entrada.",` Servidor: ${serverError.message} · Navegador: ${browserError.message}`);
      }
    }finally{
      loading = false; if(button) button.disabled = false;
      const win = window.scirInbox?.shiftWindow?.();
      if(win){
        const start = new Date(win.startedAt).getTime();
        const end = win.active ? Infinity : new Date(win.endedAt || Date.now()).getTime();
        const inShift = messages.filter(Boolean).filter(m => { const t = new Date(m.receivedAt).getTime(); return Number.isFinite(t) && t >= start && t <= end; });
        window.scirInbox.record(inShift.map(m => ({key:keyOf(m), from:m.from, subject:m.subject, receivedAt:m.receivedAt,
          target: source === "browser" ? {zimbraId:m.zimbraId, via:"browser", messageId:m.messageId}
            : m.uid ? {uid:m.uid, uidValidity:m.uidValidity, messageId:m.messageId}
            : {zimbraId:m.zimbraId, via:"server", messageId:m.messageId}})));
      }
      render();
    }
  }
  async function runDiagnosis(){
    const box = $("inboxDiagnoseReport"), button = $("inboxDiagnose");
    if(!box) return;
    box.hidden = false; box.innerHTML = "<p>Testando a conexão do servidor do SCIR com o Zimbra… (até 1 minuto)</p>";
    if(button) button.disabled = true;
    try{
      const response = await fetch("/api/email-message?diagnose=1",{credentials:"same-origin",cache:"no-store"});
      const body = await response.json().catch(() => null);
      if(!body) throw new Error(`Erro ${response.status}: a função da Vercel quebrou antes de responder (o diagnóstico não chegou a rodar).`);
      if(!response.ok) throw new Error(body.error || `Erro ${response.status}`);
      const icon = ok => ok === true ? "✅" : ok === false ? "❌" : "⏸️";
      box.innerHTML = `<p class="inbox-diagnose-summary ${body.ok ? "ok" : "error"}"><strong>${esc(body.summary)}</strong></p>
        <ol>${body.steps.map(step => `<li><span aria-hidden="true">${icon(step.ok)}</span> <strong>${esc(step.name)}</strong> — ${esc(step.detail)}${Number.isFinite(step.ms) ? ` <small>(${step.ms} ms)</small>` : ""}</li>`).join("")}</ol>
        <p class="inbox-diagnose-hint">Tire um print desta lista se precisar de ajuda. Ela não mostra senhas nem conteúdo de e-mails.</p>`;
    }catch(error){
      box.innerHTML = `<p class="inbox-diagnose-summary error"><strong>${esc(error.message)}</strong></p>`;
    }finally{
      if(button) button.disabled = false;
    }
  }
  function open(index){
    const m = messages[index];
    if(!m) return;
    const key = keyOf(m);
    const entry = window.scirInbox?.status?.(key);
    if(entry && !entry.readAt){ window.scirInbox.setStatus(key, "read"); render(); }
    const extra = {messageId:m.messageId,subject:m.subject,from:m.from,receivedAt:m.receivedAt};
    if(source === "browser") window.scirOpenEmail({zimbraId:m.zimbraId,via:"browser",...extra});
    else if(m.uid) window.scirOpenEmail({uid:m.uid,uidValidity:m.uidValidity,...extra});
    else window.scirOpenEmail({zimbraId:m.zimbraId,via:"server",...extra});
  }
  function visible(){return !$("caixaEntrada")?.classList.contains("hidden");}
  // Atualiza também com a aba fechada durante o plantão ativo, para o aviso no menu.
  function schedule(){
    clearInterval(timer);
    timer = setInterval(() => {
      const active = window.scirInbox?.shiftWindow?.()?.active;
      if(document.hidden) return;
      if(visible() || (active && window.scirEmailBridge?.available)) load();
    },AUTO_REFRESH_MS);
  }
  document.addEventListener("DOMContentLoaded",() => {
    $("inboxRefresh")?.addEventListener("click",load);
    $("inboxDiagnose")?.addEventListener("click",runDiagnosis);
    $("inboxSearch")?.addEventListener("input",render);
    $("inboxOnlyUnread")?.addEventListener("change",render);
    $("inboxShowAll")?.addEventListener("change",render);
    $("inboxList")?.addEventListener("click",event => {
      const action = event.target.closest("[data-inbox-action]");
      if(action){ window.scirInbox?.setStatus(action.dataset.inboxKey, action.dataset.inboxAction); render(); return; }
      const item = event.target.closest("[data-inbox-open]");
      if(item) open(Number(item.dataset.inboxOpen));
    });
    $("inboxList")?.addEventListener("change",event => {
      const select = event.target.closest(".inbox-status-select");
      if(select){ window.scirInbox?.setStatus(select.dataset.inboxKey, select.value); render(); }
    });
    document.addEventListener("scir-inbox-changed",render);
    document.addEventListener("scir-email-connector",() => { if(window.scirInbox?.shiftWindow?.()?.active) setTimeout(load, 1500); });
    document.querySelectorAll('nav button[data-view="caixaEntrada"], [data-open-inbox]').forEach(button =>
      button.addEventListener("click",() => {
        if(button.hasAttribute("data-open-inbox")) document.querySelector('nav button[data-view="caixaEntrada"]')?.click();
        setTimeout(load,0);
      }));
    schedule();
  });
})();
