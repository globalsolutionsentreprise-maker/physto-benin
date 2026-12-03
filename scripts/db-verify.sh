#!/usr/bin/env bash
# Vérifie une base reconstruite depuis la baseline.
# Usage: bash scripts/db-verify.sh "<DB_URL>" [schema_reference.sql]
#   DB_URL ex (local): postgresql://postgres:postgres@127.0.0.1:54422/postgres
set -euo pipefail
DB="${1:?DB_URL requis}"; REF="${2:-}"
echo "== Comptage des objets =="
psql "$DB" -t -c "
select 'tables      ' , count(*) from pg_tables where schemaname='public'
union all select 'fonctions   ', count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
union all select 'triggers    ', count(*) from pg_trigger where not tgisinternal
union all select 'policies    ', count(*) from pg_policies where schemaname='public'
union all select 'RLS tables  ', count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relrowsecurity
union all select 'FK          ', count(*) from pg_constraint where contype='f' and connamespace='public'::regnamespace
union all select 'CHECK       ', count(*) from pg_constraint where contype='c' and connamespace='public'::regnamespace
union all select 'sequences   ', count(*) from information_schema.sequences where sequence_schema='public';"
echo "   (attendu : tables=34, fonctions=11, policies=68, RLS=34, FK=28, sequences=2)"

echo "== Numérotation automatique =="
psql "$DB" -t -c "select 'devis       '||public.generate_devis_numero();
  select 'certificat  '||public.generate_certificat_numero('desinsectisation');
  select 'fiche       '||public.generate_fiche_numero();
  select 'attestation '||public.generate_attestation_numero();"

echo "== Contrainte de rôles (admin/lecture/commercial OK, autre refusé) =="
psql "$DB" -c "begin;
  insert into public.admin_acces(email,nom,role,actif) values ('v1@t.co','A','admin',true),('v2@t.co','L','lecture',true),('v3@t.co','C','commercial',true);
  rollback;" >/dev/null && echo "  3 rôles valides : OK"
if psql "$DB" -c "begin; insert into public.admin_acces(email,nom,role,actif) values ('v@t.co','X','superadmin',true); rollback;" 2>/dev/null; then
  echo "  /!\\ rôle invalide ACCEPTÉ = ECHEC"; else echo "  rôle invalide refusé : OK"; fi

if [ -n "$REF" ] && [ -f "$REF" ]; then
  echo "== Diff vs schéma de référence (hors extensions gérées) =="
  TMP=$(mktemp); supabase db dump --db-url "$DB" -f "$TMP" 2>/dev/null || supabase db dump --local -f "$TMP" 2>/dev/null
  d=$(diff "$REF" "$TMP" | grep -E "^[<>]" | grep -vE "^[<>]\s*$" | grep -viE "pg_net|pg_graphql" || true)
  if [ -z "$d" ]; then echo "  0 écart structurel (hors pg_net/pg_graphql) : OK"; else echo "  ECARTS:"; echo "$d"; fi
  rm -f "$TMP"
fi
