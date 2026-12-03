# Runbook — Reconstruction du schéma & Reprise après sinistre (DR)

CRM GSE Phyto-Bénin · Supabase (projet prod `ijgjdtfaimamcrrnyrvk`)
Dernière validation : 2026-12-03 (reconstruction testée sur base vierge isolée, 0 écart structurel).

---

## 0. Trois choses DISTINCTES à ne pas confondre

| | Quoi | Source | Outil |
|---|---|---|---|
| **A. Schéma** | Structure (tables, fonctions, triggers, RLS, index, contraintes) | `supabase/migrations/00000000000000_baseline_schema_complet.sql` (dépôt) | `supabase db reset` / `psql` |
| **B. Données** | Lignes des tables + comptes `auth.users` | Backup chiffré quotidien sur Backblaze B2 | `pg_restore` / `psql` |
| **C. Fichiers** | Objets Supabase **Storage** (~301 fichiers) | Backup quotidien (API service_role) sur B2 | script de restauration Storage |

Une reprise complète après sinistre = **A puis B puis C**.

---

## 1. Reconstruire le SCHÉMA (depuis le dépôt)

La base est **entièrement reconstructible depuis Git**. Le socle est la **baseline** ; les 77 migrations historiques sont dans `supabase/migrations_archive/` (conservées, jamais rejouées).

```bash
# base locale vierge
supabase init           # si pas déjà fait
supabase start
supabase db reset       # applique UNIQUEMENT la baseline -> 34 tables, 11 fonctions, 68 policies...
```

Sur un **nouveau projet Supabase** (cloud), appliquer la baseline via le SQL Editor (coller le contenu de la baseline) ou `psql "<DB_URL>" -f supabase/migrations/00000000000000_baseline_schema_complet.sql`.
Les schémas `auth`, `storage`, `extensions`, `vault` et les extensions `pg_net`/`pg_graphql` **préexistent** sur tout projet Supabase (écart toléré, non applicatif).

Vérifier la reconstruction : `bash scripts/db-verify.sh "<DB_URL>"` (compte objets + numérotation + rôles + diff).

> ⚠️ Ne JAMAIS pousser la baseline vers la prod existante (`supabase db push`) : l'historique prod contient déjà les 77 migrations. La baseline sert à repartir d'une base **vierge**. Aligner un jour l'historique prod ↔ dépôt = `supabase migration repair` (métadonnée seulement), à faire sous validation explicite.

## 2. Restaurer les DONNÉES (depuis le backup B2)

Backup = repo privé `globalsolutionsentreprise-maker/gse-crm-backup` (GitHub Actions quotidien) :
`pg_dump` (PostgreSQL 17) + Storage (API service_role) → compressé **zstd** → chiffré **age** → poussé sur **Backblaze B2** (`s3.eu-central-003.backblazeb2.com`).

**Clé de déchiffrement** : `~/gse-backup-age.key` (privée, NE PAS committer).
**Accès B2** : secrets `B2_KEY_ID` / `B2_APPLICATION_KEY` (dans le repo backup ; le DG les possède).

**Layout B2 réel** : `backup:gse-crm-backups/<AAAA-MM-JJ>/` contient
`db-<stamp>.dump.age` (pg_dump `--format=custom --compress=9`, chiffré age),
`storage-<stamp>.tar.zst.age` (Storage, tar+zstd, chiffré), `SHA256SUMS`, `manifest.json`.
Rétention 30 jours.

```bash
# Drill/restauration automatisés -> scripts/restore-drill.sh (cible ISOLÉE obligatoire) :
AGE_KEY=~/gse-backup-age.key \
TARGET_DB_URL="postgresql://postgres:postgres@127.0.0.1:54422/postgres" \
bash scripts/restore-drill.sh
# (télécharge le dernier jour, déchiffre age, vérifie SHA-256, pg_restore schéma public,
#  compte clients/devis/attestations/prospects, extrait + compte les objets Storage)
```

`auth.users` (comptes, mots de passe chiffrés) sont dans le dump complet (base entière) → pour restaurer AUSSI les comptes, faire un `pg_restore` incluant le schéma `auth` sur un projet neuf (hors `--schema=public`).

## 3. Restaurer les FICHIERS (Storage)

Les objets Storage sont sauvegardés par le même job (via l'API service_role). Restauration : re-upload des objets dans les buckets du nouveau projet (script de restauration Storage du kit backup, côté repo `gse-crm-backup`).

## 4. Reprise après sinistre COMPLÈTE (ordre)

1. Créer un nouveau projet Supabase (auth/storage/extensions préexistent).
2. **Schéma** : appliquer la baseline (section 1).
3. **Données** : restaurer le dump déchiffré (section 2).
4. **Fichiers** : restaurer le Storage (section 3).
5. Repointer l'app : `NEXT_PUBLIC_SUPABASE_URL`, `*_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (Vercel + `.env.local`) vers le nouveau projet ; redéployer.
6. Vérifier : `scripts/db-verify.sh` + connexion admin + un flux CRM.

## 5. État du dispositif de sauvegarde (vérifié le 2026-12-03)

- ✅ Job quotidien **actif** et **en succès** (dernier : 2026-12-02 23:44 ; série continue depuis le 25/11).
- ✅ Secrets configurés : B2, SUPABASE_DB_URL, SERVICE_ROLE, AGE_RECIPIENTS.
- ✅ Clé de déchiffrement présente localement (`~/gse-backup-age.key`).
- ✅ **Drill de restauration exécuté avec SUCCÈS le 2026-12-03** (sauvegarde du **2026-12-02**) : déchiffrement age OK, SHA-256 OK, `pg_restore` OK (schéma baseline + données), **clients 58 · devis 58 · prospects 139 · attestations 3 · admin_acces 2 · paiements 0**, **0 devis orphelin**, **Storage 301 objets / 70 Mo**. Chaîne DR **certifiée de bout en bout** sur base isolée.
- **Accès B2 sans clé locale** : un workflow GitHub Actions **temporaire** (dans le repo backup) lit B2 avec ses secrets et publie la sauvegarde (déjà chiffrée) en **artifact** ; on la récupère en local (`gh run download`) puis `scripts/restore-drill.sh LOCAL_BACKUP_DIR=…`. La clé privée age ne quitte jamais le poste, les clés B2 ne quittent jamais GitHub.
- **Dépendance à connaître** : `clients.user_id` → `auth.users`. En restauration `public`-seul, charger les données avec `session_replication_role=replica` (FK désactivées le temps du COPY). Pour restaurer AUSSI les comptes, inclure le schéma `auth`.

## 6. Procédure de vérification (`scripts/db-verify.sh`)

Compte 34 tables / 11 fonctions / 68 policies / RLS / index / FK / séquences, teste la numérotation (devis/certificat/fiche/attestation), les 3 rôles, et diffe le schéma reconstruit avec un schéma de référence. Tout écart hors `pg_net`/`pg_graphql` = **échec**.

## 7. ⚠️ Divergence historique dépôt ↔ production (IMPORTANT)

Après l'adoption de la baseline, le dépôt n'a plus qu'**une** migration (`00000000000000`), alors que la **prod** garde ses **77** entrées dans `supabase_migrations`. C'est **voulu**. Conséquences, vérifiées le 2026-12-03 (CLI 2.109.1) :

- `supabase migration list` : `local` = baseline seule ; `remote` = les 77. Divergence visible et normale.
- `supabase db reset` (base LOCALE) : applique la baseline. ✅ C'est l'usage prévu.
- **`supabase db push` (vers la PROD) : REFUSE par défaut** avec *« Remote migration versions not found in local migrations directory »*. **Il n'applique donc PAS la baseline à la prod** : aucun risque de dégât accidentel. ✅

**Règle** : ne **jamais** forcer `db push`/`db pull` entre cette baseline et la prod.
**Réconciliation un jour** (facultative, pour réaligner les deux historiques), **métadonnée uniquement, aucune donnée ni schéma touché**, et **sous validation explicite** :
```bash
# marque les 77 comme "reverted" et la baseline comme "applied" DANS supabase_migrations (prod)
supabase migration repair --status reverted 20260507 20260511 ... 20261203120000
supabase migration repair --status applied 00000000000000
```
Tant que cette réconciliation n'est pas faite, la prod continue de fonctionner normalement (elle n'a pas besoin de la baseline : son schéma est déjà en place). La baseline sert la **reconstruction from-zero** (test, DR, nouvel environnement).
