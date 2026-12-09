-- Plages de numéros d'étiquettes des postes d'appâtage (boîtes PVC).
-- Au lieu d'un compteur, on trace QUELS numéros (1..1000) sont posés où,
-- pour repérer les pertes. Texte libre type "1-107, 109-150" (cf. lib/etiquettes.mjs).
-- Colonnes additives : policies existantes (stock_all, admin) inchangées.

ALTER TABLE clients ADD COLUMN IF NOT EXISTS etiquettes_postes text;
ALTER TABLE stock_mouvements ADD COLUMN IF NOT EXISTS etiquettes text;
