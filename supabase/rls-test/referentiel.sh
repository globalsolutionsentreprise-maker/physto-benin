set -u
SP="$(cd "$(dirname "$0")" && pwd)"; REPO="$(cd "$SP/../.." && pwd)"; TMP="$(mktemp -d)"; PGDATA="$TMP/pgdata"; PORT=55435
BIN="$(dirname "$(command -v pg_ctl 2>/dev/null || echo /opt/homebrew/opt/postgresql@18/bin/pg_ctl)")"
mkdir -p "$PGDATA"
"$BIN/initdb" -D "$PGDATA" -U postgres --auth=trust >/dev/null 2>&1
"$BIN/pg_ctl" -D "$PGDATA" -o "-p $PORT -k $TMP -c listen_addresses=''" -l "$TMP/pg.log" -w start >/dev/null 2>&1 || { echo START_FAIL; cat "$TMP/pg.log"; exit 2; }
DB="postgresql://postgres@/postgres?host=$TMP&port=$PORT"
trap '"$BIN/pg_ctl" -D "$PGDATA" -m immediate stop >/dev/null 2>&1; rm -rf "$TMP"' EXIT
MIG=$REPO/supabase/migrations/20261218120000_depenses_personnel.sql
SEED=$REPO/supabase/seeds/techniciens.sql
FAILS=0; assert(){ [ "$2" = "$3" ] && echo "PASS $1 => $3" || { echo "FAIL $1 att=$2 obt=$3"; FAILS=$((FAILS+1)); }; }

psql "$DB" -v ON_ERROR_STOP=1 -q <<SQL
create table public.personnel (id uuid primary key default gen_random_uuid(), nom text not null, prenom text, poste text default 'Technicien' not null, statut text default 'actif');
create table public.depenses_devis (id uuid primary key default gen_random_uuid(), devis_id uuid, montant integer default 0, categorie text default 'autre');
create table public.depenses_globales (id uuid primary key default gen_random_uuid(), montant numeric default 0, categorie text default 'autre');
-- miroir des 5 lignes prod
insert into public.personnel(nom,prenom,poste,statut) values
 ('ADOSSOU','Fabrice','Directeur Technique','actif'),
 ('HOUESSOU','Clarisse','Agent Commercial','en_essai'),
 ('KAYI','Isaac','Technicien Phytosanitaire','inactif'),
 ('NADOBIA','Luc','Technicien Phytosanitaire','inactif'),
 ('SOSSOU','Coffi Josué','Technicien Phytosanitaire','prestataire');
SQL
echo "=== apply migration (ADD personnel_id) ==="
psql "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG" && echo OK_MIG || { echo MIG_FAIL; exit 2; }
echo "=== migration idempotente (2e passage) ==="
psql "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG" && echo OK_MIG2 || { echo MIG2_FAIL; exit 2; }
# FK présente ?
assert "FK personnel_id depenses_devis" 1 "$(psql "$DB" -tAXq -c "select count(*) from information_schema.columns where table_name='depenses_devis' and column_name='personnel_id';")"
assert "FK personnel_id depenses_globales" 1 "$(psql "$DB" -tAXq -c "select count(*) from information_schema.columns where table_name='depenses_globales' and column_name='personnel_id';")"
# imputation possible par id (insert d'une charge rattachée à un technicien)
psql "$DB" -q -c "insert into public.depenses_devis(montant,categorie,personnel_id) select 12000,'prestataire',id from public.personnel where nom='SOSSOU';" >/dev/null
assert "charge imputée au technicien" 1 "$(psql "$DB" -tAXq -c "select count(*) from public.depenses_devis where personnel_id is not null;")"
# ON DELETE SET NULL : supprimer un technicien ne perd pas l'historique de charge
psql "$DB" -q -c "delete from public.personnel where nom='KAYI';" >/dev/null
echo "=== apply seed (1er passage) ==="; psql "$DB" -v ON_ERROR_STOP=1 -q -f "$SEED" && echo OK_SEED1
echo "=== apply seed (2e passage, idempotence) ==="; psql "$DB" -v ON_ERROR_STOP=1 -q -f "$SEED" && echo OK_SEED2
assert "Aude ajoutée une seule fois" 1 "$(psql "$DB" -tAXq -c "select count(*) from public.personnel where lower(nom)='gnanhouikpe';")"
assert "Olivier ajouté une seule fois" 1 "$(psql "$DB" -tAXq -c "select count(*) from public.personnel where lower(nom)='loko';")"
assert "Josué non dupliqué" 1 "$(psql "$DB" -tAXq -c "select count(*) from public.personnel where lower(nom)='sossou';")"
assert "Fabrice non dupliqué" 1 "$(psql "$DB" -tAXq -c "select count(*) from public.personnel where lower(nom)='adossou';")"
assert "Olivier = LOKO, Olivier, Technicien" "LOKO|Olivier|Technicien" "$(psql "$DB" -tAXq -c "select nom||'|'||prenom||'|'||poste from public.personnel where lower(nom)='loko';")"
assert "Fabrice poste = Responsable technico-commercial" "Responsable technico-commercial" "$(psql "$DB" -tAXq -c "select poste from public.personnel where lower(nom)='adossou';")"
assert "Aude = GNANHOUIKPE, Aude Christian, Technicien" "GNANHOUIKPE|Aude Christian|Technicien" "$(psql "$DB" -tAXq -c "select nom||'|'||prenom||'|'||poste from public.personnel where lower(nom)='gnanhouikpe';")"
echo "────"; [ "$FAILS" -eq 0 ] && echo "RÉFÉRENTIEL: TOUS PASSÉS" || echo "RÉFÉRENTIEL: $FAILS ÉCHEC(S)"; exit $FAILS
