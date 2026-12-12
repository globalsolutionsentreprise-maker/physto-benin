-- Phase 3 — Cycle de vie client. ADDITIF, non destructif.
-- IMPORTANT : la colonne est ajoutée SANS default rétroactif, puis le DEFAULT
-- n'est posé QUE pour les futurs inserts. Les clients EXISTANTS restent NULL
-- (= « à classer ») : aucune donnée existante n'est modifiée par la migration.
-- Le backfill (classement validé par le DG) sera une opération séparée et autorisée.

ALTER TABLE "public"."clients" ADD COLUMN IF NOT EXISTS "statut" "text";
ALTER TABLE "public"."clients" ALTER COLUMN "statut" SET DEFAULT 'prospect';
ALTER TABLE "public"."clients" DROP CONSTRAINT IF EXISTS "clients_statut_check";
ALTER TABLE "public"."clients" ADD CONSTRAINT "clients_statut_check"
  CHECK ("statut" IS NULL OR "statut" = ANY (ARRAY['prospect'::"text", 'actif'::"text", 'inactif'::"text", 'ancien'::"text"]));

-- Historique des changements de statut (ancien, nouveau, auteur, date, note).
CREATE TABLE IF NOT EXISTS "public"."client_statut_historique" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "client_id" "uuid" NOT NULL,
    "ancien_statut" "text",
    "nouveau_statut" "text" NOT NULL,
    "user_email" "text",
    "note" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "client_statut_historique_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "csh_client_id_fkey" FOREIGN KEY ("client_id")
        REFERENCES "public"."clients"("id") ON DELETE CASCADE
);
ALTER TABLE "public"."client_statut_historique" OWNER TO "postgres";
CREATE INDEX IF NOT EXISTS "idx_csh_client_id" ON "public"."client_statut_historique" USING "btree" ("client_id");

GRANT ALL ON TABLE "public"."client_statut_historique" TO "anon";
GRANT ALL ON TABLE "public"."client_statut_historique" TO "authenticated";
GRANT ALL ON TABLE "public"."client_statut_historique" TO "service_role";

ALTER TABLE "public"."client_statut_historique" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "csh_admin_read" ON "public"."client_statut_historique"
    FOR SELECT USING ("public"."is_active_admin"());
CREATE POLICY "csh_admin_write" ON "public"."client_statut_historique"
    USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());
