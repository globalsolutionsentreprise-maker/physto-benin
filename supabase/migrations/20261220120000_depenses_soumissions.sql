-- Circuit de validation DG des dépenses soumises. File d'attente SÉPARÉE des tables
-- comptables : une soumission n'alimente les consolidations QUE lorsqu'elle est validée
-- (le serveur insère alors une ligne dans depenses_devis/globales). Aucun doublon :
-- le pending/rejeté reste ici, jamais dans les tables comptables.
--
-- ORDRE : après 20261219120000. Référence personnel et devis (déjà présents).

CREATE TABLE IF NOT EXISTS "public"."depenses_soumissions" (
  "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL PRIMARY KEY,
  "categorie_soumission" "text" NOT NULL,                 -- personnel | produits | intervention
  "categorie" "text" DEFAULT 'autre' NOT NULL,            -- clé DEP_CATS de la ligne comptable
  "libelle" "text",
  "montant" integer DEFAULT 0 NOT NULL,
  "date" "date",
  "personnel_id" "uuid" REFERENCES "public"."personnel"("id") ON DELETE SET NULL,
  "devis_id" "uuid" REFERENCES "public"."devis"("id") ON DELETE SET NULL,
  "fournisseur" "text",
  "justificatif_path" "text",
  "statut" "text" NOT NULL DEFAULT 'brouillon'
    CHECK ("statut" IN ('brouillon','soumise','a_corriger','validee','rejetee')),
  "soumis_par" "text" NOT NULL,
  "soumis_at" timestamp with time zone,
  "decideur" "text",
  "decide_at" timestamp with time zone,
  "motif" "text",
  "depense_table" "text",                                 -- 'depenses_devis'|'depenses_globales' une fois validée
  "depense_id" "uuid",                                    -- id de la ligne comptable créée
  "created_at" timestamp with time zone DEFAULT "now"(),
  "updated_at" timestamp with time zone DEFAULT "now"()
);

CREATE INDEX IF NOT EXISTS "idx_ds_statut" ON "public"."depenses_soumissions" ("statut");
CREATE INDEX IF NOT EXISTS "idx_ds_soumis_par" ON "public"."depenses_soumissions" ("soumis_par");

ALTER TABLE "public"."depenses_soumissions" ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON "public"."depenses_soumissions" TO "authenticated", "service_role";

-- Capacité de SOUMISSION (create:depenses) — même patron sécurisé que is_admin/peut_lire.
CREATE OR REPLACE FUNCTION "public"."peut_soumettre"() RETURNS boolean
  LANGUAGE "sql" STABLE SECURITY DEFINER SET "search_path" TO ''
  AS $$
  select exists (
    select 1 from public.admin_acces a
    where a.email = (auth.jwt() ->> 'email') and a.actif = true
      and ( a.role = 'admin' or coalesce((a.permissions ->> 'create:depenses')::boolean, false) )
  );
$$;
ALTER FUNCTION "public"."peut_soumettre"() OWNER TO "postgres";
REVOKE ALL ON FUNCTION "public"."peut_soumettre"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."peut_soumettre"() TO "anon", "authenticated", "service_role";

-- service_role : tout (API gardée côté serveur).
CREATE POLICY "ds_service_all" ON "public"."depenses_soumissions" TO "service_role" USING (true) WITH CHECK (true);

-- LECTURE : admin voit tout ; un soumetteur voit UNIQUEMENT ses propres soumissions.
CREATE POLICY "ds_select" ON "public"."depenses_soumissions" FOR SELECT TO "authenticated"
  USING ( "public"."is_admin"() OR "soumis_par" = ("auth"."jwt"() ->> 'email') );

-- INSERT : admin libre ; sinon le soumetteur crée SES lignes, en états initiaux, s'il a la capacité.
CREATE POLICY "ds_insert" ON "public"."depenses_soumissions" FOR INSERT TO "authenticated"
  WITH CHECK (
    "public"."is_admin"()
    OR ( "soumis_par" = ("auth"."jwt"() ->> 'email')
         AND "statut" IN ('brouillon','soumise')
         AND "public"."peut_soumettre"() )
  );

-- UPDATE soumetteur : uniquement SES lignes en brouillon/à corriger, et seulement vers
-- brouillon/soumise -> ne peut JAMAIS valider/rejeter, ni modifier une dépense validée/rejetée.
CREATE POLICY "ds_update_owner" ON "public"."depenses_soumissions" FOR UPDATE TO "authenticated"
  USING ( "soumis_par" = ("auth"."jwt"() ->> 'email') AND "statut" IN ('brouillon','a_corriger') AND "public"."peut_soumettre"() )
  WITH CHECK ( "soumis_par" = ("auth"."jwt"() ->> 'email') AND "statut" IN ('brouillon','soumise') );

-- UPDATE admin : toutes les lignes, toutes les décisions.
CREATE POLICY "ds_update_admin" ON "public"."depenses_soumissions" FOR UPDATE TO "authenticated"
  USING ( "public"."is_admin"() ) WITH CHECK ( "public"."is_admin"() );

-- DELETE : admin uniquement (le soumetteur ne supprime jamais).
CREATE POLICY "ds_delete_admin" ON "public"."depenses_soumissions" FOR DELETE TO "authenticated"
  USING ( "public"."is_admin"() );

-- VALIDATION ATOMIQUE : verrou de ligne + garde d'état + écriture comptable + mise à jour de
-- la soumission, le tout dans UNE transaction (le corps de fonction). Garantit :
--  - atomicité (tout ou rien) : si l'insertion comptable échoue, rien n'est validé ;
--  - une seule écriture comptable par soumission (garde statut='soumise' + depense_id IS NULL
--    + FOR UPDATE contre les validations concurrentes / doubles clics) ;
--  - idempotence : une soumission déjà décidée est renvoyée telle quelle, sans 2e écriture.
-- EXECUTE réservé à service_role : l'API (après contrôle acces_role='admin') est seule à l'appeler ;
-- un commercial ne peut donc PAS l'invoquer en direct pour s'auto-valider.
CREATE OR REPLACE FUNCTION "public"."valider_depense_soumission"("p_id" "uuid", "p_decideur" "text")
  RETURNS "public"."depenses_soumissions"
  LANGUAGE "plpgsql" SECURITY DEFINER SET "search_path" TO ''
  AS $$
declare s public.depenses_soumissions; v_id uuid; v_table text;
begin
  select * into s from public.depenses_soumissions where id = p_id for update;
  if not found then raise exception 'Soumission introuvable'; end if;
  -- Déjà décidée (validée/rejetée/à corriger) ou déjà comptabilisée : idempotent, aucune 2e écriture.
  if s.statut <> 'soumise' or s.depense_id is not null then return s; end if;
  if s.devis_id is not null then
    insert into public.depenses_devis(devis_id, libelle, montant, categorie, date, personnel_id)
      values (s.devis_id, s.libelle, s.montant, s.categorie, s.date, s.personnel_id)
      returning id into v_id;
    v_table := 'depenses_devis';
  else
    insert into public.depenses_globales(libelle, montant, categorie, date, personnel_id)
      values (s.libelle, s.montant, s.categorie, s.date, s.personnel_id)
      returning id into v_id;
    v_table := 'depenses_globales';
  end if;
  update public.depenses_soumissions
    set statut = 'validee', depense_table = v_table, depense_id = v_id,
        decideur = p_decideur, decide_at = now(), updated_at = now()
    where id = p_id
    returning * into s;
  return s;
end $$;
ALTER FUNCTION "public"."valider_depense_soumission"("uuid","text") OWNER TO "postgres";
-- IMPORTANT : Supabase accorde par défaut (ALTER DEFAULT PRIVILEGES) EXECUTE à anon/authenticated
-- sur toute nouvelle fonction. Un simple REVOKE FROM PUBLIC ne suffit donc PAS : il faut révoquer
-- explicitement à anon ET authenticated, sinon un commercial pourrait appeler la RPC pour
-- s'auto-valider. EXECUTE est réservé à service_role (l'API, après contrôle acces_role='admin').
REVOKE ALL ON FUNCTION "public"."valider_depense_soumission"("uuid","text") FROM PUBLIC, "anon", "authenticated";
GRANT EXECUTE ON FUNCTION "public"."valider_depense_soumission"("uuid","text") TO "service_role";

-- Bucket privé pour les justificatifs (lecture/écriture via service_role uniquement, côté API).
INSERT INTO "storage"."buckets" ("id","name","public") VALUES ('justificatifs','justificatifs',false)
ON CONFLICT ("id") DO NOTHING;

-- Rollback (documenté, non exécuté) :
--   DROP TABLE IF EXISTS public.depenses_soumissions;
--   DROP FUNCTION IF EXISTS public.peut_soumettre();
--   DELETE FROM storage.buckets WHERE id='justificatifs';  (si vide)
