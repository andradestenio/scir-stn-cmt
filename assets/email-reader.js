(() => {
  // Leitor de e-mail do NIR — somente leitura.
  // Caminho 1: servidor do Meu NIR (IMAP na Vercel).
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
  // Tipos que o navegador mostra com segurança numa nova aba (sem executar nada): PDF, imagens e texto.
  const VIEWABLE = {pdf:"application/pdf", png:"image/png", jpg:"image/jpeg", jpeg:"image/jpeg", gif:"image/gif", webp:"image/webp", bmp:"image/bmp", txt:"text/plain"};
  function viewableType(a){
    const type = String(a?.contentType || "").toLowerCase().split(";")[0].trim();
    if(Object.values(VIEWABLE).includes(type)) return type;
    const ext = /\.([a-z0-9]+)$/i.exec(String(a?.filename || ""))?.[1]?.toLowerCase();
    return ext && VIEWABLE[ext] ? VIEWABLE[ext] : "";
  }
  const sizeLabel = size => size < 1024 ? `${size} B` : size < 1048576 ? `${(size/1024).toFixed(1)} KB` : `${(size/1048576).toFixed(1)} MB`;

  // ───── Ponte com o conector do Chrome ─────
  let connectorEmail = false, connectorFeatures = [];
  const pending = new Map();
  window.addEventListener("message",event => {
    if(event.source !== window || event.origin !== window.location.origin) return;
    const message = event.data;
    if(!message || message.source !== CONNECTOR_SOURCE) return;
    if(message.type === "CONNECTOR_READY" && Array.isArray(message.features) && message.features.includes("email")){
      connectorEmail = true; connectorFeatures = message.features;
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
      return Promise.reject(Object.assign(new Error("Conector do Chrome versão 1.1 não detectado. Instale/atualize o conector (pasta conector-hospub) e recarregue o Meu NIR."),{code:"no_connector"}));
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
    get canSend(){return connectorEmail && connectorFeatures.includes("email-send");},
    get canAttach(){return connectorEmail && connectorFeatures.includes("email-attach");},
    get features(){return connectorFeatures.slice();},
    listInbox:() => bridge("EMAIL_LIST"),
    sendMail:payload => bridge("EMAIL_SEND",payload),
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
      zimbraId:result.zimbraId || "",
      messageId:parsed.messageId || target.messageId || "",
      replyTo:addressList(parsed.replyTo),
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
    detail = null; currentTarget = null; localFiles = []; composeMode = null; dialog.innerHTML = "";
  }
  window.scirCloseEmailReader = () => {if(dialog.open) dialog.close(); clear();};
  // O evento "close" chega depois; se o leitor já foi reaberto, não apaga a nova mensagem.
  dialog.addEventListener("close",() => {if(dialog.open) return; clear();focusBefore?.focus();});
  function shell(){
    dialog.innerHTML = `<header><div><p>NIR CEMETRON · nr.cemetron@sesau.ro.gov.br</p><h2>E-mail</h2></div><button type="button" data-reader-close aria-label="Fechar e-mail">Fechar</button></header><div class="reader-main"><div id="readerContent"></div><p class="reader-status" id="readerStatus" role="status" aria-live="polite">Carregando mensagem…</p><p class="reader-source" id="readerSource" hidden></p><p class="reader-note">A mensagem original permanece no Zimbra e não é marcada como lida. Imagens externas e conteúdo ativo são bloqueados. Os arquivos não são gravados no histórico do plantão.</p><a class="reader-link" href="https://webmail.sesau.ro.gov.br/" target="_blank" rel="noopener noreferrer">Abrir webmail</a></div>`;
  }
  function status(message){const node = dialog.querySelector("#readerStatus");if(node){node.textContent = message;node.hidden = !message;}}
  function sourceNote(text){const node = dialog.querySelector("#readerSource");if(node){node.textContent = text;node.hidden = !text;}}
  function render(){
    const d = detail;
    dialog.querySelector("#readerContent").innerHTML = `<section class="reader-meta"><h3>${esc(d.subject)}</h3><dl><dt>De</dt><dd>${esc(d.from)}</dd><dt>Para</dt><dd>${esc(d.to || "Não informado")}</dd>${d.cc ? `<dt>Cópia</dt><dd>${esc(d.cc)}</dd>`:""}<dt>Recebido</dt><dd>${esc(new Date(d.receivedAt).toLocaleString("pt-BR",{timeZone:"America/Porto_Velho"}))}</dd></dl></section><div class="reader-tabs"><button type="button" data-reader-mode="html" aria-pressed="${Boolean(d.html)}" ${d.html ? "":"disabled"}>Formatado</button><button type="button" data-reader-mode="text" aria-pressed="${!d.html}">Texto</button><button type="button" data-reader-copy>Copiar texto</button>${typeof window.scirCreateRecordFromEmail === "function" ? '<button type="button" data-reader-create-record>Criar registro</button>' : ""}</div><div class="reader-reply-actions"><button type="button" class="reader-reply-btn" data-reader-compose="reply">Responder</button><button type="button" class="reader-reply-btn" data-reader-compose="replyAll">Responder a todos</button><button type="button" class="reader-reply-btn" data-reader-compose="forward">Encaminhar</button></div><div class="reader-body"><iframe title="Texto formatado do e-mail" sandbox referrerpolicy="no-referrer" ${d.html ? "":"hidden"}></iframe><pre ${d.html ? "hidden":""}></pre></div><section class="reader-attachments"><h3>Anexos (${d.attachments.length})</h3><div class="reader-files">${d.attachments.map(a => `<article class="reader-file"><strong>${esc(a.filename)}</strong><small>${esc(sizeLabel(a.size))} · ${esc(a.contentType)}</small><div class="reader-file-actions">${viewableType(a) ? `<button type="button" class="reader-file-open" data-reader-file="${a.id}" data-reader-action="open">Abrir</button>`:""}<button type="button" data-reader-file="${a.id}" data-reader-action="download">Baixar</button></div></article>`).join("") || "<p>Esta mensagem não contém anexos.</p>"}</div></section><section class="reader-preview" hidden></section>`;
    dialog.querySelector("pre").textContent = d.text || "Mensagem sem versão em texto. Consulte a visualização formatada.";
    dialog.querySelector(".reader-body iframe").srcdoc = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; form-action 'none'; base-uri 'none'"><style>body{font:16px/1.6 system-ui;color:#183454;padding:12px;overflow-wrap:anywhere}table{border-collapse:collapse;max-width:100%;display:block;overflow-x:auto}td,th{padding:6px;border:1px solid #dce5ef}pre{white-space:pre-wrap}blockquote{margin:12px 0;padding-left:14px;border-left:3px solid #cbd8e8}</style></head><body>${d.html || ""}</body></html>`;
    status("");
    sourceNote(mode === "browser" ? "Lido pelo webmail deste computador (conector do Chrome)." : "");
  }
  function errorBox(serverError, browserError){
    const parts = [];
    if(serverError) parts.push(`<p><strong>Servidor do Meu NIR:</strong> ${esc(serverError.message)}</p>`);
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

  async function file(id,action,button,openTab=null){
    const attachment = detail?.attachments.find(item => item.id === id);
    if(!attachment){ if(openTab && !openTab.closed) openTab.close(); return; }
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
      if(action === "open"){
        const viewBlob = new Blob([blob],{type:viewableType(attachment) || "application/octet-stream"});
        const viewUrl = URL.createObjectURL(viewBlob);
        setTimeout(() => URL.revokeObjectURL(viewUrl), 10 * 60 * 1000);
        if(openTab && !openTab.closed){ try{ openTab.opener = null; }catch{} openTab.location.href = viewUrl; }
        else window.open(viewUrl, "_blank");
        status("");
        return;
      }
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
    }catch(error){if(openTab && !openTab.closed) openTab.close(); if(!signal.aborted)status(error.message || "Falha ao carregar o anexo.");}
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
        subject:detail.subject, from:detail.from, receivedAt:detail.receivedAt, text:String(detail.text || "").slice(0, 20000)});
      return;
    }
    if(button.dataset.readerCompose){ openCompose(button.dataset.readerCompose); return; }
    if(button.hasAttribute("data-compose-back")){ closeCompose(); return; }
    if(button.hasAttribute("data-compose-send")){ sendCompose(button); return; }
    if(button.hasAttribute("data-compose-webmail")){ openComposeInWebmail(); return; }
    if(button.hasAttribute("data-reader-copy")){
      try{await navigator.clipboard.writeText(`${detail.subject}\nDe: ${detail.from}\n\n${detail.text || ""}`);status("Texto copiado.");setTimeout(() => status(""),2000);}
      catch{status("Não foi possível copiar automaticamente. Selecione o texto na aba Texto.");}
    }
    if(button.dataset.readerMode){
      const html=button.dataset.readerMode === "html";
      dialog.querySelector(".reader-body iframe").hidden=!html;dialog.querySelector("pre").hidden=html;
      dialog.querySelectorAll("[data-reader-mode]").forEach(b => b.setAttribute("aria-pressed",String(b===button)));
    }
    if(button.hasAttribute("data-reader-file")){
      // A nova aba é aberta já no clique (senão o navegador bloqueia como pop-up) e recebe o arquivo quando carregar.
      const tab = button.dataset.readerAction === "open" ? window.open("", "_blank") : null;
      if(tab){ try{ tab.document.title = "Abrindo anexo…"; tab.document.body.style.cssText = "font:16px system-ui;padding:24px;color:#183454"; tab.document.body.textContent = "Abrindo anexo…"; }catch{} }
      file(Number(button.dataset.readerFile),button.dataset.readerAction,button,tab);
    }
  });

  // ───── Responder / Responder a todos / Encaminhar ─────
  // O texto é escrito aqui e enviado pelo conector do Chrome (webmail aberto neste computador).
  // Plano B: abrir o webmail já com a resposta pronta.
  const OWN_ADDRESS = "nr.cemetron@sesau.ro.gov.br";
  const WEBMAIL = "https://webmail.sesau.ro.gov.br";
  let composeMode = null;
  const emailsOf = text => [...String(text || "").matchAll(/[^\s<>(),;:"']+@[^\s<>(),;:"']+\.[^\s<>(),;:"']+/g)].map(m => m[0].toLowerCase());
  const uniq = list => [...new Set(list)];
  function withPrefix(prefix, subject){
    const clean = String(subject || "").trim();
    const re = prefix === "RE:" ? /^(re|res|resp)\s*:/i : /^(enc|fw|fwd|tr)\s*:/i;
    return re.test(clean) ? clean : `${prefix} ${clean}`.trim();
  }
  function receivedLabel(){
    const date = new Date(detail?.receivedAt);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("pt-BR",{timeZone:"America/Porto_Velho",dateStyle:"short",timeStyle:"short"});
  }
  function originalText(){ return String(detail?.text || "").replace(/\r\n/g,"\n").trim(); }
  function composeDefaults(mode){
    const sender = emailsOf(detail.replyTo).length ? emailsOf(detail.replyTo) : emailsOf(detail.from);
    const signature = typeof window.scirEmailSignature === "function" ? window.scirEmailSignature() : "Atenciosamente,\nNIR CEMETRON";
    if(mode === "forward"){
      return {
        to:[], cc:[], subject:withPrefix("ENC:", detail.subject),
        body:`\n\n${signature}\n\n---------- Mensagem encaminhada ----------\nDe: ${detail.from || ""}\nData: ${receivedLabel()}\nAssunto: ${detail.subject || ""}\nPara: ${detail.to || ""}\n\n${originalText()}`
      };
    }
    const to = sender.filter(a => a !== OWN_ADDRESS);
    const cc = mode === "replyAll" ? uniq([...emailsOf(detail.to), ...emailsOf(detail.cc)]).filter(a => a !== OWN_ADDRESS && !to.includes(a)) : [];
    const quoted = originalText().split("\n").map(line => `> ${line}`).join("\n");
    return {
      to, cc, subject:withPrefix("RE:", detail.subject),
      body:`\n\n${signature}\n\nEm ${receivedLabel()}, ${detail.from || "o remetente"} escreveu:\n${quoted}`
    };
  }
  function templatesMarkup(){
    const list = typeof window.scirStandardMessages === "function" ? window.scirStandardMessages() : [];
    if(!list.length) return "";
    return `<label class="compose-template"><span>Mensagem padrão</span><select data-compose-template><option value="">Inserir mensagem padrão…</option>${list.map((m, i) => `<option value="${i}">${esc(m.title || `Mensagem ${i + 1}`)}</option>`).join("")}</select></label>`;
  }
  function authorizationMarkup(){
    const list = typeof window.scirAuthorizationsForEmail === "function" ? window.scirAuthorizationsForEmail(detail, currentTarget) : [];
    if(!list.length) return "";
    const signDefault = Boolean(window.scirVidaas?.authorized);
    return `<div class="compose-auth">
      <label><span>Anexar autorização</span><select data-compose-auth-select><option value="">Nenhuma</option>${list.map(item => `<option value="${esc(item.id)}"${item.suggested ? " selected" : ""}>${esc(item.label)}${item.suggested ? " · sugerida" : ""}</option>`).join("")}</select></label>
      <label class="compose-check"><input type="checkbox" data-compose-auth-sign${signDefault ? " checked" : ""}> Assinar o PDF com VIDaaS</label>
      <p class="compose-attach-chip" data-compose-attach-chip hidden></p>
    </div>`;
  }
  let insertedAuthText = "", removedSignature = "";
  const emailSignature = () => typeof window.scirEmailSignature === "function" ? window.scirEmailSignature() : "Atenciosamente,\nNIR CEMETRON";
  function applyAuthorizationChoice(panel){
    const select = panel.querySelector("[data-compose-auth-select]");
    if(!select) return;
    const body = panel.querySelector("[data-compose-body]");
    if(insertedAuthText && body.value.includes(insertedAuthText)) body.value = body.value.replace(`${insertedAuthText}\n\n`, "").replace(insertedAuthText, "");
    insertedAuthText = "";
    // O texto da autorização já termina com os dados do regulador: tira a assinatura do e-mail para não repetir.
    if(removedSignature){ body.value = body.value.replace(/^\n*/, `\n\n${removedSignature}\n\n`); removedSignature = ""; }
    const chip = panel.querySelector("[data-compose-attach-chip]");
    const doc = select.value && typeof window.scirAuthorizationDocument === "function" ? window.scirAuthorizationDocument(select.value) : null;
    if(!doc){ chip.hidden = true; return; }
    insertedAuthText = doc.text.trim();
    const signature = emailSignature();
    if(body.value.includes(signature)){ body.value = body.value.replace(`${signature}\n\n`, "").replace(signature, ""); removedSignature = signature; }
    body.value = `${insertedAuthText}\n\n${body.value.replace(/^\n+/, "")}`;
    chip.hidden = false;
    chip.textContent = `📎 ${doc.title}.pdf — o texto foi colocado na mensagem e o PDF será anexado ao enviar.`;
  }
  async function authorizationAttachment(){
    const panel = dialog.querySelector(".reader-compose");
    const select = panel?.querySelector("[data-compose-auth-select]");
    if(!select?.value) return null;
    const doc = window.scirAuthorizationDocument?.(select.value);
    if(!doc) return null;
    if(!window.scirVidaas?.pdfForEmail) throw new Error("Gerador de PDF indisponível. Recarregue o Meu NIR.");
    const sign = panel.querySelector("[data-compose-auth-sign]")?.checked;
    composeStatus(sign ? "Gerando e assinando o PDF da autorização (aprove no VIDaaS se pedir)…" : "Gerando o PDF da autorização…");
    const pdf = await window.scirVidaas.pdfForEmail(doc.html, doc.title, {sign});
    return {filename:pdf.filename, contentType:"application/pdf", data:pdf.base64, signed:pdf.signed};
  }
  function openCompose(mode){
    if(!detail) return;
    composeMode = mode;
    const d = composeDefaults(mode);
    const titles = {reply:"Responder", replyAll:"Responder a todos", forward:"Encaminhar"};
    const canSend = window.scirEmailBridge?.canSend;
    const panel = document.createElement("section");
    panel.className = "reader-compose";
    panel.innerHTML = `<div class="compose-head"><h3>${titles[mode]}</h3><button type="button" data-compose-back>Voltar ao e-mail</button></div>
      <label><span>Para</span><input data-compose-to type="text" autocomplete="off" value="${esc(d.to.join(", "))}" placeholder="email@exemplo.gov.br (separe vários por vírgula)"></label>
      <label><span>Cópia</span><input data-compose-cc type="text" autocomplete="off" value="${esc(d.cc.join(", "))}" placeholder="Opcional"></label>
      <label><span>Assunto</span><input data-compose-subject type="text" value="${esc(d.subject)}"></label>
      ${templatesMarkup()}
      ${authorizationMarkup()}
      <label><span>Mensagem</span><textarea data-compose-body rows="14"></textarea></label>
      ${mode === "forward" ? `<label class="compose-check"><input type="checkbox" data-compose-attach checked> Anexar o e-mail original (com os anexos dele)</label>` : ""}
      <p class="compose-from">Será enviado de <strong>${OWN_ADDRESS}</strong> pelo webmail aberto neste computador e ficará em "Enviados" do Zimbra.</p>
      ${canSend ? "" : `<p class="compose-warning">Para enviar direto pelo Meu NIR, atualize o conector do Chrome para a versão 1.4. Enquanto isso, use "Abrir no webmail": a resposta já vai preenchida.</p>`}
      <p class="compose-status" data-compose-status role="status" aria-live="polite" hidden></p>
      <div class="compose-actions"><button type="button" class="compose-send" data-compose-send ${canSend ? "" : "disabled"}>Enviar</button><button type="button" data-compose-webmail>Abrir no webmail</button><button type="button" data-compose-back>Cancelar</button></div>`;
    const main = dialog.querySelector(".reader-main");
    dialog.querySelector(".reader-compose")?.remove();
    main.prepend(panel);
    main.querySelector("#readerContent").hidden = true;
    const body = panel.querySelector("[data-compose-body]");
    body.value = d.body;
    panel.querySelector("[data-compose-template]")?.addEventListener("change", event => {
      const list = window.scirStandardMessages?.() || [];
      const item = list[Number(event.target.value)];
      if(item){ body.value = `${String(item.text || "").trim()}\n${body.value}`; body.focus(); body.setSelectionRange(0, 0); }
      event.target.value = "";
    });
    insertedAuthText = ""; removedSignature = "";
    const authSelect = panel.querySelector("[data-compose-auth-select]");
    if(authSelect){ authSelect.addEventListener("change", () => applyAuthorizationChoice(panel)); if(authSelect.value) applyAuthorizationChoice(panel); }
    (mode === "forward" ? panel.querySelector("[data-compose-to]") : body).focus();
    if(mode !== "forward") body.setSelectionRange(0, 0);
    panel.scrollIntoView({block:"start"});
  }
  function closeCompose(){
    dialog.querySelector(".reader-compose")?.remove();
    const content = dialog.querySelector("#readerContent");
    if(content) content.hidden = false;
    composeMode = null;
  }
  function composeValues(){
    const panel = dialog.querySelector(".reader-compose");
    return {
      mode:composeMode,
      to:emailsOf(panel.querySelector("[data-compose-to]").value),
      cc:emailsOf(panel.querySelector("[data-compose-cc]").value),
      subject:panel.querySelector("[data-compose-subject]").value.trim(),
      body:panel.querySelector("[data-compose-body]").value,
      attachOriginal:panel.querySelector("[data-compose-attach]")?.checked !== false
    };
  }
  function composeStatus(text, kind=""){
    const node = dialog.querySelector("[data-compose-status]");
    if(!node) return;
    node.textContent = text; node.hidden = !text; node.className = `compose-status ${kind}`;
  }
  async function sendCompose(button){
    const v = composeValues();
    if(!v.to.length){ composeStatus("Informe ao menos um destinatário válido em \"Para\".", "error"); return; }
    if(!v.subject){ composeStatus("Informe o assunto.", "error"); return; }
    button.disabled = true;
    try{
      const attachment = await authorizationAttachment();
      if(attachment && !window.scirEmailBridge.canAttach){
        throw new Error("Para anexar a autorização, atualize o conector do Chrome para a versão 1.5.");
      }
      composeStatus(attachment ? `Enviando pelo webmail com o anexo ${attachment.filename}…` : "Enviando pelo webmail…");
      const result = await window.scirEmailBridge.sendMail({
        ...v,
        attachments:attachment ? [{filename:attachment.filename, contentType:attachment.contentType, data:attachment.data}] : [],
        zimbraId:detail.zimbraId || currentTarget?.zimbraId || "",
        messageId:detail.messageId || currentTarget?.messageId || ""
      });
      if(v.mode !== "forward" && typeof window.scirMarkEmailResponded === "function") window.scirMarkEmailResponded(currentTarget, detail);
      const who = [...(result?.to || v.to), ...(result?.cc || v.cc)].join(", ");
      composeStatus(`${v.mode === "forward" ? "Encaminhado" : "Resposta enviada"} para ${who}${attachment ? `, com o anexo ${attachment.filename}` : ""}.${v.mode !== "forward" ? " O e-mail foi marcado como Respondido." : ""}`, "ok");
      dialog.querySelector(".compose-actions").innerHTML = `<button type="button" data-compose-back>Voltar ao e-mail</button>`;
    }catch(error){
      button.disabled = false;
      composeStatus(`${error.message || "Não foi possível enviar."} Você pode usar "Abrir no webmail" para enviar por lá.`, "error");
    }
  }
  async function openComposeInWebmail(){
    const v = composeValues();
    let downloaded = "";
    try{
      const attachment = await authorizationAttachment();
      if(attachment){
        const blob = new Blob([Uint8Array.from(atob(attachment.data), c => c.charCodeAt(0))], {type:"application/pdf"});
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a"); a.href = url; a.download = attachment.filename; document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        downloaded = attachment.filename;
      }
    }catch(error){ composeStatus(error.message || "Não foi possível gerar o PDF.", "error"); return; }
    try{ await navigator.clipboard.writeText(v.body); }catch{}
    const maxBody = 1500;
    const body = v.body.length > maxBody ? `${v.body.slice(0, maxBody)}\n[…texto completo copiado: cole com Ctrl+V]` : v.body;
    const params = new URLSearchParams({view:"compose", to:v.to.join(","), cc:v.cc.join(","), subject:v.subject, body});
    window.open(`${WEBMAIL}/?${params.toString()}`, "_blank", "noopener");
    composeStatus(`O webmail foi aberto com a resposta preenchida e o texto foi copiado (se faltar algo, cole com Ctrl+V).${downloaded ? ` O PDF "${downloaded}" foi baixado: anexe-o no webmail.` : ""} Depois de enviar lá, marque o e-mail como Respondido.`, "ok");
  }
})();
