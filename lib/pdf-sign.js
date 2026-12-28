import crypto from "node:crypto";
import {PDFDocument, StandardFonts, rgb} from "pdf-lib";
import {pdflibAddPlaceholder} from "@signpdf/placeholder-pdf-lib";
import {Signer, SUBFILTER_ETSI_CADES_DETACHED} from "@signpdf/utils";
import {SignPdf} from "@signpdf/signpdf";

export const MAX_PDF_BYTES = 3 * 1024 * 1024;

// Assinador que entrega ao PSC só o hash SHA-256 do conteúdo coberto pela assinatura.
class HashSigner extends Signer{
  constructor(signHash){ super(); this.signHash = signHash; }
  async sign(content){
    const hash = crypto.createHash("sha256").update(content).digest();
    return this.signHash(hash);
  }
}

function stampLines({signerName, role="", cpfMasked, signedAt}){
  const when = new Date(signedAt).toLocaleString("pt-BR",{timeZone:"America/Porto_Velho", day:"2-digit", month:"2-digit", year:"numeric", hour:"2-digit", minute:"2-digit"});
  return [
    `Documento assinado eletronicamente por ${signerName}${role ? ` - ${String(role).split(/\s*[,·]\s*/).filter(Boolean).join(" - ")}` : ""}${cpfMasked ? ` (CPF ${cpfMasked})` : ""}`,
    `em ${when}, com certificado ICP-Brasil (VIDaaS). Verifique em validar.iti.gov.br`
  ];
}

// Pdf-lib só lida com WinAnsi nas fontes padrão: troca o que não cabe.
function winAnsi(text){
  return String(text).normalize("NFC").replace(/[^\x20-\x7E -ÿ]/g,"-");
}

export async function signPdf(pdfBytes, {signerName, role="", cpfMasked="", signedAt=new Date().toISOString(), signHash, stamp=true}){
  if(!pdfBytes?.length || pdfBytes.length > MAX_PDF_BYTES) throw Object.assign(new Error("PDF vazio ou acima de 3 MB."),{code:"pdf_size"});
  if(Buffer.from(pdfBytes.slice(0,5)).toString("latin1") !== "%PDF-") throw Object.assign(new Error("O arquivo enviado não é um PDF."),{code:"pdf_invalid"});
  let pdfDoc;
  try{
    pdfDoc = await PDFDocument.load(pdfBytes, {updateMetadata:false});
  }catch{
    throw Object.assign(new Error("Não foi possível abrir este PDF (protegido ou corrompido)."),{code:"pdf_invalid"});
  }
  if(/\/ByteRange\s*\[/.test(Buffer.from(pdfBytes).toString("latin1"))) throw Object.assign(new Error("Este PDF já está assinado."),{code:"pdf_signed"});

  // Carimbo visual opcional (o rodapé de assinatura já vem desenhado pelo gerador do PDF).
  if(stamp){
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const page = pdfDoc.getPages()[0];
    const {width, height} = page.getSize();
    const [line1, line2] = stampLines({signerName, role, cpfMasked, signedAt}).map(winAnsi);
    const boxW = Math.min(width - 56, 440), boxH = 20, x = (width - boxW) / 2, y = height - 4 - boxH;
    page.drawRectangle({x, y, width:boxW, height:boxH, color:rgb(0.96,0.98,1), borderColor:rgb(0.06,0.15,0.28), borderWidth:0.5});
    page.drawText(line1, {x:x + 6, y:y + 11.2, size:6.6, font:bold, color:rgb(0.06,0.15,0.28), maxWidth:boxW - 12});
    page.drawText(line2, {x:x + 6, y:y + 4, size:6, font, color:rgb(0.2,0.25,0.33), maxWidth:boxW - 12});
  }

  pdflibAddPlaceholder({
    pdfDoc,
    reason:"Assinatura do documento emitido pelo Meu NIR - NIR CEMETRON",
    contactInfo:"",
    name:winAnsi(signerName),
    location:"Porto Velho - RO",
    signingTime:new Date(signedAt),
    signatureLength:16384,
    subFilter:SUBFILTER_ETSI_CADES_DETACHED
  });
  const prepared = Buffer.from(await pdfDoc.save({useObjectStreams:false}));
  return new SignPdf().sign(prepared, new HashSigner(signHash));
}
