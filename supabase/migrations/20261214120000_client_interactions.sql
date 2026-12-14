-- Phase 3 — Incrément 5. Journal d'interactions & relances CLIENT. ADDITIF, non destructif.
-- Nouvelle table uniquement : aucune table/colonne existante n'est modifiée ni supprimée.
-- Ne pas confondre avec les relances de PROSPECTS (table prospects.prochaine_relance),
-- qui restent un mécanisme distinct.
--
-- Immuabilité de l'historique : le CONTENU d'une interaction (type, note, auteur,
-- created_at) n'est jamais modifié ni supprimé par l'application (aucune action de
-- suppression ; l'action d'update ne touche QUE l'état de relance). La politique RLS
-- n'accorde pas de DELETE (service_role mis à part), par défense en profondeur.
--
-- Mécanisme EXPLICITE de relance tri-état porté par la ligne qui ouvre la relance :
--   relance_statut : 'a_faire' | 'effectuee' | 'reportee' (défaut 'a_faire').
--   prochaine_relance : date de l'échéance (NULL = aucune relance programmée).
-- Une relance est « à traiter » si prochaine_relance <= aujourd'hui ET relance_statut
-- != 'effectuee'. « Effectuée » la clôt ; « reportée » décale prochaine_relance. Poster
-- une nouvelle interaction ne modifie JAMAIS l'état d'une relance antérieure.

CREATE TABLE IF NOT EXISTS "public"."client_interactions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "client_id" "uuid" NOT NULL,
    "type" "text" NOT NULL,
    "note" "text",
    "auteur_email" "text",
    "prochaine_relance" "date",
    "relance_statut" "text" DEFAULT 'a_faire' NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "client_interactions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ci_client_id_fkey" FOREIGN KEY ("client_id")
        REFERENCES "public"."clients"("id") ON DELETE CASCADE,
    CONSTRAINT "ci_type_check" CHECK ("type" = ANY (ARRAY['appel'::"text", 'visite'::"text", 'email'::"text", 'note'::"text"])),
    CONSTRAINT "ci_relance_statut_check" CHECK ("relance_statut" = ANY (ARRAY['a_faire'::"text", 'effectuee'::"text", 'reportee'::"text"]))
);
ALTER TABLE "public"."client_interactions" OWNER TO "postgres";
CREATE INDEX IF NOT EXISTS "idx_ci_client_id" ON "public"."client_interactions" USING "btree" ("client_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_ci_relance" ON "public"."client_interactions" USING "btree" ("prochaine_relance") WHERE ("prochaine_relance" IS NOT NULL);

GRANT ALL ON TABLE "public"."client_interactions" TO "anon";
GRANT ALL ON TABLE "public"."client_interactions" TO "authenticated";
GRANT ALL ON TABLE "public"."client_interactions" TO "service_role";

ALTER TABLE "public"."client_interactions" ENABLE ROW LEVEL SECURITY;
-- Lecture : admin + lecture (compte actif). Écriture (insert/update) : admin seul.
-- Pas de policy DELETE : la suppression est refusée (hors service_role).
CREATE POLICY "ci_admin_read" ON "public"."client_interactions"
    FOR SELECT USING ("public"."is_active_admin"());
CREATE POLICY "ci_admin_insert" ON "public"."client_interactions"
    FOR INSERT WITH CHECK ("public"."is_admin"());
CREATE POLICY "ci_admin_update" ON "public"."client_interactions"
    FOR UPDATE USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());
