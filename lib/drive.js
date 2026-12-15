// Baixa o PDF de uma escala a partir de um link do Google Drive (arquivo compartilhado com "qualquer pessoa com o link").
// Só o ID do arquivo é aproveitado do link: o endereço baixado é sempre montado aqui, em domínios do Google.
export const DRIVE_MAX_BYTES = 3 * 1024 * 1024;

export function parseDriveLink(link){
  let url;
  try{ url = new URL(String(link || "").trim()); }catch{ return null; }
  if(url.protocol !== "https:" || !/^(drive|docs)\.google\.com$/.test(url.hostname)) return null;
  const path = url.pathname;
  const fromPath = /\/d\/([\w-]{10,})/.exec(path);
  const id = fromPath ? fromPath[1] : url.searchParams.get("id");
  if(!id || !/^[\w-]{10,}$/.test(id)) return null;
  const kind = /\/document\/d\//.test(path) ? "document" : /\/spreadsheets\/d\//.test(path) ? "spreadsheets" : /\/presentation\/d\//.test(path) ? "presentation" : "file";
  return {id, kind};
}

export function driveDownloadUrl({id, kind}){
  if(kind === "file") return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`;
  return `https://docs.google.com/${kind}/d/${encodeURIComponent(id)}/export?format=pdf`;
}

export async function fetchDrivePdf(link, {fetchImpl=fetch}={}){
  const info = parseDriveLink(link);
  if(!info) return {ok:false, status:400, error:"Link inválido. Use o link de compartilhamento do Google Drive (drive.google.com ou docs.google.com)."};
  let response;
  try{
    response = await fetchImpl(driveDownloadUrl(info), {redirect:"follow", headers:{"user-agent":"SCIR-NIR-CEMETRON"}});
  }catch{
    return {ok:false, status:502, error:"Não foi possível acessar o Google Drive agora. Tente de novo."};
  }
  if(!response.ok) return {ok:false, status:response.status === 404 ? 404 : 502, error:response.status === 404 ? "Arquivo não encontrado no Google Drive." : "O Google Drive recusou o download. Confira se o arquivo está compartilhado com “qualquer pessoa com o link”."};
  const length = Number(response.headers.get("content-length") || 0);
  if(length > DRIVE_MAX_BYTES) return {ok:false, status:413, error:"O PDF passa de 3 MB. Envie o arquivo pelo botão de PDF."};
  const bytes = Buffer.from(await response.arrayBuffer());
  if(bytes.length > DRIVE_MAX_BYTES) return {ok:false, status:413, error:"O PDF passa de 3 MB. Envie o arquivo pelo botão de PDF."};
  if(bytes.subarray(0, 5).toString("latin1") !== "%PDF-") return {ok:false, status:422, error:"O link não devolveu um PDF. Confira se o arquivo está compartilhado com “qualquer pessoa com o link” e se é a escala em PDF."};
  const disposition = response.headers.get("content-disposition") || "";
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  const plain = /filename="?([^";]+)"?/i.exec(disposition);
  let fileName = "escala.pdf";
  try{ fileName = star ? decodeURIComponent(star[1]) : plain ? plain[1] : fileName; }catch{}
  return {ok:true, fileName, base64:bytes.toString("base64")};
}
