#!/usr/bin/env bash
# =============================================================================
# DRILL DE RESTAURATION (test de reprise après sinistre) — ENVIRONNEMENT ISOLÉ
# =============================================================================
# Déchiffre une vraie sauvegarde B2, vérifie les empreintes, restaure la base
# dans une cible ISOLÉE, vérifie les données, extrait les objets Storage.
#
# Validé réellement le 2026-12-03 sur la sauvegarde du 2026-12-02 (clients 58,
# devis 58, prospects 139, attestations 3, admin_acces 2 ; Storage 301 objets).
#
# DEUX MODES d'accès à la sauvegarde :
#   A) LOCAL_BACKUP_DIR=<dir>  -> les fichiers (db-*.dump.age, storage-*.tar.zst.age,
#      SHA256SUMS, manifest.json) sont DÉJÀ présents (ex. récupérés via un workflow
#      GitHub Actions temporaire qui lit B2 avec les secrets, sans exposer de clé).
#   B) sinon rclone depuis B2 (remote 'backup:' configuré avec les clés B2).
#
# NE JAMAIS pointer TARGET_DB_URL vers la production : le script REFUSE l'hôte prod.
#
# Prérequis : age (+ clé privée ~/gse-backup-age.key), zstd, postgresql-client,
#             psql ; en mode B) : rclone + remote B2. Base cible ISOLÉE
#             (ex. `supabase start` local -> 127.0.0.1:54422).
#
# Usage (mode A, recommandé, aucun secret B2 en local) :
#   LOCAL_BACKUP_DIR=./drill-artifact \
#   TARGET_DB_URL="postgresql://postgres:postgres@127.0.0.1:54422/postgres" \
#   bash scripts/restore-drill.sh
# =============================================================================
set -Eeuo pipefail
REMOTE="${BACKUP_REMOTE:-backup:gse-crm-backups}"
AGE_KEY="${AGE_KEY:-$HOME/gse-backup-age.key}"
TARGET_DB_URL="${TARGET_DB_URL:?base cible ISOLÉE requise (jamais la prod)}"
LOCAL_BACKUP_DIR="${LOCAL_BACKUP_DIR:-}"

# Garde-fou anti-prod.
case "$TARGET_DB_URL" in
  *supabase.co*|*pooler.supabase.com*) echo "REFUS: cible non locale/prod. Drill uniquement sur base isolée."; exit 3;;
esac
for t in age zstd pg_restore psql; do command -v "$t" >/dev/null || { echo "Prérequis manquant: $t"; exit 2; }; done
[ -f "$AGE_KEY" ] || { echo "Clé age introuvable: $AGE_KEY"; exit 2; }

WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
if [ -n "$LOCAL_BACKUP_DIR" ]; then
  echo "== 1/7 mode LOCAL_BACKUP_DIR : $LOCAL_BACKUP_DIR =="
  cp "$LOCAL_BACKUP_DIR"/*.age "$LOCAL_BACKUP_DIR"/SHA256SUMS "$LOCAL_BACKUP_DIR"/manifest.json "$WORK"/
else
  command -v rclone >/dev/null || { echo "rclone requis en mode B2"; exit 2; }
  echo "== 1/7 dernier jour sur B2 =="; DAY="$(rclone lsf "$REMOTE" --dirs-only | sed 's#/##' | sort | tail -1)"; echo "  jour: $DAY"
  echo "== 2/7 téléchargement (lecture seule) =="
  rclone copy "$REMOTE/$DAY" "$WORK" --include "*.age" --include "SHA256SUMS" --include "manifest.json"
fi
cat "$WORK/manifest.json"; echo
echo "== 3/7 déchiffrement age =="
for f in "$WORK"/*.age; do age -d -i "$AGE_KEY" -o "${f%.age}" "$f"; done
echo "== 4/7 vérification SHA-256 =="
( cd "$WORK" && shasum -a 256 -c SHA256SUMS ) && echo "  intégrité OK"
echo "== 5/7 restauration PostgreSQL (schéma public puis données) =="
DUMP="$(ls "$WORK"/db-*.dump | head -1)"
# Schéma d'abord (tables, contraintes), SANS les données.
pg_restore --schema=public --schema-only --no-owner --no-privileges --clean --if-exists -d "$TARGET_DB_URL" "$DUMP" 2>/dev/null || true
# Données ensuite, FK désactivées le temps du chargement (dépendance inter-schéma
# clients.user_id -> auth.users, non restaurée en mode public-seul).
pg_restore --data-only --schema=public --no-owner --no-privileges -f - "$DUMP" \
  | ( echo "SET session_replication_role=replica; begin;"; cat; echo "commit;" ) \
  | psql "$TARGET_DB_URL" -q -v ON_ERROR_STOP=0 >/dev/null
echo "  restauration terminée"
echo "== 6/7 CONTRÔLES POST-RESTAURATION =="
echo "  Volumes (tables critiques) :"
psql "$TARGET_DB_URL" -t -c "select 'clients',count(*) from public.clients
 union all select 'devis',count(*) from public.devis
 union all select 'attestations',count(*) from public.attestations
 union all select 'paiements',count(*) from public.paiements
 union all select 'prospects',count(*) from public.prospects
 union all select 'admin_acces',count(*) from public.admin_acces order by 1;"
echo "  Intégrité référentielle : audit de TOUTES les FK (replica a désactivé l'enforcement"
echo "  PENDANT le COPY uniquement ; ce contrôle garantit l'intégrité APRÈS chargement)."
echo "  Attendu : 0 orphelin intra-public. Les FK vers auth.* sont non résolues si auth"
echo "  n'a pas été restauré (mode public-seul) — ce n'est PAS une anomalie des données public."
psql "$TARGET_DB_URL" -v ON_ERROR_STOP=1 <<'SQL'
do $$
declare r record; n bigint; total int:=0; bad_pub int:=0; bad_auth int:=0;
begin
  for r in
    select con.conname, c.relname child, a.attname childcol,
           pn.nspname parentns, pc.relname parent, af.attname parentcol
    from pg_constraint con
    join pg_class c on c.oid=con.conrelid
    join pg_namespace cn on cn.oid=c.relnamespace and cn.nspname='public'
    join pg_class pc on pc.oid=con.confrelid
    join pg_namespace pn on pn.oid=pc.relnamespace
    join unnest(con.conkey) with ordinality ck(attnum,ord) on true
    join unnest(con.confkey) with ordinality fk(attnum,ord) on fk.ord=ck.ord
    join pg_attribute a on a.attrelid=con.conrelid and a.attnum=ck.attnum
    join pg_attribute af on af.attrelid=con.confrelid and af.attnum=fk.attnum
    where con.contype='f'
  loop
    total:=total+1;
    execute format('select count(*) from public.%I ch where ch.%I is not null and not exists (select 1 from %I.%I pa where pa.%I=ch.%I)',
      r.child,r.childcol,r.parentns,r.parent,r.parentcol,r.childcol) into n;
    if n>0 then
      if r.parentns='auth' then bad_auth:=bad_auth+1; raise notice '[auth, attendu] %.% -> auth.% : % non resolus', r.child,r.childcol,r.parent,n;
      else bad_pub:=bad_pub+1; raise warning '[PUBLIC ANOMALIE] %.% -> %.% : % orphelins', r.child,r.childcol,r.parent,r.parentcol,n; end if;
    end if;
  end loop;
  raise notice 'FK verifiees: % | orphelins intra-public: % | FK auth non resolues (mode public-seul): %', total,bad_pub,bad_auth;
  if bad_pub>0 then raise exception 'ECHEC integrite: % FK intra-public avec orphelins', bad_pub; end if;
end $$;
SQL
echo "  Numérotation (prochains numéros, sans collision) :"
psql "$TARGET_DB_URL" -t -c "select '  devis -> '||public.generate_devis_numero(); select '  attestation -> '||public.generate_attestation_numero();"
echo "== 7/7 Storage (extraction + comptage) =="
STOR="$(ls "$WORK"/storage-*.tar.zst | head -1)"
mkdir -p "$WORK/stor"; zstd -dq -c "$STOR" | tar -C "$WORK/stor" -xf -
echo "  objets Storage: $(find "$WORK/stor" -type f | wc -l | xargs)"
echo
echo "DRILL TERMINÉ. Comparer les comptages au manifeste et à la prod (lecture seule)."
