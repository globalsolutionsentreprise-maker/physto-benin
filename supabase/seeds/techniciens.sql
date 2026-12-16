-- Référentiel techniciens — opération de DONNÉES idempotente (PAS une migration).
-- À exécuter MANUELLEMENT après autorisation. N'ajoute que ce qui manque, ne crée
-- aucun doublon, ne touche aucun historique ni aucun identifiant existant.
--
-- État initial constaté en prod (lecture seule) :
--   • ADOSSOU Fabrice        — présent (poste « Directeur Technique »)        → voir NOTE 1
--   • SOSSOU Coffi Josué     — présent (poste « Technicien Phytosanitaire »)  → « Josué », OK, rien à faire
--   • GNANHOUIKPE Aude Christian — ABSENT du référentiel (présent en compte admin_acces) → ajout ci-dessous
--   • LOKO Olivier           — ABSENT                                          → ajout ci-dessous

-- Aude Christian GNANHOUIKPE (c'est bien la personne du compte commercial existant ;
-- le compte admin_acces n'est PAS modifié ici). Ajout de sa FICHE technicien.
INSERT INTO public.personnel (nom, prenom, poste, statut)
SELECT 'GNANHOUIKPE', 'Aude Christian', 'Technicien', 'actif'
WHERE NOT EXISTS (SELECT 1 FROM public.personnel WHERE lower(nom) = 'gnanhouikpe');

-- Olivier LOKO
INSERT INTO public.personnel (nom, prenom, poste, statut)
SELECT 'LOKO', 'Olivier', 'Technicien', 'actif'
WHERE NOT EXISTS (SELECT 1 FROM public.personnel WHERE lower(nom) = 'loko');

-- NOTE 1 — DÉCISION DG REQUISE (non appliqué) :
-- Fabrice ADOSSOU figure avec le poste « Directeur Technique ». La mission demande
-- la fonction « Responsable technico-commercial / Technicien ». Ce changement MODIFIE
-- un intitulé existant : il reste à valider par le DG. Pour l'appliquer, décommenter :
--
-- UPDATE public.personnel SET poste = 'Responsable technico-commercial / Technicien'
--   WHERE lower(nom) = 'adossou' AND lower(coalesce(prenom,'')) = 'fabrice';

-- Vérification post-exécution (lecture) :
--   SELECT nom, prenom, poste, statut FROM public.personnel ORDER BY nom;
