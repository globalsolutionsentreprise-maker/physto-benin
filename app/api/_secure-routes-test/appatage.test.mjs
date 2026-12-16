// Suivi des boîtes d'appâtage : gardes SERVEUR (/api/appatage).
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { __config, __reset } from "./mocks.mjs";
register("./loader.mjs", import.meta.url);
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "svc";
const { GET, POST } = await import(new URL("./appatage.mjs", import.meta.url).href);

function rPost(body, headers) { const h = headers || { authorization: "Bearer x" }; return { url: "https://x/api/appatage", headers: { get: (k) => h[k] ?? h[k.toLowerCase()] ?? null }, async json() { return body || {}; } }; }
function rGet(action, headers) { const h = headers || { authorization: "Bearer x" }; return { url: "https://x/api/appatage?action=" + action, headers: { get: (k) => h[k] ?? h[k.toLowerCase()] ?? null }, async json() { return {}; } }; }

const SUIVI = { id: "s1", nb_boites: 5, statut: "en_cours", date_mise_dispo: "2026-12-01" };
const READER = { role: "commercial", permissions: { "read:appatage": true }, db: { appatage_suivis: SUIVI } };
const WRITER = { role: "commercial", permissions: { "read:appatage": true, "create:appatage": true, "update:appatage": true }, db: { appatage_suivis: SUIVI } };
const NOPERM = { role: "commercial", permissions: { "read:clients": true }, db: {} };
const LECTURE = { isActiveAdmin: true, db: { appatage_suivis: SUIVI } };
const ADMIN = { isAdmin: true, db: { appatage_suivis: SUIVI } };

test("non authentifié -> 401", async () => { __config({}); __reset(); assert.equal((await GET(rGet("get_appatage_list"), {})).status, 401); });

test("lecture liste : read:appatage requis", async () => {
  __config(NOPERM); __reset(); assert.equal((await GET(rGet("get_appatage_list"))).status, 403);
  __config(READER); __reset(); const r = await GET(rGet("get_appatage_list")); assert.notEqual(r.status, 403); assert.notEqual(r.status, 401);
});

test("création installation : create:appatage requis", async () => {
  __config(READER); __reset(); assert.equal((await POST(rPost({ action: "create_installation", date_mise_dispo: "2026-12-01" }))).status, 403);
  __config(WRITER); __reset(); const r = await POST(rPost({ action: "create_installation", date_mise_dispo: "2026-12-01", nb_boites: 5 })); assert.notEqual(r.status, 403); assert.notEqual(r.status, 401);
});

test("inspection / récupération : update:appatage requis", async () => {
  __config(READER); __reset(); assert.equal((await POST(rPost({ action: "record_inspection", id: "s1" }))).status, 403);
  __config(WRITER); __reset(); assert.notEqual((await POST(rPost({ action: "record_inspection", id: "s1", date_reelle: "2026-12-16" }))).status, 403);
  __config(WRITER); __reset(); assert.notEqual((await POST(rPost({ action: "record_recuperation", id: "s1", nb_boites_recuperees: 5, confirmer_cloture: true }))).status, 403);
});

test("décision de conservation : réservée DG (admin)", async () => {
  __config(WRITER); __reset(); assert.equal((await POST(rPost({ action: "decision_conservation", id: "s1" }))).status, 403);
  __config(LECTURE); __reset(); assert.equal((await POST(rPost({ action: "decision_conservation", id: "s1" }))).status, 403);
  __config(ADMIN); __reset(); const r = await POST(rPost({ action: "decision_conservation", id: "s1" })); assert.notEqual(r.status, 403); assert.notEqual(r.status, 401);
});

test("admin : accès complet lecture + écriture", async () => {
  __config(ADMIN); __reset(); assert.notEqual((await GET(rGet("get_appatage_list"))).status, 403);
  __config(ADMIN); __reset(); assert.notEqual((await POST(rPost({ action: "create_installation", date_mise_dispo: "2026-12-01" }))).status, 403);
});
