// SCIR — leitura dos grupos de trabalho no WhatsApp Web (somente leitura).
// - Lista de conversas: nome do grupo, número de não lidas e prévia da última mensagem.
// - Conversa aberta: se for um grupo monitorado, captura as mensagens visíveis (quem, quando, texto).
// Sozinho, nunca abre conversas, não clica e não envia nada. Só abre um grupo ou envia uma resposta
// quando o plantonista pede no SCIR (botões "Abrir conversa" e "Enviar").
(() => {
  const norm = text => String(text || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();
  // Depois que o conector é atualizado/recarregado, esta aba antiga perde a ligação com ele:
  // aí o script para em silêncio (sem gerar erros) até a aba ser recarregada.
  let stopped = false;
  const alive = () => { try{ return !stopped && Boolean(chrome.runtime && chrome.runtime.id); }catch{ return false; } };
  const observers = [];
  function stopAll(){ stopped = true; observers.forEach(o => { try{ typeof o === "number" ? clearInterval(o) : o.disconnect(); }catch{} }); }
  let monitored = [];
  let monitoredRaw = [];
  let lastSent = "";
  let lastDebug = null;

  // "[10:15, 16/12/2026] Fulano: " → {time, date, sender}
  function parsePrePlain(text){
    const m = /^\[(\d{1,2}:\d{2})(?::\d{2})?,\s*(\d{1,2})\/(\d{1,2})\/(\d{2,4})\]\s*(.*?):\s*$/.exec(String(text || "").trim());
    if(!m) return null;
    const year = m[4].length === 2 ? `20${m[4]}` : m[4];
    return {time:m[1].padStart(5, "0"), date:`${year}-${m[3].padStart(2, "0")}-${m[2].padStart(2, "0")}`, sender:m[5].trim()};
  }
  // Telefone: compara os 8 últimos dígitos (aceita com ou sem +55, DDD, espaços e hífen).
  const phoneKey = text => { const raw = String(text || ""); const d = raw.replace(/\D/g, ""); return !/\p{L}/u.test(raw) && d.length >= 8 ? d.slice(-8) : ""; };
  const matchName = (a, b) => {
    const pa = phoneKey(a), pb = phoneKey(b);
    if(pa && pb) return pa === pb;
    const x = norm(a), y = norm(b);
    return Boolean(x) && Boolean(y) && (x === y || x.startsWith(y) || y.startsWith(x));
  };
  const isMonitored = name => Boolean(name) && monitoredRaw.some(g => matchName(name, g));

  function chatList(){
    const pane = document.querySelector("#pane-side");
    if(!pane) return [];
    const rows = pane.querySelectorAll('[role="listitem"], [role="row"]');
    const list = [];
    rows.forEach(row => {
      const title = row.querySelector("span[title]")?.getAttribute("title") || "";
      if(!isMonitored(title)) return;
      const badge = [...row.querySelectorAll("span[aria-label]")].find(s => /n[aã]o lida|unread/i.test(s.getAttribute("aria-label") || ""));
      const unread = badge ? Number((badge.textContent || "").replace(/\D/g, "")) || 1 : 0;
      const spans = [...row.querySelectorAll("span[title]")];
      const preview = spans.length > 1 ? spans[spans.length - 1].getAttribute("title") || "" : "";
      if(!list.some(item => item.name === title)) list.push({name:title, unread, preview:preview.slice(0, 300)});
    });
    return list;
  }

  function openChat(){
    const main = document.querySelector("#main");
    if(!main) return null;
    // Nome da conversa aberta: em alguns grupos o primeiro "title" do cabeçalho é a lista de participantes,
    // então testa todos os textos do cabeçalho e a conversa selecionada na lista, e fica com o que é monitorado.
    const header = main.querySelector("header");
    const candidates = [
      ...[...(header?.querySelectorAll("span[title]") || [])].map(s => s.getAttribute("title")),
      ...String(header?.innerText || "").split(/\n+/),
      document.querySelector('#pane-side [aria-selected="true"] span[title]')?.getAttribute("title")
    ].map(t => String(t || "").trim()).filter(t => t && t.length <= 120);
    const name = candidates.find(isMonitored) || "";
    lastDebug = {header:candidates.slice(0, 4).map(t => t.slice(0, 60)), matched:name, dataId:main.querySelectorAll("[data-id]").length, copyable:main.querySelectorAll(".copyable-text[data-pre-plain-text]").length};
    if(!name) return null;
    const messages = [];
    main.querySelectorAll("[data-id]").forEach(node => {
      const id = node.getAttribute("data-id") || "";
      const copy = node.querySelector(".copyable-text[data-pre-plain-text]");
      if(!id || !copy) return;
      const meta = parsePrePlain(copy.getAttribute("data-pre-plain-text"));
      if(!meta) return;
      const textNode = copy.querySelector("span.selectable-text") || copy;
      const text = (textNode.innerText || textNode.textContent || "").trim();
      const hasMedia = Boolean(node.querySelector("img[src^='blob:'], [data-icon='audio-play'], [data-icon='document'], [data-icon*='doc']"));
      if(!text && !hasMedia) return;
      messages.push({id, group:name, ...meta, text:(text || "[anexo]").slice(0, 4000), outgoing:id.startsWith("true_")});
    });
    return {name, messages};
  }

  function scan(){
    if(!alive()){ stopAll(); return; }
    if(!monitoredRaw.length) return;
    try{ scanNow(); }catch(error){ /* página do WhatsApp mudou durante a leitura: tenta de novo na próxima */ }
  }
  function scanNow(){
    lastDebug = null;
    const payload = {groups:chatList(), chat:openChat(), at:new Date().toISOString(), locked:isLocked(), ready:Boolean(document.querySelector("#pane-side"))};
    payload.debug = lastDebug ? {...lastDebug, captured:payload.chat?.messages?.length || 0} : null;
    const key = JSON.stringify([payload.groups, payload.chat?.name, payload.chat?.messages?.map(m => m.id), payload.debug]);
    if(key === lastSent) return;
    lastSent = key;
    try{ chrome.runtime.sendMessage({source:"scir-whatsapp", type:"WA_CAPTURE", payload}, () => void chrome.runtime.lastError); }catch{ stopAll(); }
  }

  function loadConfig(){
    if(!alive()){ stopAll(); return; }
    try{ chrome.storage.local.get(["waMonitoredGroups"], data => {
      monitoredRaw = (Array.isArray(data.waMonitoredGroups) ? data.waMonitoredGroups : []).filter(Boolean);
      monitored = monitoredRaw.map(norm).filter(Boolean);
      lastSent = "";
      scan();
    }); }catch{ stopAll(); }
  }
  try{ chrome.storage.onChanged.addListener(changes => { if(changes.waMonitoredGroups) loadConfig(); }); }catch{}
  let timer = null;
  // Lê no máximo 0,8 s depois da primeira mudança (grupos movimentados não ficam adiando a leitura) e a cada 5 s.
  const mo = new MutationObserver(() => { if(timer) return; timer = setTimeout(() => { timer = null; scan(); }, 800); });
  mo.observe(document.documentElement, {childList:true, subtree:true, characterData:true});
  observers.push(mo, setInterval(scan, 5000));
  loadConfig();

  // ───── Ações pedidas pelo SCIR (sempre por um clique do plantonista no SCIR) ─────
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const currentChatName = () => document.querySelector("#main header span[title]")?.getAttribute("title") || document.querySelector("#main header [dir='auto']")?.textContent || "";
  const sameName = (a, b) => matchName(a, b);
  async function untilTrue(check, timeout=8000){
    const end = Date.now() + timeout;
    while(Date.now() < end){ if(check()) return true; await wait(250); }
    return false;
  }
  // Clica na conversa da lista tentando os elementos que o WhatsApp Web usa (varia entre versões).
  async function pressRow(row, name){
    const title = row.querySelector("span[title]");
    const candidates = [row.querySelector('[role="gridcell"]'), row.querySelector("[tabindex]"), title?.closest("div[tabindex]"), title, row].filter(Boolean);
    for(const target of [...new Set(candidates)]){
      const rect = target.getBoundingClientRect();
      const opts = {bubbles:true, cancelable:true, view:window, clientX:rect.left + 5, clientY:rect.top + 5, button:0};
      target.dispatchEvent(new PointerEvent("pointerdown", {...opts, pointerType:"mouse"}));
      target.dispatchEvent(new MouseEvent("mousedown", opts));
      target.dispatchEvent(new PointerEvent("pointerup", {...opts, pointerType:"mouse"}));
      target.dispatchEvent(new MouseEvent("mouseup", opts));
      target.dispatchEvent(new MouseEvent("click", opts));
      if(await untilTrue(() => sameName(currentChatName(), name), 1500)) return true;
    }
    return sameName(currentChatName(), name);
  }
  const isLocked = () => !document.querySelector("#pane-side") && [...document.querySelectorAll("button, div[role='button']")].some(b => /desbloquear|unlock/i.test(b.innerText || b.getAttribute("aria-label") || ""));
  function typeInto(box, text){
    box.focus();
    document.execCommand("selectAll", false, null);
    document.execCommand("delete", false, null);
    const lines = String(text).split("\n");
    lines.forEach((line, i) => {
      if(i > 0) box.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", code:"Enter", shiftKey:true, bubbles:true, cancelable:true}));
      if(line) document.execCommand("insertText", false, line);
    });
  }
  async function openGroup(name){
    if(isLocked()) throw new Error("O WhatsApp Web está bloqueado com senha. Desbloqueie-o na aba do WhatsApp e tente de novo.");
    if(!document.querySelector("#pane-side")) throw new Error("O WhatsApp Web ainda não carregou a lista de conversas. Espere carregar e tente de novo.");
    if(sameName(currentChatName(), name)) return true;
    const findRow = () => [...document.querySelectorAll('#pane-side [role="listitem"], #pane-side [role="row"]')].find(row => sameName(row.querySelector("span[title]")?.getAttribute("title"), name));
    let row = findRow();
    if(!row){
      // Fora da lista visível: usa a busca do WhatsApp Web.
      const search = document.querySelector('#side div[contenteditable="true"]');
      if(!search) throw new Error("Não encontrei a busca do WhatsApp Web. Deixe a lista de conversas aberta.");
      typeInto(search, name);
      await untilTrue(() => Boolean(findRow()), 5000);
      row = findRow();
    }
    if(!row) throw new Error(`O grupo “${name}” não apareceu no WhatsApp Web. Confira o nome em Grupos monitorados.`);
    row.scrollIntoView({block:"center"});
    await wait(200);
    if(!await pressRow(row, name) && !await untilTrue(() => sameName(currentChatName(), name), 3000)) throw new Error(`O WhatsApp Web não abriu a conversa “${name}”. Abra-a direto no WhatsApp; as mensagens entram no SCIR do mesmo jeito.`);
    const search = document.querySelector('#side div[contenteditable="true"]');
    if(search && search.textContent){ search.focus(); document.execCommand("selectAll", false, null); document.execCommand("delete", false, null); }
    await wait(800);
    lastSent = "";
    scan();
    return true;
  }
  async function sendToGroup(name, text){
    const message = String(text || "").trim();
    if(!message) throw new Error("Escreva a resposta antes de enviar.");
    await openGroup(name);
    const box = document.querySelector('#main footer div[contenteditable="true"]');
    if(!box) throw new Error("Não encontrei o campo de mensagem do grupo (você pode não ter permissão para enviar nele).");
    const before = new Set([...document.querySelectorAll("#main [data-id^='true_']")].map(n => n.getAttribute("data-id")));
    typeInto(box, message);
    await wait(300);
    const sendButton = document.querySelector('#main footer button[aria-label="Enviar"], #main footer button[aria-label="Send"]') || document.querySelector('#main footer span[data-icon="send"], #main footer span[data-icon="wds-ic-send-filled"]')?.closest("button");
    if(sendButton) sendButton.click();
    else box.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", code:"Enter", bubbles:true, cancelable:true}));
    const sent = await untilTrue(() => [...document.querySelectorAll("#main [data-id^='true_']")].some(n => !before.has(n.getAttribute("data-id"))), 8000);
    if(!sent) throw new Error("O WhatsApp Web não confirmou o envio. Confira no WhatsApp antes de tentar de novo.");
    await wait(500);
    lastSent = "";
    scan();
    return {sent:true, at:new Date().toISOString()};
  }
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if(!message || message.target !== "scir-whatsapp") return;
    const task = message.type === "WA_OPEN" ? openGroup(message.group).then(() => ({opened:true}))
      : message.type === "WA_SEND" ? sendToGroup(message.group, message.text)
      : Promise.reject(new Error("Ação desconhecida."));
    task.then(result => sendResponse({ok:true, result})).catch(error => sendResponse({ok:false, error:error.message || "Falha no WhatsApp Web."}));
    return true;
  });
  if(typeof window !== "undefined") window.__scirWhatsapp = {parsePrePlain};
})();
