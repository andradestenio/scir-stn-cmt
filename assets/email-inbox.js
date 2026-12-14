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
  function render(){
    const list = $("inboxList");
    if(!list) return;
    const term = ($("inboxSearch")?.value || "").trim().toLocaleLowerCase("pt-BR");
    const onlyUnread = $("inboxOnlyUnread")?.checked;
    const visible = messages.filter(m => (!onlyUnread || m.unread) &&
      (!term || `${m.from} ${m.subject} ${m.preview || ""}`.toLocaleLowerCase("pt-BR").includes(term)));
    $("inboxCount").textContent = messages.length ? `${visible.length} de ${messages.length} mensagens` : "";
    if(!visible.length){
      list.innerHTML = `<div class="inbox-empty">${loading ? "Carregando a caixa de entrada…" : messages.length ? "Nenhuma mensagem corresponde ao filtro." : "Nenhuma mensagem para exibir."}</div>`;
      return;
    }
    list.innerHTML = visible.map((m,index) => `<button type="button" class="inbox-item${m.unread ? " unread" : ""}" data-inbox-index="${messages.indexOf(m)}">
      <span><span class="inbox-from">${esc(m.from)}</span><br><span class="inbox-subject">${esc(m.subject)}</span></span>
      <span class="inbox-meta">${esc(formatDate(m.receivedAt))}${m.hasAttachments ? '<span class="inbox-clip" title="Possui anexo" aria-label="Possui anexo">📎</span>' : ""}</span>
      ${m.preview ? `<span class="inbox-preview">${esc(m.preview)}</span>` : ""}
    </button>`).join("");
  }
  async function load(){
    if(loading) return;
    loading = true; controller?.abort(); controller = new AbortController();
    const button = $("inboxRefresh"); if(button) button.disabled = true;
    render();
    let serverError = null;
    try{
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
    const extra = {messageId:m.messageId,subject:m.subject,from:m.from,receivedAt:m.receivedAt};
    if(source === "browser") window.scirOpenEmail({zimbraId:m.zimbraId,via:"browser",...extra});
    else if(m.uid) window.scirOpenEmail({uid:m.uid,uidValidity:m.uidValidity,...extra});
    else window.scirOpenEmail({zimbraId:m.zimbraId,via:"server",...extra});
  }
  function visible(){return !$("caixaEntrada")?.classList.contains("hidden");}
  function schedule(){
    clearInterval(timer);
    timer = setInterval(() => {if(visible() && !document.hidden) load();},AUTO_REFRESH_MS);
  }
  document.addEventListener("DOMContentLoaded",() => {
    $("inboxRefresh")?.addEventListener("click",load);
    $("inboxDiagnose")?.addEventListener("click",runDiagnosis);
    $("inboxSearch")?.addEventListener("input",render);
    $("inboxOnlyUnread")?.addEventListener("change",render);
    $("inboxList")?.addEventListener("click",event => {
      const item = event.target.closest("[data-inbox-index]");
      if(item) open(Number(item.dataset.inboxIndex));
    });
    document.querySelectorAll('nav button[data-view="caixaEntrada"], [data-open-inbox]').forEach(button =>
      button.addEventListener("click",() => {
        if(button.hasAttribute("data-open-inbox")) document.querySelector('nav button[data-view="caixaEntrada"]')?.click();
        setTimeout(load,0);
      }));
    schedule();
  });
})();
