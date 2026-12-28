import fs from "node:fs";

// Gera o PDF de um documento do Meu NIR no servidor, com o mesmo motor do Chrome usado na
// impressão, e desenha o rodapé de assinatura eletrônica em todas as páginas.

const FONT_FILES = [
  ["LiberationSans-Regular.ttf", 400, "normal"],
  ["LiberationSans-Bold.ttf", 700, "normal"],
  ["LiberationSans-Italic.ttf", 400, "italic"],
  ["LiberationSans-BoldItalic.ttf", 700, "italic"]
];
let fontCssCache = null;

// Liberation Sans tem as mesmas medidas da Arial: o texto ocupa o mesmo espaço da impressão.
export function fontCss(){
  if(fontCssCache) return fontCssCache;
  fontCssCache = FONT_FILES.map(([file, weight, style]) => {
    const data = fs.readFileSync(new URL(`./fonts/${file}`, import.meta.url)).toString("base64");
    return ["Arial","Helvetica"].map(family => `@font-face{font-family:"${family}";src:url(data:font/ttf;base64,${data}) format("truetype");font-weight:${weight};font-style:${style}}`).join("");
  }).join("\n");
  return fontCssCache;
}

const UNIT_MM = {mm:1, cm:10, in:25.4, px:25.4 / 96, pt:25.4 / 72};
function toMm(token){
  const m = /^(-?[\d.]+)(mm|cm|in|px|pt)?$/.exec(String(token || "").trim());
  return m ? Number(m[1]) * (UNIT_MM[m[2] || "px"] || 1) : null;
}

// Margem inferior declarada no @page do documento (em mm).
export function pageBottomMarginMm(html){
  const rule = /@page\s*\{([^}]*)\}/i.exec(html);
  if(!rule) return 10;
  const bottom = /margin-bottom\s*:\s*([^;]+)/i.exec(rule[1]);
  if(bottom) return toMm(bottom[1]) ?? 10;
  const margin = /(?:^|;|\s)margin\s*:\s*([^;]+)/i.exec(rule[1]);
  if(!margin) return 10;
  const parts = margin[1].trim().split(/\s+/);
  const value = parts.length >= 3 ? parts[2] : parts[0];
  return toMm(value) ?? 10;
}

export const FOOTER_SPACE_MM = 15;

export function prepareDocumentHtml(html, {signed=false}={}){
  let doc = String(html || "");
  if(!/<html[\s>]/i.test(doc)) doc = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"></head><body>${doc}</body></html>`;
  doc = doc.replace(/<script\b[\s\S]*?<\/script>/gi, "");
  // O SBAR fixa o bloco do plantonista na margem de baixo; no PDF assinado ele vai para o
  // fim do documento (o rodapé de assinatura já identifica quem assinou em todas as páginas).
  const fixedRegulator = /\.regulator-footer\s*\{[^}]*position\s*:\s*fixed/i.test(doc);
  const bottom = Math.max(8, pageBottomMarginMm(doc) - (fixedRegulator ? 8 : 0)) + FOOTER_SPACE_MM;
  const regulatorCss = fixedRegulator ? ".regulator-footer{position:static!important;bottom:auto!important;margin-top:10px!important}" : "";
  // Documento assinado: o rodapé da assinatura digital (em todas as páginas) substitui o bloco do plantonista.
  const signedCss = signed ? ".regulator-footer,.document-footer{display:none!important}" : "";
  const extra = `<style>${fontCss()}\n@page{margin-bottom:${bottom.toFixed(1)}mm}\n.screen-actions,.vidaas-sign-button{display:none!important}${regulatorCss}${signedCss}</style>`;
  return /<\/head>/i.test(doc) ? doc.replace(/<\/head>/i, `${extra}</head>`) : doc.replace(/<body/i, `<head>${extra}</head><body`);
}

const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

export function signedAtLabel(iso){
  const d = new Date(iso);
  const date = d.toLocaleDateString("pt-BR",{timeZone:"America/Porto_Velho"});
  const time = d.toLocaleTimeString("pt-BR",{timeZone:"America/Porto_Velho", hour:"2-digit", minute:"2-digit"});
  return `${date} às ${time}`;
}

// Rodapé de assinatura (todas as páginas). O Chrome desenha este HTML na margem inferior.
export function signatureFooterHtml({signerName, cpfMasked, signedAt, crm=""}){
  const seal = `<svg width="26" height="26" viewBox="0 0 26 26" xmlns="http://www.w3.org/2000/svg"><circle cx="13" cy="13" r="12" fill="#0f2747"/><circle cx="13" cy="13" r="9.3" fill="none" stroke="#c9a54a" stroke-width="1.1"/><path d="M8.6 13.4l3 3 5.9-6.3" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const role = String(crm || "").split(/\s*[,·]\s*/).filter(Boolean).map(esc);
  const who = [esc(signerName), ...role, cpfMasked ? `CPF ${esc(cpfMasked)}` : ""].filter(Boolean).join(" &middot; ");
  return `<div style="width:100%;padding:0 10mm;font-family:Arial,Helvetica,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact;">
    <div style="display:flex;align-items:center;gap:9px;border-top:1.2px solid #0f2747;padding-top:5px;">
      <div style="flex:none;line-height:0">${seal}</div>
      <div style="flex:1;min-width:0;line-height:1.38;">
        <div style="font-size:8.6px;font-weight:700;color:#0f2747;letter-spacing:.2px;">Documento assinado eletronicamente</div>
        <div style="font-size:7.8px;color:#1f2937;">por <b>${who}</b> em ${esc(signedAtLabel(signedAt))} (horário de Rondônia)</div>
        <div style="font-size:7px;color:#64748b;">Certificado digital ICP-Brasil (VIDaaS), nos termos da MP 2.200-2/2001. Confira a autenticidade em <b style="color:#0f2747">validar.iti.gov.br</b></div>
      </div>
      <div style="flex:none;font-size:7.4px;color:#64748b;text-align:right;white-space:nowrap;">Página <span class="pageNumber"></span> de <span class="totalPages"></span></div>
    </div>
  </div>`;
}

let browserPromise = null;
// Emojis e símbolos dos documentos (✔, ⚠, 🟨…): o servidor não tem fonte de emoji própria.
function installFallbackFonts(){
  try{
    const dir = process.env.FONTCONFIG_PATH || "/tmp/fonts";
    fs.mkdirSync(dir, {recursive:true});
    const target = `${dir}/NotoColorEmoji.ttf`;
    if(!fs.existsSync(target)) fs.copyFileSync(new URL("./fonts/NotoColorEmoji.ttf", import.meta.url), target);
  }catch(error){
    console.warn("Fonte de emoji não instalada:", error?.message || error);
  }
}

async function launch(){
  const [{default:chromium}, {default:puppeteer}] = await Promise.all([import("@sparticuz/chromium"), import("puppeteer-core")]);
  const executablePath = process.env.SCIR_CHROME_PATH || await chromium.executablePath();
  installFallbackFonts();
  return puppeteer.launch({args:chromium.args, executablePath, headless:true, defaultViewport:{width:1100, height:1400}});
}
async function browser(){
  if(!browserPromise) browserPromise = launch().catch(error => { browserPromise = null; throw error; });
  const instance = await browserPromise;
  if(!instance.connected){ browserPromise = null; return browser(); }
  return instance;
}

export async function renderDocumentPdf(html, footer){
  const page = await (await browser()).newPage();
  try{
    await page.setJavaScriptEnabled(false);
    await page.setContent(prepareDocumentHtml(html, {signed:Boolean(footer)}), {waitUntil:"load", timeout:25000});
    await page.emulateMediaType("print");
    return Buffer.from(await page.pdf({
      printBackground:true,
      preferCSSPageSize:true,
      // Sem assinatura (anexo de e-mail sem VIDaaS): PDF simples, sem rodapé de assinatura.
      displayHeaderFooter:Boolean(footer),
      headerTemplate:"<span></span>",
      footerTemplate:footer ? signatureFooterHtml(footer) : "<span></span>",
      timeout:30000
    }));
  }finally{
    await page.close().catch(() => {});
  }
}
