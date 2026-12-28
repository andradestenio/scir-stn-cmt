import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const ctx = {};
vm.runInNewContext(fs.readFileSync(new URL("../assets/email-patient.js", import.meta.url), "utf8"), ctx);
const fromSubject = ctx.scirPatientFromSubject;

test("nome do paciente a partir do assunto do e-mail", () => {
  assert.equal(fromSubject("SOLICITAÇÃO DE VAGA - JOÃO DA SILVA - UPA LESTE"), "JOÃO DA SILVA");
  assert.equal(fromSubject("RE: ENC: Transferência paciente Maria Aparecida Souza (65 anos)"), "MARIA APARECIDA SOUZA");
  assert.equal(fromSubject("Paciente: JOSÉ CARLOS PEREIRA - HD sepse"), "JOSÉ CARLOS PEREIRA");
  assert.equal(fromSubject("Fwd: PEDIDO DE PARECER INFECTO | FRANCISCO DAS CHAGAS LIMA | HB"), "FRANCISCO DAS CHAGAS LIMA");
  assert.equal(fromSubject("SOLICITAÇÃO DE LEITO DE UTI PARA O PACIENTE ANTONIO MARCOS DE OLIVEIRA"), "ANTONIO MARCOS DE OLIVEIRA");
  assert.equal(fromSubject("Pcte Raimundo Nonato da Costa - UTI"), "RAIMUNDO NONATO DA COSTA");
  // Sem nome claro: deixa em branco para o plantonista preencher.
  assert.equal(fromSubject("CRUE - Solicitação de vaga UTI"), "");
  assert.equal(fromSubject("Resposta transferência"), "");
  assert.equal(fromSubject("LEITO - ENF 105/20"), "");
});

test("criar registro a partir do e-mail usa o nome do assunto; negativa com motivos", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /<script src="\/assets\/email-patient\.js" defer><\/script>/);
  assert.match(html, /window\.scirPatientFromSubject\(info\.subject\)/);
  assert.match(html, /const DENIAL_REASONS = \{sem_leito:"Sem leito disponível", fora_carta:"Incompatibilidade assistencial", especialidade:/);
  assert.match(html, /<input type="checkbox" name="denialReason" value="sem_leito">/);
  assert.match(html, /<input type="checkbox" name="denialReason" value="fora_carta">/);
  assert.match(html, /denialReasons: \$\("module"\)\.value === "red" \? selectedDenialReasons\(\) : \[\],/);
  assert.match(html, /Motivo da negativa: \$\{denialReasonText\(record\)\}/);
});

test("caixa de entrada agrupa respostas/encaminhamentos em conversas e menu tem Novo registro antes da Caixa de entrada", () => {
  const inbox = fs.readFileSync(new URL("../assets/email-inbox.js", import.meta.url), "utf8");
  assert.match(inbox, /function threadKey\(subject\)/);
  assert.match(inbox, /items\.length === 1 \|\| statusFilter \? items\.map\(itemMarkup\)\.join\(""\) : threadMarkup\(key, items\)/);
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.ok(html.indexOf('<button data-view="registros">') < html.indexOf('<button data-view="caixaEntrada">'));
});

test("e-mail marcado com X (fora do plantão) ou recebido fora do horário não conta no resumo", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /if\(item\.excludedAt\) return false;/);
  assert.match(html, /t >= start - 60000 && t <= end/);
  assert.match(html, /if\(action === "excluded"\) item\.excludedAt = now;/);
  assert.match(html, /if\(action === "included"\) item\.excludedAt = null;/);
  const inbox = fs.readFileSync(new URL("../assets/email-inbox.js", import.meta.url), "utf8");
  assert.match(inbox, /data-inbox-action="excluded" title="Fora do meu plantão: não contar no resumo"/);
  assert.match(inbox, /Fora do plantão · não conta no resumo/);
});

test("resumo de e-mails fica na Caixa de entrada (não no dashboard) e anexos têm botão Abrir", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const dash = html.slice(html.indexOf('<section id="dashboard"'), html.indexOf('</section>', html.indexOf('<section id="dashboard"')));
  assert.doesNotMatch(dash, /id="emailStatusSummary"/);
  const inbox = html.slice(html.indexOf('<section id="caixaEntrada"'), html.indexOf('</section>', html.indexOf('<section id="caixaEntrada"')));
  assert.match(inbox, /id="emailStatusSummary"/);
  const reader = fs.readFileSync(new URL("../assets/email-reader.js", import.meta.url), "utf8");
  assert.match(reader, /data-reader-action="open">Abrir<\/button>/);
  assert.doesNotMatch(reader.slice(reader.indexOf("const VIEWABLE"), reader.indexOf("function viewableType")), /html|svg/i, "nunca abre HTML/SVG de anexo na página");
});

test("responder com autorização: texto na mensagem e PDF anexado (assinado ou não)", () => {
  const reader = fs.readFileSync(new URL("../assets/email-reader.js", import.meta.url), "utf8");
  assert.match(reader, /data-compose-auth-select/);
  assert.match(reader, /window\.scirVidaas\.pdfForEmail\(doc\.html, doc\.title, \{sign\}\)/);
  assert.match(reader, /attachments:attachment \? \[\{filename:attachment\.filename, contentType:attachment\.contentType, data:attachment\.data\}\] : \[\]/);
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /window\.scirAuthorizationsForEmail = function\(detail, target\)/);
  assert.match(html, /text:buildAuthorizationText\(record\), html:buildAuthorizationHtml\(record, false\)/);
  const vidaas = fs.readFileSync(new URL("../assets/vidaas.js", import.meta.url), "utf8");
  assert.match(vidaas, /post\("renderHtml", \{html:body\}\)/);
});

test("alerta de e-mail sem resposta usa a caixa de entrada; e-mails que saíram da caixa continuam visíveis", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /const active = combinedShiftEmails\(\)\.filter\(item => !item\.respondedAt && !item\.acknowledgedAt\);/);
  const inbox = fs.readFileSync(new URL("../assets/email-inbox.js", import.meta.url), "utf8");
  assert.match(inbox, /function orphanItems\(\)/);
  assert.match(inbox, /Também contam neste plantão/);
});
