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
  function itemMarkup(m){
    const overdueMs = (window.scirInbox?.overdueMinutes || 30) * 60000;
    {
      const key = keyOf(m);
      const entry = window.scirInbox?.status?.(key);
      const status = statusOf(entry);
      const meta = STATUS[status];
      const late = entry && !entry.acknowledgedAt && !entry.respondedAt && Date.now() - new Date(m.receivedAt).getTime() > overdueMs;
      const age = Math.round((Date.now() - new Date(m.receivedAt).getTime()) / 60000);
      const ageLabel = age < 60 ? `${age} min` : `${Math.floor(age / 60)}h${String(age % 60).padStart(2,"0")}`;
      const win = window.scirInbox?.shiftWindow?.();
      const t = new Date(m.receivedAt).getTime();
      const outside = win && Number.isFinite(t) && (t < new Date(win.startedAt).getTime() - 60000 || (!win.active && win.endedAt && t > new Date(win.endedAt).getTime()));
      if(entry?.excludedAt || (!entry && outside)){
        return `<div class="inbox-item status-excluded" data-inbox-index="${messages.indexOf(m)}">
        <button type="button" class="inbox-open" data-inbox-open="${messages.indexOf(m)}">
          <span><span class="inbox-from">${esc(m.from)}</span><br><span class="inbox-subject">${esc(m.subject)}</span></span>
          <span class="inbox-meta">${esc(formatDate(m.receivedAt))}</span>
        </button>
        <div class="inbox-status-bar">
          <span class="inbox-status-tag excluded">${icon("x")}Fora do plantão · não conta no resumo</span>
          ${entry?.excludedAt ? `<span class="inbox-status-actions"><button type="button" class="inbox-action" data-inbox-key="${esc(key)}" data-inbox-action="included">Contar neste plantão</button></span>` : ""}
        </div>
      </div>`;
      }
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
            <button type="button" class="inbox-exclude" data-inbox-key="${esc(key)}" data-inbox-action="excluded" title="Fora do meu plantão: não contar no resumo" aria-label="Marcar como fora do meu plantão (não contar no resumo)">${icon("x")}</button>
          </span>
        </div>` : ""}
      </div>`;
    }
  }
  const PREFIX_RE = /^\s*(re|res|resp|enc|enc\.|fw|fwd|tr|rv)\s*:\s*/i;
  function cleanSubject(subject){
    let s = String(subject || "").trim();
    for(let i = 0; i < 8 && PREFIX_RE.test(s); i++) s = s.replace(PREFIX_RE, "");
    return s.trim() || "Sem assunto";
  }
  function threadKey(subject){
    return cleanSubject(subject).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ");
  }
  const expandedThreads = new Set();
  const STATUS_RANK = {pending:0, read:1, acknowledged:2, responded:3};
  function senderName(from){ return String(from || "").replace(/<[^>]*>/g, "").replace(/"/g, "").trim() || String(from || "").trim(); }
  function threadMarkup(key, items){
    const latest = items[0];
    const statuses = items.map(m => window.scirInbox?.status?.(keyOf(m))).filter(entry => !entry?.excludedAt).map(statusOf);
    if(!statuses.length) statuses.push("read");
    const worst = statuses.reduce((a, b) => STATUS_RANK[b] < STATUS_RANK[a] ? b : a, "responded");
    const pendingCount = statuses.filter(st => st === "pending").length;
    const people = [...new Set(items.slice().reverse().map(m => senderName(m.from)))];
    const open = expandedThreads.has(key);
    const meta = STATUS[worst];
    return `<div class="inbox-thread status-${meta.cls}${open ? " open" : ""}">
      <button type="button" class="inbox-thread-head" data-inbox-thread="${esc(key)}" aria-expanded="${open}">
        <span><span class="inbox-from">${esc(people.join(", "))}</span> <span class="inbox-thread-count">${items.length}</span><br><span class="inbox-subject">${esc(cleanSubject(latest.subject))}</span></span>
        <span class="inbox-meta">${esc(formatDate(latest.receivedAt))}${items.some(m => m.hasAttachments) ? `<span class="inbox-clip" title="Possui anexo" aria-label="Possui anexo">${icon("attach")}</span>` : ""}<span class="inbox-thread-chevron" aria-hidden="true">${open ? "▲" : "▼"}</span></span>
        <span class="inbox-preview">${pendingCount ? `<strong class="inbox-thread-new">${pendingCount} ${pendingCount > 1 ? "novos" : "novo"}</strong> · ` : ""}${esc(senderName(latest.from))}: ${esc(latest.preview || "")}</span>
      </button>
      ${open ? `<div class="inbox-thread-messages">${items.map(itemMarkup).join("")}</div>` : ""}
    </div>`;
  }
  // E-mails que entraram na conta do plantão mas não estão mais na caixa de entrada do webmail
  // (movidos para outra pasta, apagados ou antigos demais para a lista): continuam visíveis aqui
  // para que você possa marcá-los — senão contariam como pendentes sem aparecer.
  function orphanItems(){
    if(loading || !messages.length) return [];
    const present = new Set(messages.map(keyOf));
    return (window.scirInbox?.shiftItems?.() || []).filter(item => !present.has(item.eventKey) && matchesFilter(item))
      .sort((a, b) => new Date(b.receivedAt) - new Date(a.receivedAt));
  }
  function orphanMarkup(){
    const items = orphanItems();
    if(!items.length) return "";
    return `<div class="inbox-orphans"><p class="inbox-orphans-title">${icon("info")}Também contam neste plantão (não estão mais na caixa de entrada do webmail)</p>${items.map(entry => {
      const status = statusOf(entry);
      const meta = STATUS[status];
      const key = entry.eventKey;
      return `<div class="inbox-item status-${meta.cls}">
        <div class="inbox-open inbox-orphan-head"><span><span class="inbox-from">${esc(entry.sender)}</span><br><span class="inbox-subject">${esc(entry.subject)}</span></span><span class="inbox-meta">${esc(formatDate(entry.receivedAt))}</span></div>
        <div class="inbox-status-bar">
          <span class="inbox-status-tag ${meta.cls}">${meta.icon ? icon(meta.icon) : ""}${meta.label}</span>
          <span class="inbox-status-actions">
            ${status !== "acknowledged" && status !== "responded" ? `<button type="button" class="inbox-action" data-inbox-key="${esc(key)}" data-inbox-action="acknowledged">${icon("thumbs-up")}Ciente</button>` : ""}
            ${status !== "responded" ? `<button type="button" class="inbox-action" data-inbox-key="${esc(key)}" data-inbox-action="responded">${icon("send")}Respondido</button>` : ""}
            <select class="inbox-status-select" data-inbox-key="${esc(key)}" aria-label="Alterar status">
              ${Object.entries(STATUS).map(([value, st]) => `<option value="${value}"${value === status ? " selected" : ""}>${st.label}</option>`).join("")}
            </select>
            <button type="button" class="inbox-exclude" data-inbox-key="${esc(key)}" data-inbox-action="excluded" title="Não contar no resumo" aria-label="Não contar no resumo">${icon("x")}</button>
          </span>
        </div>
      </div>`;
    }).join("")}</div>`;
  }
  // Filtro pelos números do "Resumo do plantão" (Pendentes, Lidos, Respondidos, Cientes, Sem resposta).
  let statusFilter = "";
  const FILTER_LABELS = {pending:"Pendentes", read:"Lidos", responded:"Respondidos", acknowledged:"Cientes", overdue:`Sem resposta há +${window.scirInbox?.overdueMinutes || 30} min`};
  function matchesFilter(entry){
    if(!statusFilter) return true;
    if(!entry || entry.excludedAt) return false;
    if(statusFilter === "overdue"){
      const minutes = (Date.now() - new Date(entry.receivedAt).getTime()) / 60000;
      return !entry.acknowledgedAt && !entry.respondedAt && minutes >= (window.scirInbox?.overdueMinutes || 30);
    }
    return statusOf(entry) === statusFilter;
  }
  function filterBar(){
    let bar = $("inboxFilterBar");
    const list = $("inboxList");
    if(!bar && list){ bar = document.createElement("div"); bar.id = "inboxFilterBar"; bar.className = "inbox-filter-bar"; list.before(bar); }
    if(!bar) return;
    bar.hidden = !statusFilter;
    bar.innerHTML = statusFilter ? `<span>Mostrando só: <strong>${esc(FILTER_LABELS[statusFilter] || statusFilter)}</strong></span><button type="button" data-inbox-clear-filter>Mostrar todos</button>` : "";
  }
  window.scirInboxFilter = (name, force=false) => {
    statusFilter = FILTER_LABELS[name] ? (statusFilter === name && !force ? "" : name) : "";
    render();
    $("inboxFilterBar")?.scrollIntoView({behavior:"smooth", block:"start"});
  };
  function render(){
    const list = $("inboxList");
    if(!list) return;
    shiftNote();
    const term = ($("inboxSearch")?.value || "").trim().toLocaleLowerCase("pt-BR");
    const onlyUnread = $("inboxOnlyUnread")?.checked;
    const scoped = shiftFilter(messages);
    filterBar();
    const visible = scoped.filter(m => (!onlyUnread || statusOf(window.scirInbox?.status?.(keyOf(m))) === "pending") &&
      matchesFilter(window.scirInbox?.status?.(keyOf(m))) &&
      (!term || `${m.from} ${m.subject} ${m.preview || ""}`.toLocaleLowerCase("pt-BR").includes(term)));
    $("inboxCount").textContent = scoped.length ? `${visible.length} de ${scoped.length} e-mail(s)` : "";
    if(!visible.length){
      list.innerHTML = `<div class="inbox-empty">${loading ? "Carregando a caixa de entrada…" : scoped.length ? (statusFilter ? "Nenhum e-mail com esse status na caixa de entrada." : "Nenhuma mensagem corresponde ao filtro.") : messages.length ? "Nenhum e-mail recebido neste plantão até agora." : "Nenhuma mensagem para exibir."}</div>${orphanMarkup()}`;
      return;
    }
    // Conversas: mensagens com o mesmo assunto (ignorando RE:/ENC:/FW:) ficam juntas.
    const groups = new Map();
    visible.forEach(m => {
      const key = threadKey(m.subject);
      if(!groups.has(key)) groups.set(key, []);
      groups.get(key).push(m);
    });
    const ordered = [...groups.entries()]
      .map(([key, items]) => [key, items.sort((a, b) => new Date(b.receivedAt) - new Date(a.receivedAt))])
      .sort((a, b) => new Date(b[1][0].receivedAt) - new Date(a[1][0].receivedAt));
    // Com filtro ativo, mostra cada e-mail solto (sem agrupar em conversa) para ir direto a ele.
    list.innerHTML = ordered.map(([key, items]) => items.length === 1 || statusFilter ? items.map(itemMarkup).join("") : threadMarkup(key, items)).join("") + orphanMarkup();
    if(ordered.length < visible.length) $("inboxCount").textContent += ` · ${ordered.length} conversa(s)`;
  }
  async function load(){
    if(loading) return;
    loading = true; controller?.abort(); controller = new AbortController();
    const button = $("inboxRefresh"); if(button) button.disabled = true;
    render();
    let serverError = null;
    try{
      // O servidor do Meu NIR é bloqueado pela rede da SESAU: com o conector do Chrome presente, ele vem primeiro.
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
      diagnostic("ok",`Conectado ao Zimbra pelo servidor do Meu NIR${result.transport === "https" ? " (via webmail HTTPS — a porta IMAP está bloqueada para a nuvem)" : ""}.`,` Atualizado às ${formatDate(new Date())}.`);
    }catch(error){
      if(error.name === "AbortError" || error.code === "session"){loading = false; if(button) button.disabled = false; return;}
      serverError = error;
      try{
        const result = await window.scirEmailBridge.listInbox();
        messages = result.messages || []; source = "browser";
        diagnostic("warn","Lendo pelo webmail deste computador (conector do Chrome).",` O servidor do Meu NIR não alcançou o Zimbra: ${error.message}`);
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
    box.hidden = false; box.innerHTML = "<p>Testando a conexão do servidor do Meu NIR com o Zimbra… (até 1 minuto)</p>";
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
      const thread = event.target.closest("[data-inbox-thread]");
      if(thread){ const key = thread.dataset.inboxThread; expandedThreads.has(key) ? expandedThreads.delete(key) : expandedThreads.add(key); render(); return; }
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
    document.addEventListener("click",event => {
      if(event.target.closest("[data-inbox-clear-filter]")){ statusFilter = ""; render(); return; }
      const tag = event.target.closest("[data-inbox-filter]");
      if(tag){
        // No dashboard: abre a Caixa de entrada já filtrada.
        const fromDashboard = Boolean(tag.closest("#dashboard"));
        if(fromDashboard) document.querySelector('nav button[data-view="caixaEntrada"]')?.click();
        window.scirInboxFilter(tag.dataset.inboxFilter, fromDashboard);
      }
    });
    document.addEventListener("scir-email-connector",() => { if(window.scirInbox?.shiftWindow?.()?.active) setTimeout(load, 1500); });
    document.querySelectorAll('nav button[data-view="caixaEntrada"], [data-open-inbox]').forEach(button =>
      button.addEventListener("click",() => {
        if(button.hasAttribute("data-open-inbox")) document.querySelector('nav button[data-view="caixaEntrada"]')?.click();
        setTimeout(load,0);
      }));
    schedule();
  });
})();
