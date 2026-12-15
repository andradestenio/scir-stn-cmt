import test from "node:test";
import assert from "node:assert/strict";
import {parseDriveLink, driveDownloadUrl, fetchDrivePdf} from "../lib/drive.js";
import {createStateHandler} from "../api/state.js";

test("link do Google Drive: só aceita domínios do Google e monta o download", () => {
  assert.deepEqual({...parseDriveLink("https://drive.google.com/file/d/1AbCdEfGhIjKlMn/view?usp=sharing")}, {id:"1AbCdEfGhIjKlMn", kind:"file"});
  assert.deepEqual({...parseDriveLink("https://drive.google.com/open?id=1AbCdEfGhIjKlMn")}, {id:"1AbCdEfGhIjKlMn", kind:"file"});
  assert.equal(parseDriveLink("https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/edit").kind, "spreadsheets");
  assert.equal(parseDriveLink("https://evil.example.com/file/d/1AbCdEfGhIjKlMn"), null);
  assert.equal(parseDriveLink("http://drive.google.com/file/d/1AbCdEfGhIjKlMn"), null);
  assert.equal(driveDownloadUrl({id:"1AbCdEfGhIjKlMn", kind:"file"}), "https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMn&export=download&confirm=t");
});

test("link do Google Drive: devolve o PDF ou explica o erro", async () => {
  const pdf = new TextEncoder().encode("%PDF-1.7 teste");
  const ok = await fetchDrivePdf("https://drive.google.com/file/d/1AbCdEfGhIjKlMn/view", {fetchImpl:async url => {
    assert.match(url, /^https:\/\/drive\.usercontent\.google\.com\//);
    return new Response(pdf, {headers:{"content-disposition":"attachment; filename=\"Escala PA.pdf\""}});
  }});
  assert.equal(ok.ok, true);
  assert.equal(ok.fileName, "Escala PA.pdf");
  assert.equal(Buffer.from(ok.base64, "base64").toString(), "%PDF-1.7 teste");
  const html = await fetchDrivePdf("https://drive.google.com/file/d/1AbCdEfGhIjKlMn/view", {fetchImpl:async () => new Response("<html>login</html>")});
  assert.equal(html.ok, false);
  assert.match(html.error, /qualquer pessoa com o link/);
});

test("api/state?drivePdf usa o login e devolve o PDF em base64", async () => {
  const handler = createStateHandler({authorize:() => ({username:"stenio", primary:true}), keyFor:() => "k", drivePdf:async link => ({ok:true, fileName:"e.pdf", base64:Buffer.from(link).toString("base64")})});
  let status, body;
  const res = {setHeader(){}, writeHead(s){ status = s; }, end(b){ body = b; }, statusCode:200};
  res.status = s => { status = s; return res; };
  await handler({method:"GET", url:"/api/state?drivePdf=" + encodeURIComponent("https://drive.google.com/file/d/1AbCdEfGhIjKlMn/view"), headers:{}}, res);
  const data = JSON.parse(String(body));
  assert.equal(data.fileName, "e.pdf");
  assert.match(Buffer.from(data.base64, "base64").toString(), /drive\.google\.com/);
});
