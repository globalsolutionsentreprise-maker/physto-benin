-- Phase 2 — Extension du pipeline commercial (table prospects).
-- ADDITIF : étend le CHECK de statut de 6 à 9 valeurs (sans retirer ni renommer
-- les 6 existants) et ajoute 3 colonnes nullable. Aucune donnée existante modifiée.

ALTER TABLE "public"."prospects" DROP CONSTRAINT IF EXISTS "prospects_statut_check";
ALTER TABLE "public"."prospects" ADD CONSTRAINT "prospects_statut_check"
  CHECK ("statut" = ANY (ARRAY[
    'a_contacter'::"text",
    'contacte'::"text",
    'qualification'::"text",
    'relance'::"text",
    'rdv'::"text",
    'devis_transmis'::"text",
    'negociation'::"text",
    'gagne'::"text",
    'perdu'::"text"
  ]));

ALTER TABLE "public"."prospects" ADD COLUMN IF NOT EXISTS "montant_potentiel" numeric;
ALTER TABLE "public"."prospects" ADD COLUMN IF NOT EXISTS "besoin" "text";
ALTER TABLE "public"."prospects" ADD COLUMN IF NOT EXISTS "commercial_email" "text";
