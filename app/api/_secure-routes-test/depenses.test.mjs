// Circuit de soumission des dépenses : gardes SERVEUR (/api/depenses).
// Prouve que seul un commercial habilité peut soumettre, que la VALIDATION est réservée
// au DG, et que la lecture de la file DG est interdite aux non-admins.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { __config, __reset } from "./mocks.mjs";
register("./loader.mjs", import.meta.url);
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "svc";
const { GET, POST } = await import(new URL("./depenses.mjs", import.meta.url).href);

function reqPost(body, headers) { const h = headers || { authorization: "Bearer x" }; return { url: "https://x/api/depenses", headers: { get: (k) => h[k] ?? h[k.toLowerCase()] ?? null }, async json() { return body || {}; } }; }
function reqGet(action, headers) { const h = headers || { authorization: "Bearer x" }; return { url: "https://x/api/depenses?action=" + action, headers: { get: (k) => h[k] ?? h[k.toLowerCase()] ?? null }, async json() { return {}; } }; }

const SUBMITTER = { role: "commercial", permissions: { "read:depenses": true, "create:depenses": true, "update:depenses": true }, db: {} };
const READER_ONLY = { role: "commercial", permissions: { "read:clients": true }, db: {} };
const LECTURE = { isActiveAdmin: true };
const ADMIN = { isAdmin: true, db: { depenses_soumissions: { id: "s1", statut: "soumise", devis_id: null } }, rpcReturn: { id: "s1", statut: "validee", depense_id: "c1" } };

// ---- Non authentifié ----
test("non authentifié -> 401", async () => { __config({}); __reset(); const r = await POST(reqPost({ action: "submit_depense" }, {})); assert.equal(r.status, 401); });

// ---- Soumission ----
test("commercial SANS create:depenses -> submit refusé 403", async () => {
  __config(READER_ONLY); __reset();
  const r = await POST(reqPost({ action: "submit_depense", categorie_soumission: "intervention", montant: 5000 }));
  assert.equal(r.status, 403);
});
test("commercial habilité -> submit PAS 403", async () => {
  __config(SUBMITTER); __reset();
  const r = await POST(reqPost({ action: "submit_depense", categorie_soumission: "intervention", montant: 5000 }));
  assert.notEqual(r.status, 403); assert.notEqual(r.status, 401);
});
test("submit : catégorie de soumission invalide -> 400", async () => {
  __config(SUBMITTER); __reset();
  const r = await POST(reqPost({ action: "submit_depense", categorie_soumission: "marges", montant: 5000 }));
  assert.equal(r.status, 400);
});

// ---- Lecture de ses dépenses ----
test("get_mes_depenses : commercial avec read:depenses -> PAS 403", async () => {
  __config(SUBMITTER); __reset(); const r = await GET(reqGet("get_mes_depenses")); assert.notEqual(r.status, 403); assert.notEqual(r.status, 401);
});
test("get_mes_depenses : commercial SANS read:depenses -> 403", async () => {
  __config(READER_ONLY); __reset(); const r = await GET(reqGet("get_mes_depenses")); assert.equal(r.status, 403);
});

// ---- Validation réservée au DG ----
test("decider_depense : commercial habilité -> 403 (validation DG)", async () => {
  __config(SUBMITTER); __reset();
  const r = await POST(reqPost({ action: "decider_depense", id: "s1", decision: "valider" }));
  assert.equal(r.status, 403);
});
test("decider_depense : lecture -> 403", async () => {
  __config(LECTURE); __reset();
  const r = await POST(reqPost({ action: "decider_depense", id: "s1", decision: "valider" }));
  assert.equal(r.status, 403);
});
test("decider_depense : admin -> PAS 403", async () => {
  __config(ADMIN); __reset();
  const r = await POST(reqPost({ action: "decider_depense", id: "s1", decision: "valider" }));
  assert.notEqual(r.status, 403); assert.notEqual(r.status, 401);
});
test("get_depenses_a_valider : commercial -> 403 ; admin -> PAS 403", async () => {
  __config(SUBMITTER); __reset(); assert.equal((await GET(reqGet("get_depenses_a_valider"))).status, 403);
  __config(ADMIN); __reset(); const r = await GET(reqGet("get_depenses_a_valider")); assert.notEqual(r.status, 403); assert.notEqual(r.status, 401);
});

// ---- Correction : exige update:depenses ----
test("update_ma_depense : commercial sans update:depenses -> 403", async () => {
  __config({ role: "commercial", permissions: { "create:depenses": true }, db: {} }); __reset();
  const r = await POST(reqPost({ action: "update_ma_depense", id: "s1" }));
  assert.equal(r.status, 403);
});
