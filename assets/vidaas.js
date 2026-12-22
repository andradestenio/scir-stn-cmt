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
      if(result.authorized){
        stopPolling(); setNote("Assinatura autorizada. Já pode assinar os documentos.", "ok"); closeLoginDialog();
        if(pendingJob){ const job = pendingJob; pendingJob = null; job(); }
        return;
      }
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
  function openLoginDialog(message=""){
    const dialog = $("vidaasLoginDialog");
    if(!dialog) return;
    $("vidaasLoginIntro").textContent = message || "Quer deixar a assinatura dos documentos autorizada? Você aprova uma vez no app VIDaaS do celular e assina sem novos pedidos durante o período escolhido.";
    if(dialog.open) return;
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

  // ───── Assinar documentos gerados pelo SCIR ─────
  const PRINT_TEXT = /gerar pdf|imprimir|salvar pdf/i;
  let pendingJob = null;
  let capturing = false;
  const nativeOpen = window.open.bind(window);

  function safeFileName(title){
    const now = new Date();
    const stamp = now.toLocaleString("pt-BR",{timeZone:"America/Porto_Velho", day:"2-digit", month:"2-digit", year:"numeric", hour:"2-digit", minute:"2-digit"}).replace(/\//g,"-").replace(",","").replace(":","h");
    const base = String(title || "Documento SCIR").replace(/[^\p{L}\p{N} ._-]/gu," ").replace(/\s+/g," ").trim().slice(0,160) || "Documento SCIR";
    // Documento de paciente já traz "Documento - Paciente - dd-mm-aaaa HHhMM" no título: não repete a data.
    return /\d{2}-\d{2}-\d{4} \d{2}h\d{2}$/.test(base) ? `${base} - assinado.pdf` : `${base} ${stamp} - assinado.pdf`;
  }

  async function toDataUrl(src){
    const response = await fetch(src, {credentials:"same-origin"});
    const blob = await response.blob();
    return new Promise(resolve => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => resolve(src); r.readAsDataURL(blob); });
  }

  // Documento pronto para o servidor: sem scripts e botões, com imagens embutidas.
  async function standaloneHtml(html){
    const doc = new DOMParser().parseFromString(html, "text/html");
    doc.querySelectorAll("script,.screen-actions,.vidaas-sign-button").forEach(node => node.remove());
    for(const img of doc.querySelectorAll("img[src]")){
      const src = img.getAttribute("src");
      if(src && !src.startsWith("data:")){
        try{ img.setAttribute("src", await toDataUrl(new URL(src, location.href).href)); }catch{}
      }
    }
    return `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`;
  }

  // Captura o HTML que um botão "Gerar PDF" mandaria para a janela de impressão.
  async function captureFromButton(button){
    let html = "";
    const fake = {
      closed:false, opener:window,
      document:{open(){}, write(chunk){ html += chunk; }, writeln(chunk){ html += `${chunk}\n`; }, close(){}, querySelectorAll(){ return []; }, getElementById(){ return null; }, title:""},
      focus(){}, print(){}, close(){}, prompt(){}, addEventListener(){}, setTimeout
    };
    capturing = true;
    window.open = () => fake;
    try{
      button.click();
      for(let i = 0; i < 40 && !html; i++) await new Promise(r => setTimeout(r, 50));
    }finally{
      window.open = wrappedOpen;
      capturing = false;
    }
    if(!html) throw new Error("Gere o documento primeiro (por exemplo, clique em Gerar/Atualizar) e tente de novo.");
    return html;
  }

  function download(base64, filename){
    const blob = new Blob([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], {type:"application/pdf"});
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
    return url;
  }

  async function ensureAuthorized(job){
    if(status?.authorized) return true;
    await refresh();
    if(status?.authorized) return true;
    if(!status?.configured){
      alert(primary ? "Ative a assinatura VIDaaS na aba Assinatura VIDaaS (uma vez só)." : "A assinatura VIDaaS ainda não foi ativada no SCIR pelo login principal.");
      return false;
    }
    pendingJob = job;
    openLoginDialog("Para assinar, autorize o VIDaaS. O documento será assinado assim que você aprovar no celular.");
    return false;
  }

  function signerRole(){
    try{ return typeof window.scirSignerRole === "function" ? String(window.scirSignerRole() || "") : ""; }catch{ return ""; }
  }

  async function signDocument(html, title, feedback){
    const job = () => signDocument(html, title, feedback);
    if(!(await ensureAuthorized(job))){ feedback?.("Aguardando autorização…"); return; }
    feedback?.("Assinando…");
    try{
      const body = await standaloneHtml(html);
      if(body.length > 4_000_000) throw new Error("Documento grande demais para assinar.");
      const filename = safeFileName(title);
      const result = await post("signHtml", {html:body, filename, role:signerRole()});
      const url = download(result.pdf, filename);
      feedback?.("Assinado ✓", url);
      if(typeof window.toast === "function") window.toast("Documento assinado e baixado.");
    }catch(error){
      feedback?.(error.message || "Falha ao assinar.", null, true);
      if(error.code === "not_authorized" || error.code === "vidaas_expired"){ await refresh(); pendingJob = job; openLoginDialog("A autorização expirou. Autorize de novo para assinar."); }
      else alert(error.message || "Não foi possível assinar o documento.");
    }
  }

  function makeSignButton(doc, className){
    const button = doc.createElement("button");
    button.type = "button";
    button.className = `${className} vidaas-sign-button`;
    button.textContent = "Assinar com VIDaaS";
    return button;
  }

  // Botões ao lado de todos os "Gerar PDF" da tela principal (inclusive nos cartões de registro).
  function addMainButtons(){
    document.querySelectorAll("button.btn-pdf, #exportCalendarPdf").forEach(original => {
      if(original.closest("#assinatura") || original.nextElementSibling?.classList.contains("vidaas-sign-button")) return;
      const button = makeSignButton(document, "btn btn-vidaas");
      original.insertAdjacentElement("afterend", button);
      button.addEventListener("click", async () => {
        const label = button.textContent;
        const feedback = (text, url, error) => { button.textContent = text; button.disabled = text === "Assinando…"; if(url || error) setTimeout(() => { button.textContent = label; button.disabled = false; }, 2600); };
        try{
          const html = await captureFromButton(original);
          const title = (/<title>([^<]*)<\/title>/i.exec(html) || [])[1] || original.textContent;
          await signDocument(html, title, feedback);
        }catch(error){ feedback(label); alert(error.message); }
      });
    });
  }
  let observerTimer = null;
  function watchMainButtons(){
    addMainButtons();
    new MutationObserver(() => { clearTimeout(observerTimer); observerTimer = setTimeout(addMainButtons, 120); })
      .observe(document.body, {childList:true, subtree:true});
  }

  // Botões nas janelas de informe/parecer/autorização (que têm o próprio "Gerar PDF").
  function enhancePopup(win){
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      let doc;
      try{ doc = win.document; }catch{ clearInterval(timer); return; }
      if(win.closed || tries > 60){ clearInterval(timer); return; }
      if(!doc || doc.readyState !== "complete" || !doc.body) return;
      const targets = [...doc.querySelectorAll("button")].filter(b => PRINT_TEXT.test(b.textContent || "") && !b.classList.contains("vidaas-sign-button"));
      if(!targets.length){ if(tries > 20) clearInterval(timer); return; }
      clearInterval(timer);
      targets.forEach(original => {
        if(original.nextElementSibling?.classList.contains("vidaas-sign-button")) return;
        const button = makeSignButton(doc, "");
        button.style.cssText = "background:#0f2747;color:#fff;border:0;border-radius:8px;padding:10px 14px;font-weight:700;cursor:pointer;margin-left:0";
        original.insertAdjacentElement("afterend", button);
        button.addEventListener("click", () => {
          const label = button.textContent;
          const feedback = (text, url, error) => {
            button.textContent = text;
            button.disabled = text === "Assinando…";
            if(url){
              let link = doc.getElementById("vidaasSignedLink");
              if(!link){ link = doc.createElement("a"); link.id = "vidaasSignedLink"; link.className = "vidaas-sign-button"; link.target = "_blank"; link.style.cssText = "align-self:center;color:#0f2747;font-weight:700;margin-left:6px"; button.insertAdjacentElement("afterend", link); }
              link.href = url; link.textContent = "Abrir PDF assinado";
            }
            if(url || error) setTimeout(() => { button.textContent = label; button.disabled = false; }, 2600);
          };
          signDocument(`<!DOCTYPE html>\n${doc.documentElement.outerHTML}`, doc.title, feedback);
        });
      });
    }, 150);
  }

  function wrappedOpen(...args){
    const win = nativeOpen(...args);
    if(win && !capturing && (!args[0] || args[0] === "about:blank")) enhancePopup(win);
    return win;
  }
  window.open = wrappedOpen;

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
    $("vidaasLoginLater")?.addEventListener("click", () => { pendingJob = null; closeLoginDialog(); });
    $("vidaasLoginNever")?.addEventListener("click", () => { try{ localStorage.setItem(skipKey(), "never"); }catch{} closeLoginDialog(); });
    watchMainButtons();
    document.addEventListener("click", event => { if(event.target?.closest?.('nav button[data-view="assinatura"]')) refresh(); });
  }

  if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind); else bind();
  // PDF para anexar em e-mail: assinado com VIDaaS (se pedido) ou simples.
  async function pdfForEmail(html, title, {sign=false}={}){
    const body = await standaloneHtml(html);
    if(body.length > 4_000_000) throw new Error("Documento grande demais para anexar.");
    const base = String(title || "Documento SCIR").replace(/[^\p{L}\p{N} ._-]/gu," ").replace(/\s+/g," ").trim().slice(0,160) || "Documento SCIR";
    if(sign){
      if(!(await ensureAuthorized(null))){
        const error = new Error("Autorize o VIDaaS no celular (janela aberta) e clique em Enviar de novo. Ou desmarque \"Assinar com VIDaaS\".");
        error.code = "not_authorized";
        throw error;
      }
      const result = await post("signHtml", {html:body, filename:`${base} - assinado.pdf`, role:signerRole()});
      return {base64:result.pdf, filename:`${base} - assinado.pdf`, signed:true};
    }
    const result = await post("renderHtml", {html:body});
    return {base64:result.pdf, filename:`${base}.pdf`, signed:false};
  }

  window.scirVidaas = {afterLogin, refresh, signDocument, addMainButtons, pdfForEmail, get authorized(){ return Boolean(status?.authorized); }};
})();
