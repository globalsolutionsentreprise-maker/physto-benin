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

-- Fabrice ADOSSOU — poste VALIDÉ PAR LE DG : « Responsable technico-commercial ».
-- Il reste identifié comme technicien pour les affectations aux interventions et le
-- rattachement aux charges par sa présence dans ce référentiel personnel. Son rôle
-- technique CRM (admin_acces) demeure « commercial » et n'est pas touché ici.
UPDATE public.personnel
  SET poste = 'Responsable technico-commercial'
  WHERE lower(nom) = 'adossou' AND lower(coalesce(prenom, '')) = 'fabrice';

-- Vérification post-exécution (lecture) :
--   SELECT nom, prenom, poste, statut FROM public.personnel ORDER BY nom;
