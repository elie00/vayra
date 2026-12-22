# Continuité de lecture dans les applications VAYRA

## Inventaire avant modification

Base de comparaison publique a4518d19. Les trois applications partagent le cœur React. Le chargement, les événements de fin et les accès aux fichiers dépendent du moteur natif. Une recette Web seule ne valide donc aucune installation.

| Phase | Chemin actuel des données | Risque observé et règle visée |
| --- | --- | --- |
| 1 · Identité | Métadonnées → PlayerSrc → catalogue ou bibliothèque locale, saison et épisode | Deux œuvres homonymes peuvent être fusionnées par leur titre. Garder les identifiants distincts et les spéciaux de saison 0. |
| 2 · Progression | Horloge → useResumeAutosave toutes les 4 s, à la pause et à la sortie → harbor.resume, LUMA, historique local | Redémarrage à 80 %, fiche à 85 %, accueil à 90 %, instantané à 92 %. Viser une fin à 90 % ou à la fin effective. Préférer la durée mesurée à la fiche. |
| 3 · Écrans | LUMA par épisode, local-cw par titre, bibliothèque Stremio, états manuels et intégrations | Respecter le dernier choix explicite. À 52 min 12 sur 60 min, toutes les surfaces doivent encore proposer la reprise. |
| 4 · Synchronisation | LUMA par profil, anciennes clés globales, VAYRA Connect et lots Stremio | Une lecture distante plus ancienne peut écraser un retour en arrière. Conserver la date originale et isoler les profils sans perdre les anciennes données du profil principal. |
| 5 · Source | useBridgeLoad → recherche distante plafonnée à 600 ms, préchargement local, choix de reprise et changement de flux | Un autre épisode ou une source périmée ne doit jamais décider de la position. Distinguer une nouvelle lecture du remplacement de source. |
| 6 · Langues | Sélection du lecteur → player-prefs par œuvre → useTrackAutoload | Transporter uniquement les préférences de langue et la désactivation explicite des sous-titres. Les numéros de piste et délais sont locaux. |
| 7 · Hors ligne | Téléchargements → validation du fichier → lecteur, puis retour des données distantes | Vérifier le fichier et l’épisode avant usage. Préserver la position acquise sans réseau. |
| 8 · Divulgâchage | spoilerMaskFor, episodePageBlurred et rendus spécifiques | Un démarrage de quelques secondes ou un survol peut révéler la suite. Respecter les options et le choix de révéler. |
| 9 · Suggestions | Position ou bibliothèque → discover/store → affinités | Un saut à 23 min 14 s peut être compté comme 90 s regardées. Mesurer la lecture effective et éviter les doublons. |
| 10 · Mémoire | Décalage fixe de 4 s, dialogue de reprise | Conserver le repère exact et proposer un rappel limité à ce qui précède le repère. |

## Recette reproductible

Utiliser des données de test isolées. Sur chaque plateforme, vérifier un film, S1E1 à 1 394 000 ms, S1E2 et un spécial. Comparer les écrans après pause, relance, changement de source et fin. Réinjecter une position antérieure après un retour volontaire en arrière. Essayer aussi voix anglaise, sous-titres français puis désactivés, absence de piste, fichier manquant, interruption et lecture privée. Distinguer les scénarios automatisés, les moteurs réellement lancés et les échanges entre appareils réellement appairés.
