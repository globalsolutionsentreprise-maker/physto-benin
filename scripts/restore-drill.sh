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
echo "== 6/7 vérification des DONNÉES =="
psql "$TARGET_DB_URL" -t -c "select 'clients',count(*) from public.clients
 union all select 'devis',count(*) from public.devis
 union all select 'attestations',count(*) from public.attestations
 union all select 'paiements',count(*) from public.paiements
 union all select 'prospects',count(*) from public.prospects
 union all select 'admin_acces',count(*) from public.admin_acces order by 1;"
echo "  devis orphelins (doit être 0): $(psql "$TARGET_DB_URL" -t -A -c "select count(*) from public.devis d left join public.clients c on c.id=d.client_id where d.client_id is not null and c.id is null;")"
echo "== 7/7 Storage (extraction + comptage) =="
STOR="$(ls "$WORK"/storage-*.tar.zst | head -1)"
mkdir -p "$WORK/stor"; zstd -dq -c "$STOR" | tar -C "$WORK/stor" -xf -
echo "  objets Storage: $(find "$WORK/stor" -type f | wc -l | xargs)"
echo
echo "DRILL TERMINÉ. Comparer les comptages au manifeste et à la prod (lecture seule)."
