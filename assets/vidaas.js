(() => {
  // Assinatura VIDaaS: autorização por X horas no login e assinatura de PDFs gerados pelo SCIR.
  const esc = value => String(value ?? "").replace(/[&<>"']/g,c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const $ = id => document.getElementById(id);
  let status = null, primary = false, username = "", pollTimer = null, pollStarted = 0;

  async function api(path, options={}){
    const response = await fetch(path, {credentials:"same-origin", ...options, headers:{"Content-Type":"application/json", ...(options.headers || {})}});
    const body = await response.json().catch(() => ({}));
    if(!response.ok) throw Object.assign(new Error(body.error || "Falha na assinatura VIDaaS."), {code:body.code, status:response.status});
    return body;
  }
  const post = (action, body={}) => api(`/api/vidaas?action=${action}`, {method:"POST", body:JSON.stringify(body)});

  const timeLabel = iso => new Date(iso).toLocaleString("pt-BR",{timeZone:"America/Porto_Velho", day:"2-digit", month:"2-digit", hour:"2-digit", minute:"2-digit"});
  const skipKey = () => `scir-vidaas-skip::${username}`;

  function setNote(text, kind=""){
    const note = $("vidaasNote");
    if(!note) return;
    note.textContent = text || "";
    note.className = `vidaas-note ${kind}`;
    note.hidden = !text;
  }

  function render(){
    const panel = $("vidaasStatus");
    if(!panel || !status) return;
    const lines = [];
    if(!status.configured){
      lines.push(["warn", primary ? "A assinatura VIDaaS ainda não foi ativada no SCIR. Ative abaixo (uma vez só)." : "A assinatura VIDaaS ainda não foi ativada no SCIR. Peça ao login principal para ativar."]);
    }else if(status.authorized){
      lines.push(["ok", `Autorizado${status.signerName ? ` para ${status.signerName}` : ""} até ${timeLabel(status.expiresAt)}.`]);
    }else if(status.pending){
      lines.push(["warn", "Aguardando sua aprovação no app VIDaaS do celular…"]);
    }else{
      lines.push(["warn", `Sem autorização ativa${status.cpfSet ? ` (CPF ${status.cpfMasked})` : ""}. Escolha por quanto tempo autorizar.`]);
    }
    panel.innerHTML = lines.map(([kind, text]) => `<li class="${kind}">${esc(text)}</li>`).join("");
    $("vidaasSetup").hidden = !( !status.configured && primary );
    $("vidaasAuthorize").hidden = !status.configured || status.authorized;
    $("vidaasCpfRow").hidden = status.cpfSet && !$("vidaasChangeCpf")?.checked;
    $("vidaasChangeCpfRow").hidden = !status.cpfSet;
    $("vidaasRevoke").hidden = !status.authorized;
    $("vidaasSignBox").classList.toggle("disabled", !status.authorized);
    $("vidaasFile").disabled = !status.authorized;
  }

  async function refresh(){
    try{ status = await api("/api/vidaas"); }
    catch(error){ status = {configured:false}; setNote(error.message, "bad"); }
    render();
    return status;
  }

  function stopPolling(){ clearTimeout(pollTimer); pollTimer = null; }
  async function poll(){
    try{
      const result = await post("poll");
      status = result; render(); renderLoginDialog();
      if(result.authorized){ stopPolling(); setNote("Assinatura autorizada. Já pode assinar os PDFs.", "ok"); closeLoginDialog(); return; }
      if(result.denied){ stopPolling(); setNote("A autorização foi recusada no celular.", "bad"); return; }
      if(result.timedOut || Date.now() - pollStarted > 5 * 60000){ stopPolling(); setNote("O tempo para aprovar no celular acabou. Tente de novo.", "bad"); return; }
    }catch(error){
      setNote(error.message, "bad");
    }
    pollTimer = setTimeout(poll, 3000);
  }

  async function authorize(hours, cpfInput){
    const cpf = String(cpfInput?.value || "").replace(/\D/g,"");
    setNote("Enviando o pedido para o seu celular…");
    try{
      await post("authorize", {hours, ...(cpf ? {cpf} : {})});
      try{ localStorage.removeItem(skipKey()); }catch{}
      setNote("Abra o app VIDaaS no celular e aprove o pedido do SCIR (você tem 5 minutos).", "warn");
      status = {...status, pending:true, cpfSet:true}; render(); renderLoginDialog();
      stopPolling(); pollStarted = Date.now(); pollTimer = setTimeout(poll, 3000);
    }catch(error){
      setNote(error.message, "bad");
      const dialogNote = $("vidaasLoginNote");
      if(dialogNote) dialogNote.textContent = error.message;
    }
  }

  // ───── Pergunta no login ─────
  function closeLoginDialog(){ const d = $("vidaasLoginDialog"); if(d?.open) d.close(); }
  function renderLoginDialog(){
    const dialog = $("vidaasLoginDialog");
    if(!dialog || !status) return;
    $("vidaasLoginCpfRow").hidden = Boolean(status.cpfSet);
    $("vidaasLoginWaiting").hidden = !status.pending;
    $("vidaasLoginChoices").hidden = Boolean(status.pending);
  }
  function openLoginDialog(){
    const dialog = $("vidaasLoginDialog");
    if(!dialog || dialog.open) return;
    $("vidaasLoginNote").textContent = "";
    renderLoginDialog();
    try{ dialog.showModal(); }catch{}
  }

  async function afterLogin(user){
    primary = Boolean(user?.primary);
    username = String(user?.username || "").toLowerCase();
    await refresh();
    if(!status?.configured || status.authorized) return;
    let skip = null;
    try{ skip = localStorage.getItem(skipKey()); }catch{}
    if(skip === "never") return;
    openLoginDialog();
  }

  // ───── Assinar PDF ─────
  function readAsBase64(file){
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
      reader.onerror = () => reject(new Error("Não foi possível ler o arquivo."));
      reader.readAsDataURL(file);
    });
  }
  function signedName(name){
    const base = String(name || "documento.pdf").replace(/\.pdf$/i,"").replace(/[^\p{L}\p{N} ._-]/gu,"").trim() || "documento";
    return `${base} - assinado.pdf`;
  }
  async function signFiles(files){
    const list = $("vidaasResults");
    for(const file of files){
      const item = document.createElement("li");
      item.innerHTML = `<span>${esc(file.name)}</span><em>Assinando…</em>`;
      list.prepend(item);
      try{
        if(!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") throw new Error("Envie um arquivo PDF.");
        if(file.size > 3 * 1024 * 1024) throw new Error("PDF acima de 3 MB.");
        const pdf = await readAsBase64(file);
        const result = await post("sign", {pdf, filename:file.name});
        const blob = new Blob([Uint8Array.from(atob(result.pdf), c => c.charCodeAt(0))], {type:"application/pdf"});
        const url = URL.createObjectURL(blob);
        const name = signedName(file.name);
        item.innerHTML = `<span>${esc(file.name)}</span><a class="btn btn-primary" href="${url}" download="${esc(name)}">Baixar assinado</a>`;
        const link = item.querySelector("a"); link.click();
      }catch(error){
        item.innerHTML = `<span>${esc(file.name)}</span><em class="bad">${esc(error.message)}</em>`;
        if(error.code === "not_authorized" || error.code === "vidaas_expired") await refresh();
      }
    }
  }

  function bind(){
    $("vidaasSetupButton")?.addEventListener("click", async () => {
      try{ await post("setup", {email:$("vidaasEmail").value.trim()}); setNote("Assinatura ativada no SCIR.", "ok"); await refresh(); }
      catch(error){ setNote(error.message, "bad"); }
    });
    document.querySelectorAll("[data-vidaas-hours]").forEach(button => button.addEventListener("click", () => {
      const inDialog = Boolean(button.closest("#vidaasLoginDialog"));
      authorize(Number(button.dataset.vidaasHours), inDialog ? $("vidaasLoginCpf") : (!$("vidaasCpfRow").hidden ? $("vidaasCpf") : null));
    }));
    $("vidaasChangeCpf")?.addEventListener("change", render);
    $("vidaasRevoke")?.addEventListener("click", async () => {
      try{ await post("revoke"); setNote("Autorização encerrada neste SCIR.", "ok"); await refresh(); }catch(error){ setNote(error.message, "bad"); }
    });
    $("vidaasLoginLater")?.addEventListener("click", closeLoginDialog);
    $("vidaasLoginNever")?.addEventListener("click", () => { try{ localStorage.setItem(skipKey(), "never"); }catch{} closeLoginDialog(); });
    const input = $("vidaasFile");
    input?.addEventListener("change", () => { if(input.files?.length) signFiles([...input.files]); input.value = ""; });
    const box = $("vidaasSignBox");
    box?.addEventListener("dragover", event => { if(status?.authorized){ event.preventDefault(); box.classList.add("over"); } });
    box?.addEventListener("dragleave", () => box.classList.remove("over"));
    box?.addEventListener("drop", event => { event.preventDefault(); box.classList.remove("over"); if(status?.authorized && event.dataTransfer?.files?.length) signFiles([...event.dataTransfer.files]); });
    document.addEventListener("click", event => { if(event.target?.closest?.('nav button[data-view="assinatura"]')) refresh(); });
  }

  if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind); else bind();
  window.scirVidaas = {afterLogin, refresh};
})();
