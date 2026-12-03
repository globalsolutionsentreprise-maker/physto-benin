#!/usr/bin/env bash
# =============================================================================
# DRILL DE RESTAURATION (test de reprise après sinistre) — ENVIRONNEMENT ISOLÉ
# =============================================================================
# Télécharge une vraie sauvegarde Backblaze B2, la déchiffre (age), vérifie les
# empreintes, restaure la base dans une cible ISOLÉE, vérifie les données, et
# extrait les objets Storage pour comptage.
#
# NE JAMAIS pointer TARGET_DB_URL vers la production : le script REFUSE l'hôte prod.
#
# Prérequis (machine du DG, aucun secret à coller dans un chat) :
#   - rclone installé + remote B2 'backup:' configuré (clés B2 = secrets du repo
#     gse-crm-backups ; voir ~/.config/rclone/rclone.conf, endpoint Backblaze S3).
#   - age installé + clé privée ~/gse-backup-age.key (déjà présente).
#   - zstd, tar, postgresql-client-17 (pg_restore, psql).
#   - une base cible ISOLÉE (ex. `supabase start` local -> port 54422).
#
# Usage :
#   AGE_KEY=~/gse-backup-age.key \
#   TARGET_DB_URL="postgresql://postgres:postgres@127.0.0.1:54422/postgres" \
#   bash scripts/restore-drill.sh
# =============================================================================
set -Eeuo pipefail
REMOTE="${BACKUP_REMOTE:-backup:gse-crm-backups}"
AGE_KEY="${AGE_KEY:-$HOME/gse-backup-age.key}"
TARGET_DB_URL="${TARGET_DB_URL:?base cible ISOLÉE requise (jamais la prod)}"

# Garde-fou anti-prod : refuse tout hôte Supabase distant.
case "$TARGET_DB_URL" in
  *supabase.co*|*pooler.supabase.com*) echo "REFUS: la cible ressemble à une base Supabase distante/prod. Drill uniquement sur base isolée."; exit 3;;
esac
for t in rclone age zstd pg_restore psql; do command -v "$t" >/dev/null || { echo "Prérequis manquant: $t"; exit 2; }; done
[ -f "$AGE_KEY" ] || { echo "Clé age introuvable: $AGE_KEY"; exit 2; }

WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
echo "== 1/7 dernier jour de sauvegarde sur B2 =="
DAY="$(rclone lsf "$REMOTE" --dirs-only | sed 's#/##' | sort | tail -1)"; echo "  jour: $DAY"
echo "== 2/7 téléchargement ($REMOTE/$DAY) =="
rclone copy "$REMOTE/$DAY" "$WORK" --include "*.age" --include "SHA256SUMS" --include "manifest.json"
cat "$WORK/manifest.json"; echo
echo "== 3/7 déchiffrement age =="
for f in "$WORK"/*.age; do age -d -i "$AGE_KEY" -o "${f%.age}" "$f"; done
echo "== 4/7 vérification des empreintes SHA-256 =="
( cd "$WORK" && shasum -a 256 -c SHA256SUMS ) && echo "  intégrité OK"
echo "== 5/7 restauration de la base (cible isolée) =="
DUMP="$(ls "$WORK"/db-*.dump | head -1)"
# Restaure uniquement le schéma applicatif public (évite les conflits auth/storage managés).
pg_restore --no-owner --no-privileges --schema=public --clean --if-exists -d "$TARGET_DB_URL" "$DUMP" 2>&1 | tail -5 || true
echo "== 6/7 vérification des DONNÉES restaurées =="
psql "$TARGET_DB_URL" -t -c "select 'clients',count(*) from public.clients
 union all select 'devis',count(*) from public.devis
 union all select 'attestations',count(*) from public.attestations
 union all select 'prospects',count(*) from public.prospects
 union all select 'admin_acces',count(*) from public.admin_acces;"
echo "== 7/7 objets Storage (extraction + comptage) =="
STOR="$(ls "$WORK"/storage-*.tar.zst | head -1)"
mkdir -p "$WORK/stor"; zstd -dq -c "$STOR" | tar -C "$WORK/stor" -xf -
echo "  fichiers Storage dans l'archive: $(find "$WORK/stor" -type f | wc -l | xargs)"
echo
echo "DRILL TERMINÉ. Comparer les comptages ci-dessus au manifeste et à la prod (lecture seule)."
