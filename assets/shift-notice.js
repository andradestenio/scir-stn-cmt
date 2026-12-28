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
    const when = census.censusTime ? `Censo atualizado às ${String(census.censusTime).replace(":", "h")}` : census.updatedAt ? `Censo atualizado em ${formatDateTime(census.updatedAt)}` : "";
    return {has, sections, grand:inf === null && cli === null ? null : (inf || 0) + (cli || 0), footer:[when, census.performedBy ? `por ${census.performedBy}` : ""].filter(Boolean).join(" · ")};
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

  // Desenha (draw=true) ou só mede a altura (draw=false).
  function paint(ctx, data, census, draw){
    const inner = W - PAD * 2;
    let y = 30;
    const T = (text, x, yy, f, color, align="left") => { if(!draw) return; ctx.font = f; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = "alphabetic"; ctx.fillText(text, x, yy); };

    // Logo do CEMETRON e selo "Plantão iniciado".
    const logoW = 190, logoH = logoImg ? logoW * logoImg.height / logoImg.width : 53;
    if(draw && logoImg){ ctx.save(); ctx.globalCompositeOperation = "multiply"; ctx.drawImage(logoImg, PAD - 6, y, logoW, logoH); ctx.restore(); }
    if(draw){
      ctx.font = font(700, 11.5); const label = "Plantão iniciado"; const bw = ctx.measureText(label).width + 34; const bx = W - PAD - bw, by = y + logoH / 2 - 13;
      rr(ctx, bx, by, bw, 26, 13); ctx.fillStyle = "rgba(34,197,94,.10)"; ctx.fill(); ctx.strokeStyle = "rgba(34,197,94,.35)"; ctx.stroke();
      ctx.beginPath(); ctx.arc(bx + 14, by + 13, 3.5, 0, Math.PI * 2); ctx.fillStyle = "#22c55e"; ctx.fill();
      T(label, bx + 23, by + 17, font(700, 11.5), "#15803d");
    }
    y += logoH + 34;

    // Título.
    if(draw){ ctx.font = font(700, 25); const a = "PLANTÃO "; T(a, PAD, y, font(700, 25), NAVY); T("NIR CEMETRON", PAD + ctx.measureText(a).width, y, font(700, 25), GREEN);
      rr(ctx, PAD, y + 10, 40, 4, 2); ctx.fillStyle = "#22c55e"; ctx.fill(); }
    y += 46;

    // Data, horário e turno.
    T(data.date, PAD, y, font(600, 15), "#4b6282"); y += 54;
    if(data.shift.start && data.shift.end){
      if(draw){ ctx.font = font(700, 54); const s = `${data.shift.start} `; T(s, PAD, y, font(700, 54), NAVY); let x = PAD + ctx.measureText(s).width;
        T("→", x, y, font(700, 54), GREEN); x += ctx.measureText("→ ").width; T(data.shift.end, x, y, font(700, 54), NAVY); }
      y += 14;
    }
    if(data.shift.name){
      if(draw){ ctx.font = font(700, 13); const tw = ctx.measureText(data.shift.name).width + 24; rr(ctx, PAD, y, tw, 26, 13); ctx.fillStyle = "#e8f0fb"; ctx.fill(); T(data.shift.name, PAD + 12, y + 17.5, font(700, 13), "#1e4f8f"); }
      y += 26 + 20;
    }

    // Médico plantonista e contato no mesmo cartão; a troca (se houver) vem logo abaixo.
    const cardH = data.contact ? 98 : 80;
    if(draw){ card(ctx, PAD, y, inner, cardH, 18);
      const cy0 = y + cardH / 2;
      ctx.beginPath(); ctx.arc(PAD + 41, cy0, 29, 0, Math.PI * 2); ctx.fillStyle = "rgba(34,197,94,.25)"; ctx.fill();
      ctx.beginPath(); ctx.arc(PAD + 41, cy0, 25, 0, Math.PI * 2); ctx.fillStyle = NAVY; ctx.fill();
      T(data.initials, PAD + 41, cy0 + 6, font(700, 17), "#ffffff", "center");
      const top = data.contact ? y + 30 : y + 33;
      T("Médico plantonista", PAD + 82, top, font(400, 11.5), MUTED);
      ctx.font = font(700, 19); T(wrap(ctx, data.doctor, inner - 100)[0], PAD + 82, top + 23, font(700, 19), NAVY);
      if(data.contact){
        const px = PAD + 82, py = top + 34;
        ctx.save(); ctx.translate(px, py); ctx.scale(14 / 24, 14 / 24);
        ctx.strokeStyle = GREEN; ctx.lineWidth = 2.4; ctx.lineJoin = "round"; ctx.lineCap = "round";
        ctx.stroke(new Path2D("M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"));
        ctx.restore();
        T(data.contact, px + 21, py + 12, font(600, 14.5), "#1e3a5f");
      }
    }
    y += cardH;

    if(data.swap){
      y += 10;
      if(draw){ card(ctx, PAD, y, inner, 56, 16, "rgba(255,255,255,.68)", "#dbe4ef", false); T("Troca de plantão com", PAD + 15, y + 23, font(400, 11.5), MUTED);
        ctx.font = font(700, 14.5); T(wrap(ctx, data.swap, inner - 30)[0], PAD + 15, y + 43, font(700, 14.5), NAVY); }
      y += 56;
    }

    // Censo detalhado.
    if(census){
      y += 10; const top = y; const colW = inner / census.sections.length; const headH = 62;
      // altura de cada coluna
      const colLayout = census.sections.map(sec => {
        let h = 36; const items = [];
        ctx.font = font(700, 12.5);
        sec.rows.forEach(row => {
          const titleLines = wrap(ctx, `${row.label} · ${row.value}`, colW - 40);
          ctx.font = font(700, 11); const chips = []; let cx = 0, cy = 0;
          row.beds.forEach(b => { const w = ctx.measureText(b).width + 13; if(cx + w > colW - 40 && cx > 0){ cx = 0; cy += 22; } chips.push({b, x:cx, y:cy, w}); cx += w + 4; });
          ctx.font = font(700, 12.5);
          const bh = 14 + titleLines.length * 16 + (chips.length ? cy + 24 : 16);
          items.push({row, titleLines, chips, h:bh}); h += bh + 7;
        });
        if(!sec.rows.length) h += 22;
        return {sec, items, h:h + 6};
      });
      const bodyH = Math.max(...colLayout.map(c => c.h)); const footH = census.footer ? 34 : 0;
      const totalH = headH + bodyH + footH;
      if(draw){
        card(ctx, PAD, top, inner, totalH, 18, "rgba(255,255,255,.88)");
        ctx.save(); rr(ctx, PAD, top, inner, totalH, 18); ctx.clip();
        ctx.fillStyle = NAVY; ctx.fillRect(PAD, top, inner, headH);
        T("Leitos disponíveis", PAD + 16, top + 22, font(400, 11.5), "#9fb3cc");
        T(census.grand === null ? "—" : String(census.grand), PAD + 16, top + 50, font(700, 28), "#ffffff");
        // resumo à direita
        ctx.font = font(400, 11.5);
        const parts = census.sections.map(s => [s.key === "infectologia" ? "Infecto" : s.key === "clinica" ? "Clínica" : "PA", s.total === null ? "—" : String(s.total), SECTION_COLORS[s.key][2]]);
        let rx = W - PAD - 16; const ry = top + 36;
        if(census.sections.some(x => x.key === "prontoAtendimento")){ const paNote = "(fora do total)"; ctx.font = font(400, 10.5); rx -= ctx.measureText(paNote).width; T(paNote, rx, ry, font(400, 10.5), "#9fb3cc"); rx -= 6; }
        [...parts].reverse().forEach(([label, value, color]) => {
          ctx.font = font(700, 12.5); const vw = ctx.measureText(value).width; rx -= vw; T(value, rx, ry, font(700, 12.5), "#ffffff"); rx -= 5;
          ctx.font = font(400, 11.5); const lw = ctx.measureText(label).width; rx -= lw; T(label, rx, ry, font(400, 11.5), "#cbd8ea"); rx -= 12;
          ctx.beginPath(); ctx.arc(rx + 4, ry - 4, 4, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill(); rx -= 14;
        });
        // colunas
        colLayout.forEach((col, i) => {
          const x = PAD + i * colW; let cy = top + headH + 22; const [fg, bg] = SECTION_COLORS[col.sec.key];
          if(i){ ctx.fillStyle = "#e8eef5"; ctx.fillRect(x, top + headH, 1, bodyH); }
          T(sectionTitle(col.sec, census.sections.length), x + 13, cy, font(700, 12.5), NAVY);
          T(col.sec.total === null ? "—" : String(col.sec.total), x + colW - 13, cy + 1, font(700, 17), fg, "right");
          cy += 14;
          if(!col.items.length){ T(col.sec.total === null ? "Não informado" : "Sem vaga", x + 13, cy + 14, font(400, 11.5), MUTED); }
          col.items.forEach(item => {
            rr(ctx, x + 12, cy, colW - 24, item.h, 10); ctx.fillStyle = bg; ctx.fill();
            let ty = cy + 18; item.titleLines.forEach(line => { T(line, x + 20, ty, font(700, 12.5), NAVY); ty += 16; });
            if(item.chips.length){
              item.chips.forEach(c => { const chx = x + 20 + c.x, chy = ty - 6 + c.y; rr(ctx, chx, chy, c.w, 18, 5); ctx.fillStyle = "#ffffff"; ctx.fill(); ctx.strokeStyle = fg; ctx.lineWidth = 1; ctx.stroke(); T(c.b, chx + 6.5, chy + 13, font(700, 11), fg); });
            }else T("leitos não informados", x + 20, ty + 4, font(400, 10.5), MUTED);
            cy += item.h + 7;
          });
        });
        if(footH){ ctx.fillStyle = "#e8eef5"; ctx.fillRect(PAD, top + headH + bodyH, inner, 1); T(census.footer, PAD + 14, top + headH + bodyH + 22, font(400, 11), MUTED); }
        ctx.restore();
      }
      y = top + totalH;
    }

    y += 30; T("Bom plantão a todos!", PAD, y, font(600, 12), MUTED);
    return y + 26;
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
    // fundo
    rr(ctx, 0, 0, W, H, 28); ctx.save(); ctx.clip();
    const lg = ctx.createLinearGradient(0, 0, W * .4, H); lg.addColorStop(0, "#f9fbfd"); lg.addColorStop(1, "#eaf0f7"); ctx.fillStyle = lg; ctx.fillRect(0, 0, W, H);
    const g1 = ctx.createRadialGradient(W * .9, 0, 0, W * .9, 0, 360); g1.addColorStop(0, "rgba(74,222,128,.24)"); g1.addColorStop(1, "rgba(74,222,128,0)"); ctx.fillStyle = g1; ctx.fillRect(0, 0, W, H);
    const g2 = ctx.createRadialGradient(0, H, 0, 0, H, 420); g2.addColorStop(0, "rgba(59,111,216,.14)"); g2.addColorStop(1, "rgba(59,111,216,0)"); ctx.fillStyle = g2; ctx.fillRect(0, 0, W, H);
    if(logoImg){ ctx.save(); ctx.globalAlpha = .07; ctx.globalCompositeOperation = "multiply"; ctx.translate(W * .62, H * .62); ctx.rotate(-12 * Math.PI / 180);
      const lw = 620, lh = lw * logoImg.height / logoImg.width; ctx.drawImage(logoImg, -lw / 2, -lh / 2, lw, lh); ctx.restore(); }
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
