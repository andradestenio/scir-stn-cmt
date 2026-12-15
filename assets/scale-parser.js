// Leitor da escala do NIR (PDF do SEI, "ESCALA DE SERVIÇOS - MÊS DE …").
// Recebe os textos do PDF com posição (pdf.js) e devolve cada profissional com os plantões do mês.
(function(root){
  // Legenda padrão das escalas da SESAU (a do próprio PDF, quando lida, tem prioridade).
  const LEGEND = {
    M1:["01:00","07:00"], M2:["06:00","12:00"], M3:["06:30","12:30"], M4:["06:00","13:00"], M5:["07:00","13:00"], M6:["07:00","14:00"],
    M7:["07:30","13:30"], M8:["07:30","14:30"], M9:["08:00","14:00"], M10:["08:00","15:00"], M11:["08:30","14:30"],
    T1:["12:00","18:00"], T2:["12:00","19:00"], T3:["12:30","18:30"], T4:["12:30","19:30"], T5:["13:00","19:00"], T6:["13:00","20:00"],
    T7:["13:30","19:30"], T8:["13:30","20:30"], T9:["14:00","20:00"], T10:["14:30","20:30"], T11:["17:00","23:00"],
    TN1:["12:00","06:00"], TN2:["12:30","06:30"], TN3:["13:00","07:00"], TN4:["13:30","07:30"],
    D0:["01:00","13:00"], D1:["06:00","18:00"], D2:["06:30","18:30"], D3:["07:00","19:00"], D4:["07:30","19:30"], D5:["08:00","20:00"], D6:["08:30","20:30"], D7:["09:00","21:00"],
    N1:["18:00","06:00"], N2:["18:30","06:30"], N3:["19:00","07:00"], N4:["19:30","07:30"], N5:["20:00","08:00"], N6:["20:30","08:30"], N7:["19:00","01:00"],
    P1:["06:00","06:00"], P2:["06:30","06:30"], P3:["07:00","07:00"], P4:["07:30","07:30"], P5:["08:00","08:00"], P6:["08:30","08:30"],
    ME1:["06:00","12:00"], ME2:["06:30","12:30"], ME3:["07:00","13:00"], ME4:["07:30","13:30"], ME5:["08:00","14:00"], ME6:["08:30","14:30"],
    TE1:["12:00","18:00"], TE2:["12:30","18:30"], TE3:["13:00","19:00"], TE4:["13:30","19:30"], TE5:["14:00","20:00"], TE6:["14:30","20:30"], TE7:["14:30","16:30"],
    DE1:["06:00","18:00"], DE2:["06:30","18:30"], DE3:["07:00","19:00"], DE4:["07:30","19:30"], DE5:["08:00","20:00"], DE6:["08:30","20:30"],
    NE1:["18:00","06:00"], NE2:["18:30","06:30"], NE3:["19:00","07:00"], NE4:["19:30","07:30"], NE5:["20:00","08:00"], NE6:["20:30","08:30"],
    PE1:["06:00","06:00"], PE2:["06:30","06:30"], PE3:["07:00","07:00"], PE4:["07:30","07:30"], PE5:["08:00","08:00"], PE6:["08:30","08:30"]
  };
  const ABSENCE = {FR:"Férias", FC:"Folga compensatória", APC:"Capacitação", LM:"Licença médica", LP:"Licença prêmio"};
  const MONTHS = ["JANEIRO","FEVEREIRO","MARCO","ABRIL","MAIO","JUNHO","JULHO","AGOSTO","SETEMBRO","OUTUBRO","NOVEMBRO","DEZEMBRO"];
  const CODE_RE = /^(TNE\d|TN\d|ME\d|TE\d|DE\d|NE\d|PE\d|M\d{1,2}|T\d{1,2}|D\d|N\d|P\d|FR|FC|APC|LM|LP)$/;
  const strip = text => String(text || "").normalize("NFD").replace(/[̀-ͯ]/g, "");
  const titleCase = text => String(text || "").toLowerCase().replace(/(^|\s)([a-zà-ÿ])/g, (m, s, c) => s + c.toUpperCase()).replace(/\b(Da|De|Do|Das|Dos|E)\b/g, w => w.toLowerCase());
  const center = item => item.x + (item.w || 0) / 2;

  function hours(code, legend=LEGEND){
    const range = legend[code];
    if(!range) return null;
    const [a, b] = range.map(t => { const [h, m] = t.split(":").map(Number); return h * 60 + m; });
    let span = b - a; if(span <= 0) span += 24 * 60;
    return span / 60;
  }

  // items: [{p (página), s (texto), x, y (de cima para baixo), w}]
  function parseScale(items){
    const list = (Array.isArray(items) ? items : []).map(i => ({...i, s:String(i.s || "").trim()})).filter(i => i.s);
    const monthItem = list.find(i => /M[EÊ]S\s*:?\s*[A-ZÇÃÉÊÍÓÚ]+\s*\/\s*\d{4}/i.test(i.s) || /MES DE [A-Z]+\/\d{4}/i.test(strip(i.s)));
    const monthMatch = monthItem ? /([A-ZÇÃÉÊÍÓÚ]+)\s*\/\s*(\d{4})/i.exec(strip(monthItem.s).toUpperCase()) : null;
    const month = monthMatch ? MONTHS.indexOf(monthMatch[1]) + 1 : 0;
    const year = monthMatch ? Number(monthMatch[2]) : 0;

    // Legenda do próprio PDF ("M5 | 07h as 13h"): tem prioridade sobre a padrão.
    const legend = {...LEGEND};
    const legendFromPdf = {};
    const hhmm = (h, m) => `${String(Number(h) % 24).padStart(2, "0")}:${m ? String(m).padStart(2, "0") : "00"}`;
    list.filter(i => CODE_RE.test(i.s.toUpperCase()) && !ABSENCE[i.s.toUpperCase()]).forEach(codeItem => {
      const range = list.find(i => i.p === codeItem.p && Math.abs(i.y - codeItem.y) < 3 && i.x > codeItem.x && i.x - codeItem.x < 70 && /^\d{1,2}h(\d{2})?m?\s*(?:as|às|a)\s*\d{1,2}h(\d{2})?m?$/i.test(i.s));
      if(!range) return;
      const m = /^(\d{1,2})h(\d{2})?m?\s*(?:as|às|a)\s*(\d{1,2})h(\d{2})?m?$/i.exec(range.s);
      legendFromPdf[codeItem.s.toUpperCase()] = [hhmm(m[1], m[2]), hhmm(m[3], m[4])];
    });
    Object.assign(legend, legendFromPdf);

    // Cabeçalhos "Dias do Mês": a linha com 1..31 dá a posição de cada dia (por tabela/página).
    const headers = [];
    const pages = [...new Set(list.map(i => i.p))];
    for(const p of pages){
      const onPage = list.filter(i => i.p === p);
      const byRow = new Map();
      onPage.filter(i => /^\d{1,2}$/.test(i.s)).forEach(i => {
        const key = Math.round(i.y / 3);
        if(!byRow.has(key)) byRow.set(key, []);
        byRow.get(key).push(i);
      });
      for(const row of byRow.values()){
        const days = row.filter(i => Number(i.s) >= 1 && Number(i.s) <= 31).sort((a, b) => a.x - b.x);
        if(days.length >= 28 && Number(days[0].s) === 1){
          headers.push({p, y:days[0].y, cols:days.map(d => ({day:Number(d.s), cx:center(d)}))});
        }
      }
    }
    headers.sort((a, b) => a.p - b.p || a.y - b.y);
    // Tabela que continua na página seguinte sem repetir a linha dos dias: usa as colunas da última tabela.
    const isSituation = i => /^SITUA[ÇC][AÃ]O$/i.test(i.s);
    pages.slice().sort((a, b) => a - b).forEach(p => {
      const prev = headers.filter(h => h.p < p).sort((a, b) => b.p - a.p || b.y - a.y)[0];
      if(!prev) return;
      const firstHere = headers.filter(h => h.p === p).sort((a, b) => a.y - b.y)[0];
      // Não continua se a tabela anterior já terminou num quadro "SITUAÇÃO".
      const closed = list.some(i => isSituation(i) && ((i.p === prev.p && i.y > prev.y) || (i.p > prev.p && i.p < p)));
      if(closed || headers.some(h => h.p > prev.p && h.p < p)) return;
      headers.push({p, y:0, cols:prev.cols, virtual:true, until:firstHere ? firstHere.y : Infinity});
    });
    headers.sort((a, b) => a.p - b.p || a.y - b.y);

    const people = [];
    const usedRegs = new Set();
    headers.forEach((header, index) => {
      const situation = list.filter(i => i.p === header.p && i.y > header.y && /^SITUA[ÇC][AÃ]O$/i.test(i.s)).map(i => i.y);
      const next = Math.min(headers[index + 1] && headers[index + 1].p === header.p ? headers[index + 1].y : Infinity, header.until ?? Infinity, ...situation);
      const onPage = list.filter(i => i.p === header.p && i.y > header.y && i.y < next);
      const regs = onPage.filter(i => /^\d{9}$/.test(i.s)).sort((a, b) => a.y - b.y);
      const step = header.cols.length > 1 ? (header.cols[header.cols.length - 1].cx - header.cols[0].cx) / (header.cols.length - 1) : 15;
      const firstCol = header.cols[0].cx - step * 0.6;
      const lastCol = header.cols[header.cols.length - 1].cx + step * 0.6;
      // Nomes em várias linhas: agrupa as linhas da coluna NOME em blocos (separados por espaço maior)
      // e liga cada bloco à matrícula que fica dentro dele.
      const nameCol = onPage.filter(i => regs.length && i.x > 50 && i.x < regs[0].x - 3 && /[A-Za-zÀ-ÿ]/.test(i.s) && !/^\d+$/.test(i.s) && !/^(N[ºo°]|NOME|MATR[IÍ]CULA)$/i.test(i.s)).sort((a, b) => a.y - b.y || a.x - b.x);
      const blocks = [];
      nameCol.forEach(i => {
        const last = blocks[blocks.length - 1];
        if(last && i.y - last.bottom <= 10.5){ last.items.push(i); last.bottom = i.y; }
        else blocks.push({top:i.y, bottom:i.y, items:[i]});
      });
      const blockFor = reg => {
        const inside = blocks.filter(b => reg.y >= b.top - 3 && reg.y <= b.bottom + 3);
        const regsInside = inside.length === 1 ? regs.filter(o => o.y >= inside[0].top - 3 && o.y <= inside[0].bottom + 3).length : 0;
        return regsInside === 1 ? inside[0] : null;
      };
      regs.forEach((reg, r) => {
        const top = r === 0 ? reg.y - 30 : (regs[r - 1].y + reg.y) / 2;
        const bottom = r === regs.length - 1 ? reg.y + 30 : (reg.y + regs[r + 1].y) / 2;
        const band = onPage.filter(i => i.y > top && i.y <= bottom);
        const nameParts = band.filter(i => i.x > 50 && i.x < reg.x - 3 && /[A-Za-zÀ-ÿ]/.test(i.s) && !/^\d+$/.test(i.s) && !/^(N[ºo°]|NOME|MATR[IÍ]CULA)$/i.test(i.s)).sort((a, b) => a.y - b.y || a.x - b.x);
        const block = blockFor(reg);
        const name = (block ? block.items : nameParts).map(i => i.s).join(" ").replace(/\s+/g, " ").trim();
        const council = band.find(i => /^\d{3,6}\/[A-Z]{2}$/.test(i.s));
        const ch = band.find(i => /^\d{2}h$/i.test(i.s));
        const sector = band.find(i => /^(NIR|COORDENA[ÇC][AÃ]O)$/i.test(i.s));
        const HEADER_WORDS = /^(N[ºo°]|NOME|MATR[IÍ]CULA|CH|CONSELHO|FUN[ÇC][AÃ]O|SETOR\b.*)$/i;
        const roleParts = band.filter(i => council && i.x > council.x + (council.w || 30) - 2 && (!sector || i.x < sector.x - 2) && !/^\d/.test(i.s) && !HEADER_WORDS.test(i.s)).sort((a, b) => a.y - b.y || a.x - b.x);
        const shifts = [];
        band.filter(i => {
          const c = center(i);
          return c >= firstCol && c <= lastCol && Math.abs(i.y - reg.y) < 9;
        }).forEach(item => {
          // Um item pode trazer dois códigos ("D3 M5"): reparte pela largura.
          const tokens = item.s.split(/\s+/).filter(Boolean);
          tokens.forEach((token, t) => {
            const code = token.toUpperCase();
            if(!CODE_RE.test(code)) return;
            const cx = tokens.length > 1 ? item.x + (item.w || 0) * (t + 0.5) / tokens.length : center(item);
            const col = header.cols.reduce((best, c) => Math.abs(c.cx - cx) < Math.abs(best.cx - cx) ? c : best, header.cols[0]);
            if(Math.abs(col.cx - cx) > step * 0.75) return;
            shifts.push({day:col.day, code});
          });
        });
        if(header.virtual && !shifts.length) return;
        usedRegs.add(reg);
        const total = band.find(i => /^\d{1,3}$/.test(i.s) && center(i) > lastCol + 2 && Math.abs(i.y - reg.y) < 9);
        if(!name) return;
        people.push({
          totalHours:total ? Number(total.s) : null,
          name, matricula:reg.s, crm:council ? council.s : "", ch:ch ? ch.s : "",
          role:roleParts.map(i => i.s).join(" ").replace(/\s+/g, " ").trim(), sector:sector ? sector.s.toUpperCase() : "",
          shifts:shifts.sort((a, b) => a.day - b.day)
        });
      });
    });

    // Quadro "SITUAÇÃO" (reduções de carga horária, complementações, férias): matrículas fora das tabelas de dias.
    const notesByReg = {};
    pages.forEach(p => {
      const regs = list.filter(i => i.p === p && /^\d{9}$/.test(i.s) && ![...usedRegs].some(u => u.p === p && u.y === i.y && u.x === i.x)).sort((a, b) => a.y - b.y);
      regs.forEach((reg, r) => {
        const top = r === 0 ? reg.y - 12 : (regs[r - 1].y + reg.y) / 2;
        const bottom = r === regs.length - 1 ? reg.y + 12 : (reg.y + regs[r + 1].y) / 2;
        const council = list.find(i => i.p === p && Math.abs(i.y - reg.y) < 3 && /^\d{3,6}\/[A-Z]{2}$/.test(i.s));
        const minX = (council ? council.x : reg.x + 88) + 100;
        const parts = list.filter(i => i.p === p && i.y > top && i.y <= bottom && i.x >= minX && !/^Porto Velho/i.test(i.s)).sort((a, b) => a.y - b.y || a.x - b.x);
        const lines = [];
        parts.forEach(i => {
          const last = lines[lines.length - 1];
          if(last && Math.abs(last.y - i.y) < 3) last.text += ` ${i.s}`; else lines.push({y:i.y, text:i.s});
        });
        const text = lines.map(l => l.text).join(" ").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").replace(/\s+/g, " ").trim();
        const notes = text ? text.split(/(?<!\b(?:conf|art|n[ºo°]?|inc|Sr|Sra|Dr|Dra)\.)(?<=\.)\s+(?=[A-ZÁÉÍÓÚÂÊÔÃÕÇ])/).map(t => t.trim()).filter(Boolean) : [];
        if(notes.length) notesByReg[reg.s] = (notesByReg[reg.s] || []).concat(notes);
      });
    });

    // Contatos (nome + telefone), no fim da escala.
    const contacts = [];
    list.filter(i => /\b9?\d{4}-\d{4}\b/.test(i.s)).forEach(phone => {
      const label = list.filter(i => i.p === phone.p && Math.abs(i.y - phone.y) < 3 && i.x < phone.x && i.x > phone.x - 120 && /[A-Za-zÀ-ÿ]/.test(i.s))
        .sort((a, b) => a.x - b.x).map(i => i.s).join(" ").trim();
      const inline = /^([A-Za-zÀ-ÿ ]+?)\s+(9?\d{4}-\d{4})$/.exec(phone.s);
      const contactName = inline ? inline[1].trim() : label;
      const number = (/9?\d{4}-\d{4}/.exec(phone.s) || [""])[0];
      if(contactName && number) contacts.push({name:contactName, phone:number});
    });

    // Junta pessoas repetidas (mesma matrícula em mais de uma tabela) e liga ao contato.
    const merged = [];
    people.forEach(person => {
      const same = merged.find(m => m.matricula === person.matricula || strip(m.name).toUpperCase() === strip(person.name).toUpperCase());
      if(same){ same.shifts.push(...person.shifts); same.shifts.sort((a, b) => a.day - b.day); return; }
      merged.push({...person});
    });
    merged.forEach(person => {
      const words = strip(person.name).toUpperCase().split(" ");
      const contact = contacts.find(c => {
        const cw = strip(c.name).toUpperCase().split(" ").filter(Boolean);
        return cw.length && cw.every(w => words.includes(w));
      });
      person.shortName = contact ? (contact.name === contact.name.toUpperCase() ? titleCase(contact.name) : contact.name) : titleCase(`${person.name.split(" ")[0]} ${person.name.split(" ").slice(-1)[0]}`);
      person.phone = contact ? contact.phone : "";
      person.notes = notesByReg[person.matricula] || [];
      person.shifts = person.shifts.map(s => ({...s, start:(legend[s.code] || [])[0] || "", end:(legend[s.code] || [])[1] || "", hours:hours(s.code, legend), absence:ABSENCE[s.code] || ""}));
    });
    return {month, year, people:merged, contacts, legendFromPdf:Object.keys(legendFromPdf).length};
  }

  // Intervalo [início, fim) de um plantão em milissegundos (fim pode ir para o dia seguinte).
  function shiftWindow(year, month, shift){
    if(!shift.start || !shift.end) return null;
    const [sh, sm] = shift.start.split(":").map(Number);
    const [eh, em] = shift.end.split(":").map(Number);
    const start = new Date(year, month - 1, shift.day, sh, sm).getTime();
    let end = new Date(year, month - 1, shift.day, eh, em).getTime();
    if(end <= start) end += 24 * 3600 * 1000;
    return {start, end};
  }

  // Quem está de plantão num momento (ms), com prioridade para quem começa/termina exatamente ali.
  function whoAt(scale, momentMs, {ending=false}={}){
    const out = [];
    (scale?.people || []).forEach(person => (person.shifts || []).forEach(shift => {
      const win = shiftWindow(scale.year, scale.month, shift);
      if(!win) return;
      const covers = ending ? (win.start < momentMs && win.end >= momentMs) : (win.start <= momentMs && win.end > momentMs);
      if(covers) out.push({person, shift, win, exact:ending ? win.end === momentMs : win.start === momentMs});
    }));
    return out.sort((a, b) => Number(b.exact) - Number(a.exact));
  }

  root.scirScale = {parseScale, whoAt, shiftWindow, LEGEND, ABSENCE};
  if(typeof module !== "undefined" && module.exports) module.exports = root.scirScale;
})(typeof window !== "undefined" ? window : globalThis);
