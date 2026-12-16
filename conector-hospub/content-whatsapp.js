// SCIR — leitura dos grupos de trabalho no WhatsApp Web (somente leitura).
// - Lista de conversas: nome do grupo, número de não lidas e prévia da última mensagem.
// - Conversa aberta: se for um grupo monitorado, captura as mensagens visíveis (quem, quando, texto).
// Nunca abre conversas sozinho, não clica e não envia nada: nada é marcado como lido pelo SCIR.
(() => {
  const norm = text => String(text || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();
  let monitored = [];
  let lastSent = "";

  // "[10:15, 16/12/2026] Fulano: " → {time, date, sender}
  function parsePrePlain(text){
    const m = /^\[(\d{1,2}:\d{2})(?::\d{2})?,\s*(\d{1,2})\/(\d{1,2})\/(\d{2,4})\]\s*(.*?):\s*$/.exec(String(text || "").trim());
    if(!m) return null;
    const year = m[4].length === 2 ? `20${m[4]}` : m[4];
    return {time:m[1].padStart(5, "0"), date:`${year}-${m[3].padStart(2, "0")}-${m[2].padStart(2, "0")}`, sender:m[5].trim()};
  }
  const isMonitored = name => { const n = norm(name); return Boolean(n) && monitored.some(g => g && (n === g || n.startsWith(g) || g.startsWith(n))); };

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
    const name = main.querySelector("header span[title]")?.getAttribute("title") || main.querySelector("header [dir='auto']")?.textContent || "";
    if(!isMonitored(name)) return null;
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
    if(!monitored.length) return;
    const payload = {groups:chatList(), chat:openChat(), at:new Date().toISOString()};
    const key = JSON.stringify([payload.groups, payload.chat?.name, payload.chat?.messages?.map(m => m.id)]);
    if(key === lastSent) return;
    lastSent = key;
    chrome.runtime.sendMessage({source:"scir-whatsapp", type:"WA_CAPTURE", payload}, () => void chrome.runtime.lastError);
  }

  function loadConfig(){
    chrome.storage.local.get(["waMonitoredGroups"], data => {
      monitored = (Array.isArray(data.waMonitoredGroups) ? data.waMonitoredGroups : []).map(norm).filter(Boolean);
      lastSent = "";
      scan();
    });
  }
  chrome.storage.onChanged.addListener(changes => { if(changes.waMonitoredGroups) loadConfig(); });
  let timer = null;
  new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(scan, 1500); }).observe(document.documentElement, {childList:true, subtree:true, characterData:true});
  setInterval(scan, 15000);
  loadConfig();
  if(typeof window !== "undefined") window.__scirWhatsapp = {parsePrePlain};
})();
