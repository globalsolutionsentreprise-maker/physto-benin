// Tests de /api/client-acces — runner natif `node --test`, 100% hors ligne.
// Vérifie : garde admin strict, liste/statuts, création d'accès (lien vs recréation),
// invitation, désactivation/réactivation par ban, et NON-suppression des données.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { __config, __log } from "./supabase-mock.mjs";

register("./loader.mjs", import.meta.url);

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-mock";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-mock";
process.env.NEXT_PUBLIC_SITE_URL = "https://www.phyto-benin.com";
process.env.RESEND_API_KEY = "resend-mock";
process.env.__TEST_ADMIN_OK = "1";

const { POST } = await import(new URL("../route.js", import.meta.url).href);

let mails = [];
globalThis.fetch = async (url, opts) => {
  mails.push({ url, body: JSON.parse(opts?.body || "{}") });
  return { ok: true, json: async () => ({ id: "mail-mock" }) };
};

function call(payload) {
  return POST(new Request("https://site/api/client-acces", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer x" },
    body: JSON.stringify(payload),
  }));
}
const body = async (res) => { try { return await res.json(); } catch { return null; } };

// 0 — Garde : un non-admin (lecture/commercial/anonyme) est refusé.
test("0. non-admin → 401", async () => {
  process.env.__TEST_ADMIN_OK = "0";
  __config({});
  const res = await call({ action: "list" });
  assert.equal(res.status, 401);
  process.env.__TEST_ADMIN_OK = "1";
});

// 1 — Liste : fusion clients + statut auth (créé / jamais connecté / banni).
test("1. list → statuts corrects", async () => {
  __config({
    clientsList: [
      { id: "c1", nom: "Doe", prenom: "Jane", entreprise: "Acme", email: "jane@acme.bj", user_id: "u1", created_at: "2026-01-01" },
      { id: "c2", nom: "Sans", prenom: "Compte", entreprise: null, email: "x@y.bj", user_id: null, created_at: "2026-02-01" },
      { id: "c3", nom: "Banni", prenom: "Bob", entreprise: null, email: "bob@z.bj", user_id: "u3", created_at: "2026-03-01" },
    ],
    authUsers: [
      { id: "u1", email: "jane@acme.bj", created_at: "2026-01-02", email_confirmed_at: "2026-01-02", last_sign_in_at: "2026-05-01", banned_until: null },
      { id: "u3", email: "bob@z.bj", created_at: "2026-03-02", email_confirmed_at: null, last_sign_in_at: null, banned_until: "2099-01-01" },
    ],
  });
  const b = await body(await call({ action: "list" }));
  const by = Object.fromEntries(b.clients.map((c) => [c.id, c]));
  assert.equal(by.c1.compte_cree, true);
  assert.equal(by.c1.derniere_connexion, "2026-05-01");
  assert.equal(by.c1.banni, false);
  assert.equal(by.c2.compte_cree, false);
  assert.equal(by.c3.compte_cree, true);
  assert.equal(by.c3.banni, true);
  assert.equal(by.c3.derniere_connexion, null);
});

// 2 — creer_acces sans e-mail → refus.
test("2. creer_acces sans e-mail → 400", async () => {
  __config({ client: { id: "c2", nom: "X", email: null, user_id: null } });
  const res = await call({ action: "creer_acces", client_id: "c2" });
  assert.equal(res.status, 400);
  assert.equal(__log().createUserCalls, 0);
});

// 3 — creer_acces, e-mail neuf → createUser + lien user_id + journal.
test("3. creer_acces (compte neuf) → createUser + update user_id + journal", async () => {
  __config({ client: { id: "c2", nom: "X", entreprise: "Boite", email: "neuf@a.bj", user_id: null }, authUsers: [], newAuthId: "u-neuf" });
  const b = await body(await call({ action: "creer_acces", client_id: "c2" }));
  assert.equal(b.ok, true);
  assert.equal(__log().createUserCalls, 1);
  const upd = __log().updates.find((u) => u.table === "clients");
  assert.equal(upd.obj.user_id, "u-neuf");
  assert.ok(__log().inserts.some((i) => i.table === "admin_journal"));
});

// 4 — creer_acces, compte Auth déjà existant par e-mail → LIE, ne recrée pas.
test("4. creer_acces (compte existant) → lie sans recréer", async () => {
  __config({ client: { id: "c2", nom: "X", email: "exist@a.bj", user_id: null }, authUsers: [{ id: "u-exist", email: "exist@a.bj" }] });
  const b = await body(await call({ action: "creer_acces", client_id: "c2" }));
  assert.equal(b.ok, true);
  assert.equal(__log().createUserCalls, 0);
  assert.equal(__log().updates.find((u) => u.table === "clients").obj.user_id, "u-exist");
});

// 4b — creer_acces, e-mail déjà rattaché à un AUTRE client → message clair (409).
test("4b. creer_acces, e-mail déjà pris par un autre client → 409 + aucun rattachement", async () => {
  __config({ client: { id: "c2", nom: "X", email: "exist@a.bj", user_id: null }, authUsers: [{ id: "u-exist", email: "exist@a.bj" }], autreClient: { id: "cAutre" } });
  const res = await call({ action: "creer_acces", client_id: "c2" });
  assert.equal(res.status, 409);
  assert.equal(__log().updates.filter((u) => u.table === "clients").length, 0);
});

// 5 — creer_acces alors qu'un accès existe déjà → refus.
test("5. creer_acces si user_id déjà présent → 400", async () => {
  __config({ client: { id: "c1", nom: "X", email: "jane@acme.bj", user_id: "u1" } });
  const res = await call({ action: "creer_acces", client_id: "c1" });
  assert.equal(res.status, 400);
  assert.equal(__log().createUserCalls, 0);
});

// 6 — inviter : sans accès → refus ; avec accès → generateLink + e-mail.
test("6. inviter sans accès → 400 ; avec accès → lien + e-mail", async () => {
  __config({ client: { id: "c2", nom: "X", email: "x@a.bj", user_id: null } });
  assert.equal((await call({ action: "inviter", client_id: "c2" })).status, 400);

  __config({ client: { id: "c1", nom: "X", entreprise: "Acme", email: "jane@acme.bj", user_id: "u1" } });
  mails = [];
  const b = await body(await call({ action: "inviter", client_id: "c1" }));
  assert.equal(b.ok, true);
  assert.equal(b.emailEnvoye, true);
  assert.ok(b.activationLink.includes("/espace-client/reset-password?token_hash=HASH123&type=recovery"));
  assert.equal(mails.length, 1);
});

// 7 — désactiver : ban réversible, AUCUNE donnée supprimée ni modifiée.
test("7. desactiver → ban 876000h, aucune écriture sur clients", async () => {
  __config({ client: { id: "c1", nom: "X", entreprise: "Acme", email: "jane@acme.bj", user_id: "u1" } });
  const b = await body(await call({ action: "desactiver", client_id: "c1" }));
  assert.equal(b.ok, true);
  assert.equal(__log().bans[0].id, "u1");
  assert.equal(__log().bans[0].ban_duration, "876000h");
  // Préservation des données : pas de update/delete sur la table clients.
  assert.equal(__log().updates.filter((u) => u.table === "clients").length, 0);
});

// 8 — réactiver → lève le ban.
test("8. reactiver → ban_duration none", async () => {
  __config({ client: { id: "c1", nom: "X", email: "jane@acme.bj", user_id: "u1" } });
  const b = await body(await call({ action: "reactiver", client_id: "c1" }));
  assert.equal(b.ok, true);
  assert.equal(__log().bans[0].ban_duration, "none");
});

// 9 — désactiver sans compte → refus propre.
test("9. desactiver sans compte → 400", async () => {
  __config({ client: { id: "c2", nom: "X", email: "x@a.bj", user_id: null } });
  assert.equal((await call({ action: "desactiver", client_id: "c2" })).status, 400);
});

// 10 — action inconnue → 400.
test("10. action inconnue → 400", async () => {
  __config({});
  assert.equal((await call({ action: "n_importe_quoi" })).status, 400);
});
