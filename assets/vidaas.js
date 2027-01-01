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

  // ───── Último PDF assinado de cada documento (fidedignidade da emissão) ─────
  // Depois de assinado, abrir/baixar entrega sempre o mesmo PDF assinado; só "Re-assinar" gera outro.
  const signedIndex = new Map();
  async function loadSignedIndex(){
    try{
      const body = await api("/api/state?signedIndex=1");
      signedIndex.clear();
      (body.items || []).forEach(item => item?.hash && signedIndex.set(item.hash, item));
    }catch{}
  }
  function hashKey(text){
    let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
    for(let i = 0; i < text.length; i++){ const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193) >>> 0; b = Math.imul(b ^ c, 0x5bd1e995) >>> 0; }
    return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
  }
  function currentShiftId(){ try{ return typeof state !== "undefined" && state?.shift?.id ? String(state.shift.id) : ""; }catch{ return ""; } }
  function documentKey(html, contextId=""){
    const title = (/<title>([^<]*)<\/title>/i.exec(html) || [])[1] || "";
    const base = title.replace(/&amp;/g, "&").replace(/\s*-\s*\d{2}-\d{2}-\d{4} \d{2}h\d{2}\s*$/, "").trim();
    const key = `${currentShiftId()}|${base}|${contextId || ""}`;
    return {key, hash:hashKey(key), title};
  }
  const signedFor = info => info ? signedIndex.get(info.hash) || null : null;
  async function saveSigned(info, pdf, filename){
    if(!info) return;
    try{
      const body = await api("/api/state?signed=1", {method:"PUT", body:JSON.stringify({hash:info.hash, key:info.key, title:info.title, filename, pdf})});
      if(body.item) signedIndex.set(info.hash, body.item);
    }catch(error){ console.warn("PDF assinado não guardado na nuvem:", error?.message || error); }
  }
  async function openSigned(item){
    const body = await api(`/api/state?signed=${encodeURIComponent(item.hash)}`);
    download(body.pdf, body.filename || item.filename || "documento-assinado.pdf");
    if(typeof window.toast === "function") window.toast(`PDF assinado em ${timeLabel(item.signedAt)} baixado.`);
  }
  // Pergunta o que fazer com um documento que já foi assinado (na janela do documento ou na tela principal).
  function chooseSignedAction(doc, item, {allowPlain=false}={}){
    return new Promise(resolve => {
      const box = doc.createElement("div");
      box.className = "vidaas-sign-button";
      box.style.cssText = "position:fixed;inset:0;z-index:99999;background:rgba(15,39,71,.35);display:grid;place-items:center;font-family:Arial,sans-serif";
      box.innerHTML = `<div style="width:min(440px,92vw);background:#fff;border-radius:16px;padding:20px 20px 16px;box-shadow:0 20px 50px rgba(15,39,71,.3);color:#0f2747">
        <h3 style="margin:0 0 6px;font-size:17px">Documento já assinado</h3>
        <p style="margin:0 0 14px;font-size:13.5px;line-height:1.45;color:#475569">Este documento foi assinado com VIDaaS em <b>${esc(timeLabel(item.signedAt))}</b>. Para manter a fidedignidade da emissão, o Meu NIR entrega o último PDF assinado. "Atualizar assinatura" substitui a assinatura anterior por uma nova, com o documento atual.</p>
        <div style="display:grid;gap:8px">
          <button type="button" data-act="open" style="padding:11px 14px;border:0;border-radius:10px;background:#0f2747;color:#fff;font-weight:700;font-size:14px;cursor:pointer">Abrir o PDF assinado</button>
          <button type="button" data-act="resign" style="padding:10px 14px;border:1px solid #cbd5e1;border-radius:10px;background:#fff;color:#0f2747;font-weight:700;font-size:13.5px;cursor:pointer">Atualizar assinatura</button>
          ${allowPlain ? `<button type="button" data-act="plain" style="padding:9px 14px;border:0;background:none;color:#64748b;font-weight:600;font-size:12.5px;cursor:pointer">Gerar cópia sem assinatura</button>` : ""}
          <button type="button" data-act="" style="padding:6px;border:0;background:none;color:#94a3b8;font-size:12.5px;cursor:pointer">Cancelar</button>
        </div></div>`;
      box.addEventListener("click", event => {
        const btn = event.target.closest("button[data-act]");
        if(!btn && event.target !== box) return;
        box.remove();
        resolve(btn ? btn.dataset.act || null : null);
      });
      doc.body.appendChild(box);
    });
  }

  async function afterLogin(user){
    primary = Boolean(user?.primary);
    username = String(user?.username || "").toLowerCase();
    loadSignedIndex();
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

  // Gera o documento chamando a função que abre a janela dele (sem abrir janela de verdade).
  function captureCall(fn){
    let html = "";
    const fake = {closed:false, opener:window, document:{open(){}, write(c){ html += c; }, writeln(c){ html += `${c}\n`; }, close(){}, querySelectorAll(){ return []; }, getElementById(){ return null; }, title:""}, focus(){}, print(){}, close(){}, prompt(){}, addEventListener(){}, setTimeout(){}};
    const realAlert = window.alert;
    capturing = true; window.open = () => fake; window.alert = () => {};
    try{ fn(); }catch{}finally{ window.open = wrappedOpen; window.alert = realAlert; capturing = false; }
    return html;
  }
  // Documentos do plantão ainda sem assinatura (jobs = [{label, run}]).
  function pendingDocuments(jobs){
    return (jobs || []).map(job => {
      const html = captureCall(job.run);
      if(!html) return null;
      const info = documentKey(html);
      if(signedFor(info)) return null;
      const title = (/<title>([^<]*)<\/title>/i.exec(html) || [])[1] || job.label;
      return {label:job.label, html, title, info};
    }).filter(Boolean);
  }
  async function isReady(){ if(!status) await refresh(); return Boolean(status?.configured); }
  // Assina em lote (uma autorização no celular vale para todos); os PDFs ficam guardados, sem baixar um por um.
  async function signBatch(items){
    if(!items?.length) return {signed:0, failed:0};
    const overlay = document.createElement("div");
    overlay.style.cssText = "position:fixed;inset:0;z-index:99998;background:rgba(15,39,71,.35);display:grid;place-items:center;font-family:Arial,sans-serif";
    const paint = (text) => { overlay.innerHTML = `<div style="width:min(420px,92vw);background:#fff;border-radius:16px;padding:20px;color:#0f2747;box-shadow:0 20px 50px rgba(15,39,71,.3)"><h3 style="margin:0 0 6px;font-size:16px">Assinando documentos do plantão</h3><p style="margin:0;font-size:13.5px;color:#475569">${esc(text)}</p></div>`; };
    const runAll = async () => {
      document.body.appendChild(overlay);
      let signed = 0, failed = 0;
      try{
        for(let i = 0; i < items.length; i++){
          const item = items[i];
          paint(`${i + 1} de ${items.length}: ${item.label}`);
          try{
            const body = await standaloneHtml(item.html);
            const filename = safeFileName(item.title);
            const result = await post("signHtml", {html:body, filename, role:signerRole()});
            await saveSigned(item.info, result.pdf, filename);
            signed++;
          }catch(error){
            if(error.code === "not_authorized" || error.code === "vidaas_expired"){
              overlay.remove(); await refresh();
              const rest = items.slice(i);
              pendingJob = () => signBatch(rest);
              openLoginDialog("A autorização expirou. Autorize de novo para terminar de assinar os documentos do plantão.");
              return {signed, failed, waiting:true};
            }
            failed++;
          }
        }
      }finally{ overlay.remove(); }
      const msg = failed ? `${signed} documento(s) assinado(s); ${failed} não foi(ram) assinado(s) — tente pelo botão do documento.` : `${signed} documento(s) do plantão assinado(s) e guardado(s). Para abrir, use “Gerar PDF” do documento.`;
      if(typeof window.toast === "function") window.toast(msg); else alert(msg);
      return {signed, failed};
    };
    if(!(await ensureAuthorized(() => runAll()))) return {signed:0, failed:0, waiting:true};
    return runAll();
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

  async function signDocument(html, title, feedback, info=null){
    const job = () => signDocument(html, title, feedback, info);
    if(!(await ensureAuthorized(job))){ feedback?.("Aguardando autorização…"); return; }
    feedback?.("Assinando…");
    try{
      const body = await standaloneHtml(html);
      if(body.length > 4_000_000) throw new Error("Documento grande demais para assinar.");
      const filename = safeFileName(title);
      const result = await post("signHtml", {html:body, filename, role:signerRole()});
      const url = download(result.pdf, filename);
      await saveSigned(info, result.pdf, filename);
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
          const info = documentKey(html);
          const existing = signedFor(info);
          if(existing){
            const act = await chooseSignedAction(document, existing);
            if(act === "open"){ feedback(label); await openSigned(existing); return; }
            if(act !== "resign"){ feedback(label); return; }
          }
          await signDocument(html, title, feedback, info);
        }catch(error){ feedback(label); alert(error.message); }
      });
    });
  }
  // "Gerar PDF" de um documento já assinado: oferece o PDF assinado antes de gerar outro.
  let bypassPrint = false;
  function captureSync(button){
    let html = "";
    const fake = {closed:false, opener:window, document:{open(){}, write(c){ html += c; }, writeln(c){ html += `${c}\n`; }, close(){}, querySelectorAll(){ return []; }, getElementById(){ return null; }, title:""}, focus(){}, print(){}, close(){}, prompt(){}, addEventListener(){}, setTimeout};
    capturing = true; window.open = () => fake;
    try{ button.click(); }finally{ window.open = wrappedOpen; capturing = false; }
    return html;
  }
  document.addEventListener("click", event => {
    const button = event.target.closest?.("button.btn-pdf");
    if(!button || capturing || bypassPrint || !signedIndex.size || button.closest("#assinatura")) return;
    let html = "";
    try{ html = captureSync(button); }catch{ return; }
    if(!html) return;
    const existing = signedFor(documentKey(html));
    if(!existing) return;
    event.preventDefault(); event.stopImmediatePropagation();
    chooseSignedAction(document, existing, {allowPlain:true}).then(act => {
      if(act === "open") openSigned(existing).catch(error => alert(error.message));
      else if(act === "resign") button.nextElementSibling?.classList.contains("vidaas-sign-button") && (signedIndex.delete(existing.hash), button.nextElementSibling.click());
      else if(act === "plain"){ bypassPrint = true; try{ button.click(); }finally{ bypassPrint = false; } }
    });
  }, true);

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
      // Imprimir/Gerar PDF na janela do documento: se já foi assinado, oferece o PDF assinado.
      let popupBypass = false;
      doc.addEventListener("click", event => {
        const print = event.target.closest?.("button");
        if(!print || popupBypass || print.classList.contains("vidaas-sign-button") || !PRINT_TEXT.test(print.textContent || "")) return;
        const existing = signedFor(documentKey(`<title>${esc(doc.title)}</title>`));
        if(!existing) return;
        event.preventDefault(); event.stopImmediatePropagation();
        chooseSignedAction(doc, existing, {allowPlain:true}).then(act => {
          if(act === "open") openSigned(existing).catch(error => alert(error.message));
          else if(act === "resign") print.nextElementSibling?.classList.contains("vidaas-sign-button") && (signedIndex.delete(existing.hash), print.nextElementSibling.click());
          else if(act === "plain"){ popupBypass = true; try{ print.click(); }finally{ popupBypass = false; } }
        });
      }, true);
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
          const html = `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`;
          const info = documentKey(html);
          const existing = signedFor(info);
          if(existing){
            chooseSignedAction(doc, existing).then(act => {
              if(act === "open") openSigned(existing).catch(error => alert(error.message));
              else if(act === "resign") signDocument(html, doc.title, feedback, info);
            });
            return;
          }
          signDocument(html, doc.title, feedback, info);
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

  window.scirVidaas = {pendingDocuments, signBatch, isReady, signedIndex, documentKey, loadSignedIndex, afterLogin, refresh, signDocument, addMainButtons, pdfForEmail, get authorized(){ return Boolean(status?.authorized); }};
})();
