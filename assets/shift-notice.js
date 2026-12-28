// Aviso do início do plantão: pergunta se inclui o censo e gera a imagem (canvas) e o texto para o grupo.
// Usa funções globais do index.html: state, $, buildShiftGroupMessage, readShiftHandoffFields, formatPhoneBr,
// doctorDisplayName, BED_CENSUS_LABELS, bedCensusSectionTotal, DOCUMENT_LOGO_SRC, copyTextWithFallback, toast.
(function(){
  const W = 540, PAD = 32, NAVY = "#0f2747", GREEN = "#16a34a", MUTED = "#64748b";
  const FONT = '"IBM Plex Sans", Inter, system-ui, -apple-system, "Segoe UI", sans-serif';
  const font = (weight, size) => `${weight} ${size}px ${FONT}`;
  let logoImg = null;

  function loadLogo(){
    if(logoImg) return Promise.resolve(logoImg);
    return new Promise(resolve => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => { logoImg = img; resolve(img); };
      img.onerror = () => resolve(null);
      img.src = typeof DOCUMENT_LOGO_SRC === "string" ? DOCUMENT_LOGO_SRC : "assets/logo-cemetron.png";
    });
  }

  function shiftParts(type){
    const text = String(type || "").trim();
    const m = /^(.+?)\s*[—–-]\s*(\d{1,2}h\d{2})\s*às\s*(\d{1,2}h\d{2})/i.exec(text);
    return m ? {name:m[1].trim(), start:m[2], end:m[3]} : {name:text, start:"", end:""};
  }
  function longDate(iso){
    if(!iso) return "";
    const d = new Date(`${iso}T12:00:00`);
    if(Number.isNaN(d.getTime())) return iso;
    const s = d.toLocaleDateString("pt-BR", {weekday:"long", day:"numeric", month:"long", year:"numeric"});
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  function initials(name){
    const parts = String(name || "").replace(/^dra?\.?\s+/i, "").split(/\s+/).filter(Boolean);
    return ((parts[0]?.[0] || "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
  }

  function noticeData(){
    const date = $("shiftDate")?.value || state.shift?.date || "";
    const type = $("shiftType")?.value || state.shift?.type || "";
    const professional = ($("professional")?.value || state.shift?.professional || "").trim();
    const {coverage, swapWith} = readShiftHandoffFields();
    const doctor = professional ? doctorDisplayName(professional) : "—";
    return {
      date:longDate(date), shift:shiftParts(type), doctor, initials:initials(doctor),
      contact:formatPhoneBr($("shiftContact")?.value || ""),
      swap:coverage === "troca" ? String(swapWith || "").trim() : ""
    };
  }

  // Censo: setores com vaga (nome, quantidade e números dos leitos) por área.
  const SECTION_NAMES = {infectologia:"Infectologia", clinica:"Clínica Médica", prontoAtendimento:"Pronto Atend."};
  const sectionTitle = (sec, count) => sec.key === "prontoAtendimento" && count > 2 ? "Pronto Atend." : sec.key === "prontoAtendimento" ? "Pronto Atendimento" : sec.name;
  const SECTION_COLORS = {infectologia:["#0f766e","#e6f7f3","#14b8a6"], clinica:["#1d4ed8","#eaf1fd","#3b82f6"], prontoAtendimento:["#c2410c","#fff1e6","#f97316"]};
  const shortLabel = label => /^UTI\b/.test(label) ? String(label).replace(/ - /g, " ") : String(label).replace(/ - Coletivo$/, "").replace(/ - /g, " · ");
  function bedList(text){
    return String(text || "").replace(/\bleitos?\b:?/gi, "").split(/\s*(?:,|;|\s+e\s+|\n)\s*/).map(s => s.trim()).filter(Boolean);
  }
  function censusData(){
    const census = state.bedCensus || {};
    const sections = ["infectologia","clinica","prontoAtendimento"].map(key => {
      const rows = [];
      (BED_CENSUS_LABELS[key] || []).forEach(([field, label]) => {
        const raw = census[key]?.[field];
        const value = raw === "" || raw === null || raw === undefined ? null : Number(raw);
        if(value === null || Number.isNaN(value) || value <= 0) return;
        rows.push({label:shortLabel(label), value, beds:bedList(census.availableBeds?.[key]?.[field])});
      });
      return {key, name:SECTION_NAMES[key], total:bedCensusSectionTotal(census, key), rows};
    }).filter(sec => !(sec.key === "prontoAtendimento" && sec.total === null)); // PA não preenchido: sai do aviso e as colunas se redistribuem
    const inf = sections.find(x => x.key === "infectologia")?.total ?? null, cli = sections.find(x => x.key === "clinica")?.total ?? null;
    const has = sections.some(s => s.total !== null);
    const time = census.censusTime ? String(census.censusTime).replace(":", "h") : "";
    const day = census.censusDate ? formatDate(census.censusDate) : "";
    const when = day && time ? `Atualizado em ${day} às ${time}` : time ? `Atualizado às ${time}` : census.updatedAt ? `Atualizado em ${formatDateTime(census.updatedAt)}` : "";
    return {has, sections, grand:inf === null && cli === null ? null : (inf || 0) + (cli || 0), footer:[when, census.performedBy ? `por ${census.performedBy}` : ""].filter(Boolean).join(" ")};
  }

  // ───── desenho ─────
  function rr(ctx, x, y, w, h, r){
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function wrap(ctx, text, maxW){
    const words = String(text).split(/\s+/); const lines = []; let line = "";
    words.forEach(w => { const t = line ? `${line} ${w}` : w; if(ctx.measureText(t).width > maxW && line){ lines.push(line); line = w; } else line = t; });
    if(line) lines.push(line); return lines;
  }
  function card(ctx, x, y, w, h, r, fill="rgba(255,255,255,.8)", stroke="#ffffff", shadow=true){
    ctx.save();
    if(shadow){ ctx.shadowColor = "rgba(15,39,71,.10)"; ctx.shadowBlur = 24; ctx.shadowOffsetY = 10; }
    rr(ctx, x, y, w, h, r); ctx.fillStyle = fill; ctx.fill(); ctx.restore();
    if(stroke){ rr(ctx, x + .5, y + .5, w - 1, h - 1, r); ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
  }

  const PHONE = "M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z";
  function icon(ctx, path, x, y, size, color, extra){
    ctx.save(); ctx.translate(x, y); ctx.scale(size / 24, size / 24);
    ctx.strokeStyle = color; ctx.lineWidth = 2.3; ctx.lineJoin = "round"; ctx.lineCap = "round";
    ctx.stroke(new Path2D(path)); if(extra) extra(ctx); ctx.restore();
  }

  // Layout "cabeçalho suave e censo em blocos leves", com a faixa verde no topo.
  // Desenha (draw=true) ou só mede a altura (draw=false).
  const HEAD_BG = "#f2f6f9";
  function paint(ctx, data, census, draw){
    const inner = W - PAD * 2;
    const T = (text, x, yy, f, color, align="left") => { if(!draw) return; ctx.font = f; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = "alphabetic"; ctx.fillText(text, x, yy); };

    // Cabeçalho: logo, título, data, horário e turno.
    let y = 6 + 26;
    const logoW = 150, logoH = logoImg ? logoW * logoImg.height / logoImg.width : 42;
    const headTop = 6;
    let headH = 26 + logoH + 22 + 16 + 54 + 22;
    if(!data.shift.start) headH -= 40;
    if(draw){
      ctx.fillStyle = HEAD_BG; ctx.fillRect(0, headTop, W, headH);
      ctx.fillStyle = "#e5ebf2"; ctx.fillRect(0, headTop + headH - 1, W, 1);
      if(logoImg){ ctx.save(); ctx.globalCompositeOperation = "multiply"; ctx.drawImage(logoImg, PAD - 4, y, logoW, logoH); ctx.restore(); }
      ctx.font = font(700, 13.5); const g = "NIR CEMETRON", gw = ctx.measureText(g).width;
      T(g, W - PAD, y + logoH / 2 + 5, font(700, 13.5), GREEN, "right");
      T("PLANTÃO ", W - PAD - gw, y + logoH / 2 + 5, font(700, 13.5), NAVY, "right");
    }
    y += logoH + 22 + 12;
    T(data.date, PAD, y, font(400, 14.5), MUTED);
    if(data.shift.start){
      y += 52;
      const time = `${data.shift.start} – ${data.shift.end}`;
      T(time, PAD, y, font(700, 48), NAVY);
      if(draw && data.shift.name){ ctx.font = font(700, 48); const tw = ctx.measureText(time).width; T(data.shift.name, PAD + tw + 16, y - 6, font(700, 14), NAVY); }
    }else if(data.shift.name){ y += 24; T(data.shift.name, PAD, y, font(700, 16), NAVY); }
    y = headTop + headH + 24;

    // Médico plantonista e contato.
    if(draw){
      ctx.beginPath(); ctx.arc(PAD + 21, y + 21, 21, 0, Math.PI * 2); ctx.fillStyle = NAVY; ctx.fill();
      T(data.initials, PAD + 21, y + 26, font(700, 14), "#ffffff", "center");
      ctx.font = font(700, 17); T(wrap(ctx, data.doctor, inner - 60)[0], PAD + 54, data.contact ? y + 17 : y + 27, font(700, 17), NAVY);
      if(data.contact){ icon(ctx, PHONE, PAD + 54, y + 25, 14, GREEN); T(data.contact, PAD + 74, y + 37, font(600, 14), GREEN); }
    }
    y += 42;
    if(data.swap){ y += 14; if(draw){ T("Troca de plantão com ", PAD, y + 4, font(400, 12.5), MUTED); ctx.font = font(400, 12.5); const lw = ctx.measureText("Troca de plantão com ").width; ctx.font = font(700, 13); T(data.swap, PAD + lw, y + 4, font(700, 13), NAVY); } y += 4; }

    // Censo em blocos leves.
    if(census){
      y += 26;
      T("Censo de leitos", PAD, y, font(500, 12.5), "#94a3b8");
      T(`${census.grand === null ? "—" : census.grand} disponíveis`, W - PAD, y, font(700, 13.5), NAVY, "right");
      y += 12;
      const n = census.sections.length, gap = 10, colW = (inner - gap * (n - 1)) / n;
      const cols = census.sections.map(sec => {
        let h = 18 + 22; const items = [];
        sec.rows.forEach(row => {
          ctx.font = font(400, 13); const title = wrap(ctx, `${row.label} · ${row.value}`, colW - 28);
          ctx.font = font(400, 12); const beds = row.beds.length ? wrap(ctx, row.beds.join(" · "), colW - 28) : [];
          const ih = title.length * 17 + beds.length * 16 + 8; items.push({title, beds, h:ih}); h += ih;
        });
        if(!sec.rows.length) h += 20;
        return {sec, items, h:h + 10};
      });
      const boxH = Math.max(...cols.map(c => c.h));
      if(draw) cols.forEach((col, i) => {
        const x = PAD + i * (colW + gap); const fg = SECTION_COLORS[col.sec.key][0];
        rr(ctx, x + .5, y + .5, colW - 1, boxH - 1, 14); ctx.fillStyle = "#ffffff"; ctx.fill(); ctx.strokeStyle = "#e8edf3"; ctx.lineWidth = 1; ctx.stroke();
        T(sectionTitle(col.sec, n), x + 14, y + 24, font(700, 12.5), fg);
        T(col.sec.total === null ? "—" : String(col.sec.total), x + colW - 14, y + 26, font(700, 16), fg, "right");
        let cy = y + 48;
        if(!col.items.length) T(col.sec.total === null ? "Não informado" : "Sem vaga", x + 14, cy + 4, font(400, 12.5), MUTED);
        col.items.forEach(item => {
          item.title.forEach(line => { T(line, x + 14, cy, font(400, 13), NAVY); cy += 17; });
          item.beds.forEach(line => { T(line, x + 14, cy - 1, font(400, 12), MUTED); cy += 16; });
          cy += 8;
        });
      });
      y += boxH;
    }

    // Rodapé: atualização do censo (com relógio) e "Bom plantão a todos!".
    y += 26;
    if(census && census.footer){
      if(draw) icon(ctx, "M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20M12 6v6l4 2", PAD, y - 11, 13, "#94a3b8");
      T(census.footer, PAD + 19, y, font(400, 11.5), "#94a3b8");
      T("Bom plantão a todos!", W - PAD, y, font(400, 11.5), "#94a3b8", "right");
    }else T("Bom plantão a todos!", PAD, y, font(400, 12), "#94a3b8");
    return y + 28;
  }

  async function renderNotice(includeCensus){
    await loadLogo();
    try{ await document.fonts?.ready; }catch{}
    const data = noticeData(); const census = includeCensus ? censusData() : null;
    const probe = document.createElement("canvas").getContext("2d");
    const H = Math.ceil(paint(probe, data, census, false));
    const scale = 2; const canvas = document.createElement("canvas");
    canvas.width = W * scale; canvas.height = H * scale;
    const ctx = canvas.getContext("2d"); ctx.scale(scale, scale);
    // fundo branco com a faixa verde no topo
    rr(ctx, 0, 0, W, H, 26); ctx.save(); ctx.clip();
    ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#22c55e"; ctx.fillRect(0, 0, W, 6);
    paint(ctx, data, census, true);
    ctx.restore();
    return canvas;
  }

  function censusText(){
    const c = censusData(); if(!c.has) return "";
    const lines = ["", `🛏️ *Censo de leitos* — ${c.grand === null ? "—" : c.grand} disponíveis`];
    c.sections.forEach(s => {
      lines.push(`*${s.key === "prontoAtendimento" ? "Pronto Atendimento (fora do total)" : s.name}:* ${s.total === null ? "não informado" : s.total}`);
      s.rows.forEach(r => lines.push(`• ${r.label}: ${r.value}${r.beds.length ? ` (${r.beds.join(", ")})` : ""}`));
    });
    if(c.footer) lines.push(`_${c.footer}_`);
    return "\n" + lines.join("\n");
  }

  // ───── janela ─────
  let currentCanvas = null, currentCensus = false;
  function dialog(){ return $("shiftNoticeDialog"); }
  function setStep(step){
    const d = dialog(); if(!d) return;
    d.querySelector("[data-notice-step=ask]").classList.toggle("hidden", step !== "ask");
    d.querySelector("[data-notice-step=preview]").classList.toggle("hidden", step !== "preview");
  }
  async function showPreview(includeCensus){
    currentCensus = includeCensus; setStep("preview");
    const box = $("shiftNoticePreview"); box.innerHTML = '<p class="note">Gerando a imagem…</p>';
    try{
      currentCanvas = await renderNotice(includeCensus);
      const img = new Image(); img.alt = "Aviso do plantão"; img.src = currentCanvas.toDataURL("image/png");
      box.innerHTML = ""; box.appendChild(img);
    }catch(error){ currentCanvas = null; box.innerHTML = '<p class="note">Não foi possível gerar a imagem. Use “Copiar texto”.</p>'; }
  }
  function fileName(){ return `aviso-plantao-${(state.shift?.date || $("shiftDate")?.value || "nir")}.png`; }
  function blobOf(canvas){ return new Promise(resolve => canvas.toBlob(resolve, "image/png")); }
  function download(blob){
    const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = fileName();
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  window.openShiftNotice = function(){
    const d = dialog(); if(!d) return;
    const c = censusData();
    $("shiftNoticeCensusInfo").textContent = c.has ? (c.footer ? `${c.footer}.` : "Censo registrado no plantão.") + " Se incluir, a imagem mostra os leitos disponíveis por setor." : "Ainda não há censo de leitos registrado; o aviso sai só com o plantão.";
    $("shiftNoticeYes").disabled = !c.has;
    setStep("ask"); currentCanvas = null;
    if(typeof d.showModal === "function") d.showModal(); else d.setAttribute("open", "");
  };

  document.addEventListener("click", async event => {
    const t = event.target.closest?.("[data-notice-action]"); if(!t) return;
    const action = t.dataset.noticeAction;
    if(action === "close"){ dialog()?.close(); return; }
    if(action === "no") return showPreview(false);
    if(action === "yes") return showPreview(true);
    if(action === "back") return setStep("ask");
    if(action === "text"){
      const text = buildShiftGroupMessage() + (currentCensus ? censusText() : "");
      const ok = await copyTextWithFallback(text);
      if(ok) toast("Texto copiado. É só colar no grupo do WhatsApp."); else window.prompt("Copie a mensagem abaixo:", text);
      return;
    }
    if(!currentCanvas) return;
    if(action === "download"){ const blob = await blobOf(currentCanvas); if(blob) download(blob); return; }
    if(action === "image"){
      try{
        if(!navigator.clipboard?.write || typeof ClipboardItem === "undefined") throw new Error("sem suporte");
        await navigator.clipboard.write([new ClipboardItem({"image/png": blobOf(currentCanvas)})]);
        toast("Imagem copiada. É só colar no grupo do WhatsApp.");
      }catch(error){
        const blob = await blobOf(currentCanvas); if(blob) download(blob);
        toast("O navegador não deixou copiar a imagem; ela foi baixada para você enviar.");
      }
    }
  });

  window.renderShiftNoticeCanvas = renderNotice;
  window.shiftNoticeCensusText = censusText;
})();
