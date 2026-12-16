-- Habilitations fines par utilisateur. ADDITIF, non destructif.
-- Ajoute une colonne jsonb `permissions` à admin_acces (map { "<capacite>": true }).
-- Défaut '{}' : AUCUN droit fin accordé tant que le DG n'en ajoute pas. Les comptes
-- existants ne changent pas de comportement (le rôle technique reste la base ;
-- `permissions` ne fait qu'ÉLARGIR, jamais restreindre, et uniquement pour les
-- non-admins). N'affecte aucune donnée existante.
--
-- IMPORTANT (ordre de déploiement) : appliquer CETTE migration AVANT de déployer
-- le code qui lit la colonne. Le code (verify-admin) lit `permissions` de façon
-- tolérante (défaut {} si absente), mais appliquer la migration d'abord reste la
-- règle.

ALTER TABLE "public"."admin_acces"
  ADD COLUMN IF NOT EXISTS "permissions" "jsonb" NOT NULL DEFAULT '{}'::"jsonb";
