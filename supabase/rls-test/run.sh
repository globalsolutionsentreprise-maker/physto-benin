#!/usr/bin/env bash
# Recette RLS DIRECTE (hors mocks) : cluster Postgres jetable reproduisant la sémantique
# Supabase (rôles anon/authenticated/service_role + auth.jwt() lisant request.jwt.claims).
# Teste les politiques SELECT par permission (fonction peut_lire) comme le ferait une
# requête directe PostgREST en rôle authenticated. N'ACCÈDE JAMAIS à la prod.
#   Usage : bash supabase/rls-test/run.sh
set -u
SP="$(cd "$(dirname "$0")" && pwd)"
TMP="$(mktemp -d)"; PGDATA="$TMP/pgdata"; PORT=55433
BIN="$(dirname "$(command -v pg_ctl 2>/dev/null || echo /opt/homebrew/opt/postgresql@18/bin/pg_ctl)")"
[ -x "$BIN/initdb" ] || { echo "Postgres introuvable (initdb). Installez postgresql@18."; exit 2; }

mkdir -p "$PGDATA"
"$BIN/initdb" -D "$PGDATA" -U postgres --auth=trust >/dev/null 2>&1
"$BIN/pg_ctl" -D "$PGDATA" -o "-p $PORT -k $TMP -c listen_addresses=''" -l "$TMP/pg.log" -w start >/dev/null 2>&1 \
  || { echo "pg start FAIL"; cat "$TMP/pg.log"; rm -rf "$TMP"; exit 2; }
DB="postgresql://postgres@/postgres?host=$TMP&port=$PORT"
cleanup() { "$BIN/pg_ctl" -D "$PGDATA" -m immediate stop >/dev/null 2>&1; rm -rf "$TMP"; }
trap cleanup EXIT

psql "$DB" -v ON_ERROR_STOP=1 -q -f "$SP/setup.sql" || { echo "setup FAIL"; exit 2; }

FAILS=0
rows()      { psql "$DB" -tAXq -c "set role authenticated; select set_config('request.jwt.claims','{\"email\":\"$1\"}',false); select count(*) from public.$2;" 2>/dev/null | tail -1; }
rows_role() { psql "$DB" -tAXq -c "set role $1; select set_config('request.jwt.claims','${3:-{}}',false); select count(*) from public.$2;" 2>/dev/null | tail -1; }
# Écritures : transactionnelles (begin/rollback) pour que chaque test reste indépendant.
wr()        { psql "$DB" -v ON_ERROR_STOP=1 -tAXq -c "begin; set role authenticated; select set_config('request.jwt.claims','{\"email\":\"$1\"}',false); $2; rollback;" >/dev/null 2>&1 && echo OK || echo DENIED; }
upd()       { psql "$DB" -tAXq -c "begin; set role authenticated; select set_config('request.jwt.claims','{\"email\":\"$1\"}',false); with x as ($2 returning 1) select count(*) from x; rollback;" 2>/dev/null | tail -1; }
# SELECT d'une colonne précise : OK si le privilège colonne l'autorise, DENIED sinon.
selcol()    { psql "$DB" -v ON_ERROR_STOP=1 -tAXq -c "set role $1; select set_config('request.jwt.claims','{\"email\":\"$2\"}',false); select $3 from public.interventions limit 1;" >/dev/null 2>&1 && echo OK || echo DENIED; }
assert()    { if [ "$2" = "$3" ]; then echo "PASS  $1 => $3"; else echo "FAIL  $1 attendu=$2 obtenu=$3"; FAILS=$((FAILS+1)); fi; }

echo "── Lecture par profil ──"
assert "admin lit clients"                          2 "$(rows admin@x clients)"
assert "admin lit depenses_globales"                1 "$(rows admin@x depenses_globales)"
assert "lecture lit clients"                        2 "$(rows lecture@x clients)"
assert "lecture lit depenses_globales"              1 "$(rows lecture@x depenses_globales)"
assert "fabrice lit clients"                        2 "$(rows fabrice@x clients)"
assert "fabrice lit devis"                          2 "$(rows fabrice@x devis)"
assert "fabrice lit interventions"                  1 "$(rows fabrice@x interventions)"
assert "fabrice lit personnel"                      1 "$(rows fabrice@x personnel)"
assert "fabrice lit certificats"                    1 "$(rows fabrice@x certificats)"
assert "fabrice lit rapports_visite"                1 "$(rows fabrice@x rapports_visite)"
assert "fabrice NE lit PAS depenses_globales"       0 "$(rows fabrice@x depenses_globales)"
assert "fabrice NE lit PAS depenses_devis"          0 "$(rows fabrice@x depenses_devis)"

echo "── Montants d'intervention : colonnes financières protégées ──"
assert "fabrice lit colonne opérationnelle (statut)"       OK     "$(selcol authenticated fabrice@x statut)"
assert "fabrice NE lit PAS montant_du (colonne finances)"  DENIED "$(selcol authenticated fabrice@x montant_du)"
assert "fabrice NE lit PAS montant_prestataire"            DENIED "$(selcol authenticated fabrice@x montant_prestataire)"
assert "admin NE lit PAS montant_du en direct (via API seulement)" DENIED "$(selcol authenticated admin@x montant_du)"
assert "service_role lit montant_du (bypass, pour API finances)"   OK     "$(selcol service_role x montant_du)"

echo "── Déni par défaut / granularité ──"
assert "commercial nu NE lit PAS clients"           0 "$(rows bare@x clients)"
assert "commercial nu NE lit PAS contrats"          0 "$(rows bare@x contrats)"
assert "finance lit depenses_globales"              1 "$(rows finance@x depenses_globales)"
assert "finance NE lit PAS clients (perm distincte)" 0 "$(rows finance@x clients)"
assert "commercial inactif NE lit PAS clients"      0 "$(rows inactif@x clients)"

echo "── Rôles base ──"
assert "anon NE lit PAS clients"                    0 "$(rows_role anon clients)"
assert "service_role lit depenses (bypass)"         1 "$(rows_role service_role depenses_globales)"

echo "── Écritures commerciales interdites ──"
assert "fabrice INSERT clients refusé"  DENIED "$(wr fabrice@x "insert into public.clients(nom) values ('X')")"
assert "fabrice UPDATE clients 0 ligne"      0 "$(upd fabrice@x "update public.clients set nom='Z'")"
assert "fabrice DELETE clients 0 ligne"      0 "$(upd fabrice@x "delete from public.clients")"
assert "admin INSERT clients autorisé"      OK "$(wr admin@x "insert into public.clients(nom) values ('Y')")"

echo "── Résiduel stock (is_active_admin) ──"
assert "fabrice lit stock (résiduel)"               1 "$(rows fabrice@x stock_produits)"
assert "commercial nu lit stock (résiduel actif)"   1 "$(rows bare@x stock_produits)"

echo "── Révocation / octroi immédiats ──"
psql "$DB" -q -c "update public.admin_acces set permissions = permissions || '{\"read:finances\":true}'::jsonb where email='fabrice@x'" >/dev/null
assert "octroi read:finances => fabrice lit depenses"        1 "$(rows fabrice@x depenses_globales)"
psql "$DB" -q -c "update public.admin_acces set permissions = permissions - 'read:clients' where email='fabrice@x'" >/dev/null
assert "retrait read:clients => fabrice NE lit plus clients" 0 "$(rows fabrice@x clients)"

echo "── Circuit de soumission des dépenses (workflow DG) ──"
assert "soumetteur voit SES soumissions (3)"           3 "$(rows soum@x depenses_soumissions)"
assert "admin voit toutes les soumissions (6)"         6 "$(rows admin@x depenses_soumissions)"
assert "commercial sans create:depenses NE peut PAS soumettre" DENIED "$(wr bare@x "insert into public.depenses_soumissions(statut,soumis_par,montant) values ('soumise','bare@x',100)")"
assert "soumetteur crée SA soumission"                OK "$(wr soum@x "insert into public.depenses_soumissions(statut,soumis_par,montant) values ('soumise','soum@x',100)")"
assert "soumetteur NE peut PAS soumettre au nom d'autrui" DENIED "$(wr soum@x "insert into public.depenses_soumissions(statut,soumis_par,montant) values ('soumise','autre@x',100)")"
assert "soumetteur re-soumet une dépense à corriger"   1 "$(upd soum@x "update public.depenses_soumissions set statut='soumise' where soumis_par='soum@x' and statut='a_corriger'")"
assert "soumetteur NE peut PAS s'auto-valider"    DENIED "$(wr soum@x "update public.depenses_soumissions set statut='validee' where soumis_par='soum@x' and statut='a_corriger'")"
assert "soumetteur NE touche PAS une dépense en attente" 0 "$(upd soum@x "update public.depenses_soumissions set montant=1 where soumis_par='soum@x' and statut='soumise'")"
assert "soumetteur NE modifie PAS une dépense validée"   0 "$(upd soum@x "update public.depenses_soumissions set montant=1 where soumis_par='soum@x' and statut='validee'")"
assert "soumetteur NE supprime PAS (0 ligne)"            0 "$(upd soum@x "delete from public.depenses_soumissions where soumis_par='soum@x' and statut='a_corriger'")"
assert "DG valide une dépense en attente"                1 "$(upd admin@x "update public.depenses_soumissions set statut='validee' where statut='soumise' and soumis_par='soum@x'")"
assert "DG peut supprimer"                               1 "$(upd admin@x "delete from public.depenses_soumissions where soumis_par='autre@x'")"

echo "── Validation atomique : une seule écriture, idempotence, rollback sur échec ──"
ID_OK=$(psql "$DB" -tAXq -c "select id from public.depenses_soumissions where montant=12345")
ID_FAIL=$(psql "$DB" -tAXq -c "select id from public.depenses_soumissions where montant=66666")
psql "$DB" -q -c "select public.valider_depense_soumission('$ID_OK','admin@x')" >/dev/null 2>&1
assert "validation => statut validee"                 validee "$(psql "$DB" -tAXq -c "select statut from public.depenses_soumissions where id='$ID_OK'")"
assert "validation => 1 écriture comptable"                 1 "$(psql "$DB" -tAXq -c "select count(*) from public.depenses_globales where montant=12345")"
assert "validation => depense_id renseigné"            t "$(psql "$DB" -tAXq -c "select (depense_id is not null) from public.depenses_soumissions where id='$ID_OK'")"
psql "$DB" -q -c "select public.valider_depense_soumission('$ID_OK','admin@x')" >/dev/null 2>&1
assert "2e appel (double-clic) => TOUJOURS 1 écriture"      1 "$(psql "$DB" -tAXq -c "select count(*) from public.depenses_globales where montant=12345")"
psql "$DB" -q -c "select public.valider_depense_soumission('$ID_FAIL','admin@x')" >/dev/null 2>&1
assert "échec comptable => soumission reste soumise"  soumise "$(psql "$DB" -tAXq -c "select statut from public.depenses_soumissions where id='$ID_FAIL'")"
assert "échec comptable => AUCUNE écriture (rollback)"      0 "$(psql "$DB" -tAXq -c "select count(*) from public.depenses_globales where montant=66666")"
assert "valider : EXECUTE refusé à authenticated (anti auto-validation)" f "$(psql "$DB" -tAXq -c "select has_function_privilege('authenticated','public.valider_depense_soumission(uuid,text)','EXECUTE')")"
assert "valider : EXECUTE accordé à service_role"           t "$(psql "$DB" -tAXq -c "select has_function_privilege('service_role','public.valider_depense_soumission(uuid,text)','EXECUTE')")"

echo "── Suivi boîtes d'appâtage (RLS par capacité) ──"
assert "tech appatage lit les suivis (read:appatage)"       2 "$(rows appat@x appatage_suivis)"
assert "commercial nu NE lit PAS les suivis"                0 "$(rows bare@x appatage_suivis)"
assert "admin lit les suivis"                               2 "$(rows admin@x appatage_suivis)"
assert "tech appatage crée un suivi (create:appatage)"     OK "$(wr appat@x "insert into public.appatage_suivis(statut,nb_boites) values ('en_cours',4)")"
assert "commercial nu NE peut PAS créer un suivi"      DENIED "$(wr bare@x "insert into public.appatage_suivis(statut,nb_boites) values ('en_cours',4)")"
assert "tech appatage modifie un suivi"                     2 "$(upd appat@x "update public.appatage_suivis set nb_boites=9")"
assert "commercial nu NE modifie PAS (0 ligne)"             0 "$(upd bare@x "update public.appatage_suivis set nb_boites=9")"
assert "tech appatage NE supprime PAS (0 ligne)"            0 "$(upd appat@x "delete from public.appatage_suivis")"
assert "DG peut supprimer un suivi"                         2 "$(upd admin@x "delete from public.appatage_suivis")"

echo "────────────────────────────"
if [ "$FAILS" -eq 0 ]; then echo "RLS DIRECT TESTS: TOUS PASSÉS"; else echo "RLS DIRECT TESTS: $FAILS ÉCHEC(S)"; fi
exit $FAILS
