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

-- Bucket privé pour les justificatifs (lecture/écriture via service_role uniquement, côté API).
INSERT INTO "storage"."buckets" ("id","name","public") VALUES ('justificatifs','justificatifs',false)
ON CONFLICT ("id") DO NOTHING;

-- Rollback (documenté, non exécuté) :
--   DROP TABLE IF EXISTS public.depenses_soumissions;
--   DROP FUNCTION IF EXISTS public.peut_soumettre();
--   DELETE FROM storage.buckets WHERE id='justificatifs';  (si vide)
