import test from "node:test";
import assert from "node:assert/strict";

process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SECRET_KEY = "sb_secret_teste";
process.env.SESSION_SECRET = "segredo-de-sessao-com-mais-de-32-caracteres";

const {syncZimbraNotifications, resetTransportState} = await import("../lib/zimbra.js");
const {encryptEmailPassword} = await import("../lib/email-credentials.js");
const {canAccessNotification} = await import("../lib/supabase.js");

test("dois plantões abertos ao mesmo tempo recebem cada um os próprios avisos", async () => {
  resetTransportState();
  const integrationId = "nir-cemetron-email-integration";
  const stored = new Map([[integrationId, {password_ciphertext:encryptEmailPassword("x"), uid_validity:"1", last_uid:0}]]);
  const originalFetch = global.fetch;
  let inserts = 0;
  global.fetch = async (url, options={}) => {
    const method = options.method || "GET";
    const text = decodeURIComponent(String(url));
    if(method === "GET"){
      const shift = /state->>shift_id=eq\.([^&]+)/.exec(text)?.[1];
      if(shift) return new Response(JSON.stringify([...stored.values()].filter(v => v.shift_id === shift).map(state => ({state}))), {status:200});
      const id = /id=eq\.([^&]+)/.exec(text)?.[1] || "";
      const state = stored.get(id);
      return new Response(JSON.stringify(state ? [{state}] : []), {status:200});
    }
    const body = JSON.parse(options.body);
    if(body.state?.event_key) inserts++;
    stored.set(body.id, body.state);
    return new Response(JSON.stringify([{state:body.state}]), {status:201});
  };
  const messages = [
    {uid:1, internalDate:new Date("2026-12-14T11:55:00Z"), envelope:{messageId:"<antes>", subject:"Antes"}},
    {uid:2, internalDate:new Date("2026-12-14T12:05:00Z"), envelope:{messageId:"<a>", subject:"A"}},
    {uid:3, internalDate:new Date("2026-12-14T12:10:00Z"), envelope:{messageId:"<b>", subject:"B"}}
  ];
  const openMailboxImpl = async () => ({client:{usable:true, async *fetch(){ for(const m of messages) yield m; }, logout:async()=>{}}, mailbox:{uidValidity:1n, uidNext:4n}});
  try{
    await syncZimbraNotifications({force:true, shiftId:"stenio-1", shiftStartedAt:"2026-12-14T12:00:00Z", owner:"stenio", openMailboxImpl});
    await syncZimbraNotifications({force:true, shiftId:"renata-1", shiftStartedAt:"2026-12-14T12:08:00Z", owner:"Renata.moreno", openMailboxImpl});
    await syncZimbraNotifications({force:true, shiftId:"stenio-1", shiftStartedAt:"2026-12-14T12:00:00Z", owner:"stenio", openMailboxImpl});
    const notes = [...stored.values()].filter(v => v.event_key);
    const of = shift => notes.filter(n => n.shift_id === shift).map(n => n.event_key).sort();
    assert.deepEqual(of("stenio-1"), ["<a>","<b>"]);
    assert.deepEqual(of("renata-1"), ["<b>"], "só o que chegou depois do início do plantão dela");
    assert.ok(notes.every(n => n.owner === (n.shift_id === "stenio-1" ? "stenio" : "Renata.moreno")));
    assert.equal(inserts, 3, "uma nova consulta não duplica avisos");
  }finally{
    global.fetch = originalFetch;
  }
});

test("login comum só acessa avisos próprios; o principal acessa todos", () => {
  const renataNote = {owner:"Renata.moreno"}, legacy = {};
  assert.equal(canAccessNotification(renataNote,{owner:"Renata.moreno",primary:false}), true);
  assert.equal(canAccessNotification(renataNote,{owner:"joao",primary:false}), false);
  assert.equal(canAccessNotification(legacy,{owner:"Renata.moreno",primary:false}), false);
  assert.equal(canAccessNotification(legacy,{owner:"stenio",primary:true}), true);
});
