(() => {
  // Leitor de e-mail do NIR — somente leitura.
  // Caminho 1: servidor do SCIR (IMAP na Vercel).
  // Caminho 2 (alternativo): conector do Chrome, usando a sessão do webmail aberta neste computador.
  const APP_SOURCE = "scir-hospub-app-v1";
  const CONNECTOR_SOURCE = "scir-hospub-connector-v1";
  const BRIDGE_TIMEOUT_MS = 45000;
  const ALLOWED_TAGS = ["p","br","div","span","strong","b","em","i","u","s","blockquote","pre","code","ul","ol","li","table","thead","tbody","tfoot","tr","th","td","h1","h2","h3","h4","hr"];

  const dialog = document.createElement("dialog");
  dialog.className = "email-reader";
  dialog.setAttribute("aria-label","Leitor de e-mail do NIR");
  document.body.append(dialog);
  let controller, currentTarget, detail, focusBefore, mode = "server", localFiles = [];
  const urls = new Set(), cache = new Map();
  const esc = value => String(value ?? "").replace(/[&<>"']/g,c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const sizeLabel = size => size < 1024 ? `${size} B` : size < 1048576 ? `${(size/1024).toFixed(1)} KB` : `${(size/1048576).toFixed(1)} MB`;

  // ───── Ponte com o conector do Chrome ─────
  let connectorEmail = false;
  const pending = new Map();
  window.addEventListener("message",event => {
    if(event.source !== window || event.origin !== window.location.origin) return;
    const message = event.data;
    if(!message || message.source !== CONNECTOR_SOURCE) return;
    if(message.type === "CONNECTOR_READY" && Array.isArray(message.features) && message.features.includes("email")){
      connectorEmail = true;
      document.dispatchEvent(new CustomEvent("scir-email-connector",{detail:{available:true,version:message.version,features:message.features}}));
    }
    if(message.type === "EMAIL_RESPONSE" && pending.has(message.requestId)){
      const {resolve,reject,timer} = pending.get(message.requestId);
      clearTimeout(timer); pending.delete(message.requestId);
      if(message.ok) resolve(message.result);
      else reject(Object.assign(new Error(message.error || "Falha ao consultar o webmail."),{code:message.code}));
    }
  });
  function bridge(type,payload={}){
    if(!connectorEmail){
      return Promise.reject(Object.assign(new Error("Conector do Chrome versão 1.1 não detectado. Instale/atualize o conector (pasta conector-hospub) e recarregue o SCIR."),{code:"no_connector"}));
    }
    const requestId = `email-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    return new Promise((resolve,reject) => {
      const timer = setTimeout(() => {pending.delete(requestId);reject(new Error("O webmail demorou demais para responder. Tente novamente."));},BRIDGE_TIMEOUT_MS);
      pending.set(requestId,{resolve,reject,timer});
      window.postMessage({source:APP_SOURCE,type,requestId,payload},window.location.origin);
    });
  }
  window.scirEmailBridge = {
    get available(){return connectorEmail;},
    listInbox:() => bridge("EMAIL_LIST"),
    send:(type,payload) => bridge(type,payload)
  };

  // ───── Servidor ─────
  async function request(query, signal, binary=false){
    const response = await fetch(`/api/email-message?${query}`,{credentials:"same-origin",cache:"no-store",signal});
    if(response.status === 401){window.scirCloseEmailReader();if(typeof lockExpiredSession === "function")lockExpiredSession();throw Object.assign(new Error("Sua sessão expirou. Entre novamente."),{code:"session"});}
    if(!response.ok){
      const body = await response.json().catch(() => null);
      if(body?.error) throw Object.assign(new Error(body.error),{code:body.code || "server",status:response.status});
      // Resposta sem JSON = a própria Vercel encerrou a função (tempo esgotado ou falha).
      const reason = response.status === 504 || response.status === 502
        ? "o servidor na nuvem ficou sem resposta do Zimbra e foi encerrado (provável bloqueio de rede da SESAU)"
        : "o servidor na nuvem falhou antes de responder";
      throw Object.assign(new Error(`Erro ${response.status}: ${reason}.`),{code:"platform",status:response.status});
    }
    return binary ? response.arrayBuffer() : response.json();
  }
  window.scirEmailServer = {
    listInbox:signal => request(new URLSearchParams({list:"inbox"}),signal)
  };
  function serverQuery(target){
    if(target.eventKey){
      const shiftId = target.shiftId || window.scirCurrentEmailShiftId?.() || "";
      return shiftId ? {eventKey:target.eventKey, shiftId} : {eventKey:target.eventKey};
    }
    if(target.uid) return {uid:String(target.uid),uidValidity:String(target.uidValidity)};
    return {zimbraId:String(target.zimbraId)};
  }

  // ───── Leitura local (conector) ─────
  function sanitize(html){
    const {DOMPurify} = window.ScirMail || {};
    if(!DOMPurify) return "";
    return DOMPurify.sanitize(html || "",{ALLOWED_TAGS,ALLOWED_ATTR:["colspan","rowspan"],KEEP_CONTENT:true});
  }
  function addressList(list){
    return (list || []).map(item => item.group ? addressList(item.group) : item.name && item.address ? `${item.name} <${item.address}>` : item.address || item.name || "").filter(Boolean).join(", ");
  }
  async function sha256(buffer){
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",buffer))).map(b => b.toString(16).padStart(2,"0")).join("");
  }
  async function readViaBrowser(target){
    if(!window.ScirMail?.PostalMime) throw new Error("Componente de leitura não carregado. Recarregue a página.");
    const webId = /^zimbra-web:(\d+):/.exec(target.eventKey || "")?.[1];
    const payload = target.zimbraId || webId ? {zimbraId:target.zimbraId || webId} : {messageId:target.messageId || target.eventKey};
    const result = await bridge("EMAIL_RAW",payload);
    const binary = Uint8Array.from(atob(result.raw),c => c.charCodeAt(0));
    const parsed = await new window.ScirMail.PostalMime().parse(binary);
    localFiles = [];
    const attachments = [];
    for(const [index,item] of (parsed.attachments || []).entries()){
      const content = item.content instanceof ArrayBuffer ? item.content : new TextEncoder().encode(String(item.content || "")).buffer;
      const contentType = item.mimeType || "application/octet-stream";
      localFiles[index] = new Blob([content],{type:contentType});
      attachments.push({id:index,filename:String(item.filename || `anexo-${index + 1}`).replace(/[\x00-\x1f\x7f/\\]/g,"_").slice(0,180),
        contentType,size:content.byteLength,sha256:await sha256(content)});
    }
    return {
      subject:parsed.subject || target.subject || "Sem assunto",
      from:addressList(parsed.from ? [parsed.from] : []) || target.from || "",
      to:addressList(parsed.to),cc:addressList(parsed.cc),
      receivedAt:target.receivedAt || parsed.date || new Date().toISOString(),
      text:parsed.text || "",html:sanitize(parsed.html),attachments
    };
  }

  // ───── Interface ─────
  function clear(){
    controller?.abort();
    urls.forEach(url => URL.revokeObjectURL(url)); urls.clear(); cache.clear();
    detail = null; currentTarget = null; localFiles = []; dialog.innerHTML = "";
  }
  window.scirCloseEmailReader = () => {if(dialog.open) dialog.close(); clear();};
  // O evento "close" chega depois; se o leitor já foi reaberto, não apaga a nova mensagem.
  dialog.addEventListener("close",() => {if(dialog.open) return; clear();focusBefore?.focus();});
  function shell(){
    dialog.innerHTML = `<header><div><p>NIR CEMETRON · Somente leitura</p><h2>Texto e anexos</h2></div><button type="button" data-reader-close aria-label="Fechar e-mail">Fechar</button></header><div class="reader-main"><div id="readerContent"></div><p class="reader-status" id="readerStatus" role="status" aria-live="polite">Carregando mensagem…</p><p class="reader-source" id="readerSource" hidden></p><p class="reader-note">A mensagem original permanece no Zimbra e não é marcada como lida. Imagens externas e conteúdo ativo são bloqueados. Os arquivos não são gravados no histórico do plantão.</p><a class="reader-link" href="https://webmail.sesau.ro.gov.br/" target="_blank" rel="noopener noreferrer">Abrir webmail</a></div>`;
  }
  function status(message){const node = dialog.querySelector("#readerStatus");if(node){node.textContent = message;node.hidden = !message;}}
  function sourceNote(text){const node = dialog.querySelector("#readerSource");if(node){node.textContent = text;node.hidden = !text;}}
  function render(){
    const d = detail;
    dialog.querySelector("#readerContent").innerHTML = `<section class="reader-meta"><h3>${esc(d.subject)}</h3><dl><dt>De</dt><dd>${esc(d.from)}</dd><dt>Para</dt><dd>${esc(d.to || "Não informado")}</dd>${d.cc ? `<dt>Cópia</dt><dd>${esc(d.cc)}</dd>`:""}<dt>Recebido</dt><dd>${esc(new Date(d.receivedAt).toLocaleString("pt-BR",{timeZone:"America/Porto_Velho"}))}</dd></dl></section><div class="reader-tabs"><button type="button" data-reader-mode="html" aria-pressed="${Boolean(d.html)}" ${d.html ? "":"disabled"}>Formatado</button><button type="button" data-reader-mode="text" aria-pressed="${!d.html}">Texto</button><button type="button" data-reader-copy>Copiar texto</button>${typeof window.scirCreateRecordFromEmail === "function" ? '<button type="button" data-reader-create-record>Criar registro</button>' : ""}</div><div class="reader-body"><iframe title="Texto formatado do e-mail" sandbox referrerpolicy="no-referrer" ${d.html ? "":"hidden"}></iframe><pre ${d.html ? "hidden":""}></pre></div><section class="reader-attachments"><h3>Anexos (${d.attachments.length})</h3><div class="reader-files">${d.attachments.map(a => `<article class="reader-file"><strong>${esc(a.filename)}</strong><small>${esc(sizeLabel(a.size))} · ${esc(a.contentType)}</small><div class="reader-file-actions">${/^(application\/pdf|image\/(png|jpeg|gif|webp))$/.test(a.contentType) ? `<button type="button" data-reader-file="${a.id}" data-reader-action="preview">Visualizar</button>`:""}<button type="button" data-reader-file="${a.id}" data-reader-action="download">Baixar</button></div></article>`).join("") || "<p>Esta mensagem não contém anexos.</p>"}</div></section><section class="reader-preview" hidden></section>`;
    dialog.querySelector("pre").textContent = d.text || "Mensagem sem versão em texto. Consulte a visualização formatada.";
    dialog.querySelector(".reader-body iframe").srcdoc = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; form-action 'none'; base-uri 'none'"><style>body{font:16px/1.6 system-ui;color:#183454;padding:12px;overflow-wrap:anywhere}table{border-collapse:collapse;max-width:100%;display:block;overflow-x:auto}td,th{padding:6px;border:1px solid #dce5ef}pre{white-space:pre-wrap}blockquote{margin:12px 0;padding-left:14px;border-left:3px solid #cbd8e8}</style></head><body>${d.html || ""}</body></html>`;
    status("");
    sourceNote(mode === "browser" ? "Lido pelo webmail deste computador (conector do Chrome)." : "");
  }
  function errorBox(serverError, browserError){
    const parts = [];
    if(serverError) parts.push(`<p><strong>Servidor do SCIR:</strong> ${esc(serverError.message)}</p>`);
    if(browserError) parts.push(`<p><strong>Leitura pelo navegador:</strong> ${esc(browserError.message)}</p>`);
    return `<div class="reader-error">${parts.join("")}<div class="reader-error-actions"><button type="button" data-reader-retry>Tentar novamente</button><a class="reader-link" href="https://webmail.sesau.ro.gov.br/" target="_blank" rel="noopener noreferrer">Entrar no webmail</a></div></div>`;
  }
  // target: {eventKey} | {uid, uidValidity, messageId} | {zimbraId, via:"server"|"browser"}
  async function open(target){
    if(typeof isAuthenticated !== "undefined" && !isAuthenticated) return;
    focusBefore = document.activeElement;
    clear(); currentTarget = target; controller = new AbortController();
    const signal = controller.signal;
    shell(); if(!dialog.open) dialog.showModal();
    let serverError = null;
    if(target.via !== "browser"){
      try{
        const result = await request(new URLSearchParams(serverQuery(target)),signal);
        if(signal.aborted) return;
        mode = "server"; detail = result; render(); return;
      }catch(error){
        if(signal.aborted || error.code === "session") return;
        serverError = error;
        status("O servidor não conseguiu abrir o e-mail. Tentando pelo webmail deste computador…");
      }
    }
    try{
      const result = await readViaBrowser(target);
      if(signal.aborted) return;
      mode = "browser"; detail = result; render();
    }catch(browserError){
      if(signal.aborted) return;
      status("");
      dialog.querySelector("#readerContent").innerHTML = errorBox(serverError,browserError);
    }
  }
  window.scirOpenEmail = open;

  async function file(id,action,button){
    const attachment = detail?.attachments.find(item => item.id === id);
    if(!attachment) return;
    const signal = controller.signal;
    button.disabled = true;
    try{
      let blob = cache.get(id) || (mode === "browser" ? localFiles[id] : null);
      if(!blob){
        const chunks = [];let offset=0;
        const base = serverQuery(currentTarget);
        do{
          status(`Carregando ${attachment.filename}: ${Math.min(100,Math.round(offset/Math.max(1,attachment.size)*100))}%`);
          const chunk = await request(new URLSearchParams({...base,attachment:String(id),offset:String(offset),sha256:attachment.sha256}),signal,true);
          if(signal.aborted)return;
          if(!chunk.byteLength && offset < attachment.size) throw new Error("Download incompleto. Tente novamente.");
          chunks.push(chunk);offset+=chunk.byteLength;
        }while(offset < attachment.size);
        blob = new Blob(chunks,{type:attachment.contentType});
        if(blob.size !== attachment.size)throw new Error("Tamanho do anexo divergente. Reabra o e-mail.");
        if(await sha256(await blob.arrayBuffer()) !== attachment.sha256)throw new Error("A verificação do anexo falhou. Reabra o e-mail.");
        if(signal.aborted)return;
      }
      cache.set(id,blob);
      const url = URL.createObjectURL(blob);urls.add(url);
      if(action === "preview"){
        const preview = dialog.querySelector(".reader-preview");preview.replaceChildren();preview.hidden=false;
        const title=document.createElement("h3");title.textContent=attachment.filename;preview.append(title);
        if(attachment.contentType === "application/pdf"){
          const frame=document.createElement("iframe");frame.title=attachment.filename;frame.setAttribute("sandbox", "");frame.src=url;preview.append(frame);
          const note=document.createElement("p");note.className="reader-note";note.textContent="Se o navegador não exibir o PDF, utilize Baixar para abri-lo no leitor do dispositivo.";preview.append(note);
        }else{const img=document.createElement("img");img.alt=attachment.filename;img.src=url;preview.append(img);}
        preview.scrollIntoView({behavior:"smooth",block:"start"});
      }else{
        const link=document.createElement("a");link.href=url;link.download=attachment.filename;dialog.append(link);link.click();link.remove();
      }
      status("");
    }catch(error){if(!signal.aborted)status(error.message || "Falha ao carregar o anexo.");}
    finally{button.disabled=false;}
  }
  document.addEventListener("click",event => {
    const trigger=event.target.closest("[data-email-open]");
    if(trigger)open({eventKey:decodeURIComponent(trigger.dataset.emailOpen)});
    const linked=event.target.closest("[data-email-target]");
    if(linked){try{open(JSON.parse(decodeURIComponent(linked.dataset.emailTarget)));}catch{}}
  });
  dialog.addEventListener("click",async event => {
    const button=event.target.closest("button");if(!button)return;
    if(button.hasAttribute("data-reader-close"))window.scirCloseEmailReader();
    if(button.hasAttribute("data-reader-retry"))open(currentTarget);
    if(button.hasAttribute("data-reader-create-record") && detail){
      const target = {...currentTarget};
      window.scirCreateRecordFromEmail({eventKey:target.eventKey || "", target,
        subject:detail.subject, from:detail.from, receivedAt:detail.receivedAt});
      return;
    }
    if(button.hasAttribute("data-reader-copy")){
      try{await navigator.clipboard.writeText(`${detail.subject}\nDe: ${detail.from}\n\n${detail.text || ""}`);status("Texto copiado.");setTimeout(() => status(""),2000);}
      catch{status("Não foi possível copiar automaticamente. Selecione o texto na aba Texto.");}
    }
    if(button.dataset.readerMode){
      const html=button.dataset.readerMode === "html";
      dialog.querySelector(".reader-body iframe").hidden=!html;dialog.querySelector("pre").hidden=html;
      dialog.querySelectorAll("[data-reader-mode]").forEach(b => b.setAttribute("aria-pressed",String(b===button)));
    }
    if(button.hasAttribute("data-reader-file"))file(Number(button.dataset.readerFile),button.dataset.readerAction,button);
  });
})();
