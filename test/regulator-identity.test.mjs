import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const html = fs.readFileSync(new URL("../index.html", import.meta.url),"utf8");
function extract(name){
  const start = html.indexOf(`function ${name}(`);
  let depth = 0, i = html.indexOf("{", start);
  for(; i < html.length; i++){ if(html[i] === "{") depth++; else if(html[i] === "}" && --depth === 0) break; }
  return html.slice(start, i + 1);
}
const REGULATOR_INFO = Object.freeze({name:"Stênio Andrade",role:"Médico Regulador",crm:"CRM/RO 6.115",unit:"NIR CEMETRON"});
const make = new Function("REGULATOR_INFO","state", `${extract("sbarProfessionalNameOnly")}\n${extract("regulatorInfoFor")}\n${extract("regulatorRoleLine")}\nreturn {regulatorInfoFor, regulatorRoleLine};`);

test("documentos usam o plantonista registrado no início do plantão", () => {
  const {regulatorInfoFor, regulatorRoleLine} = make(REGULATOR_INFO, {shift:{professional:"Renata Moreno | CRM/RO 9.876"}});
  const renata = regulatorInfoFor();
  assert.deepEqual([renata.name, renata.crm], ["Renata Moreno","CRM/RO 9.876"]);
  assert.equal(regulatorRoleLine(renata),"Médico Regulador | CRM/RO 9.876");
  const formats = {
    "Stênio Andrade CRM/RO 6.115":["Stênio Andrade","CRM/RO 6.115"],
    "Dra. Ana Lima - CRM 12345":["Dra. Ana Lima","CRM 12345"],
    "João Silva, CRM-RO 4321":["João Silva","CRM/RO 4321"],
    "Carlos Souza":["Carlos Souza",""]
  };
  for(const [professional,[name,crm]] of Object.entries(formats)){
    const info = make(REGULATOR_INFO,{}).regulatorInfoFor({shift:{professional}});
    assert.deepEqual([info.name, info.crm],[name,crm], professional);
  }
  assert.equal(make(REGULATOR_INFO,{}).regulatorRoleLine({role:"Médico Regulador",crm:""}),"Médico Regulador");
});

test("sem plantonista informado, mantém a identificação anterior", () => {
  const {regulatorInfoFor} = make(REGULATOR_INFO, {shift:{professional:""}});
  assert.equal(regulatorInfoFor(), REGULATOR_INFO);
});

test("nenhum documento usa mais o nome ou o CRM fixos diretamente", () => {
  assert.doesNotMatch(html,/escapeHtml\(REGULATOR_INFO\.(name|crm)\)/);
  assert.doesNotMatch(html,/^\s*REGULATOR_INFO\.name,$/m);
  assert.doesNotMatch(html,/const crmLabel = "CRM\/RO 6\.115"/);
});
