# VAYRA 0.9.42 · Contrôles après correction du 11 décembre 2026

Le diagnostic initial comptait 14 écarts sur 18 essais. Les corrections ont été contrôlées sur Apple Silicon. Les tests de logique utilisent des données fictives et des doubles pour les services extérieurs. Les lignes ci-dessous indiquent le niveau de preuve obtenu.

## Téléchargements et fichiers

| Cas | Résultat observé | Vérification |
| --- | --- | --- |
| D1 | Après suppression du premier épisode, le second reste seul dans la liste au redémarrage. | [Registre](../../src/lib/download/downloads-store.test.ts) et essai natif isolé |
| D2 | Après annulation puis relance, la recherche privilégie le transfert actif. | Registre |
| D3 | Un changement du dossier par défaut ne modifie pas la racine du transfert en cours. | Registre et essai natif isolé |
| D4 | Le dépassement du quota est signalé. La copie de secours ne remplace que la version précise du registre dont elle provient. | Registre et essai natif avec IndexedDB |
| M1 | La suppression du premier MP4 conserve le dossier et les octets du second. | [Tests Rust](../../src-tauri/src/download.rs) et comparaison SHA-256 |
| M2 | Une destination occupée au dernier moment conserve son contenu. L'enregistrement échoue explicitement. | Test Rust de collision |
| M3 | Un autre fichier repris sous le même nom est préservé. Le contrôle couvre aussi le remplacement des fichiers temporaires pendant l'écriture. | Tests Rust de substitution et de reprise |
| M4 | La suppression hors du répertoire autorisé reste refusée. | Contrôle Rust de la racine canonique |

L'essai natif a utilisé une instance Tauri isolée, le registre et la boîte de suppression de l'application, deux MP4 synthétiques servis en boucle locale et un répertoire temporaire. Après changement du dossier par défaut, le test a provoqué une erreur de quota dans Web Storage, supprimé un épisode puis redémarré le processus. Le second fichier a passé la vérification d'identité du moteur et la comparaison SHA-256. La copie installée dans Applications n'a pas été remplacée.

Les anciennes entrées sans preuve d'identité peuvent être retirées de la liste sans effacer le fichier. En cas d'échec simultané de Web Storage et d'IndexedDB, garder l'application ouverte et réessayer après avoir libéré de l'espace.

## Lecteur, coffre et sources

| Cas | Résultat observé | Vérification |
| --- | --- | --- |
| S1 | Un refus d'ajout de piste conserve le délai et fait remonter une erreur. | [Synchronisation mpv simulée](../../src/views/player/hooks/use-auto-sync.test.ts) |
| S2 | La commande manuelle extrait la piste intégrée sélectionnée en l'absence de texte et d'URL. | Même suite, contrôle de l'index transmis |
| S3 | Un changement de film ou de moteur invalide le résultat encore en préparation. | Même suite, écriture différée |
| A1 | Changer de piste efface le texte précédent pendant le chargement. | [Pont Exo simulé](../../src/lib/player/exo/bridge.test.ts) |
| V1 | Après une première ouverture réussie du coffre, une modification chiffrée en attente survit au redémarrage. Une version obsolète ne remplace pas une écriture ultérieure. | [Coffre simulé et profils indépendants](../../src/lib/settings/secret-vault.test.ts) |
| P1 | Le sélecteur reçoit les deux sources même si la seconde arrive avant la bibliothèque partagée. | [Ordre des réponses](../../src/lib/streams/pipeline-perf.test.ts) |
| P2 | Un rejet immédiat du contrôle de disponibilité ne bloque plus la sélection jusqu'au délai maximal. | Même suite avec horloge simulée |
| R1 | Le nom standard est analysé. | [Parseur Rust](../../vayra-core/src/parser.rs) |
| R2 | UNCUT est reconnu sans panique sur un titre accentué. | Même suite |
| R3 | PROPER et REAL.PROPER sont reconnus, IMPROPER est exclu. | Même suite |

## Recette sur Mac

- À 1280 × 800, parcourir les suggestions au clavier, ouvrir la fiche et vérifier la présence des actions de lecture et de liste à voir.
- À 960 × 600, ouvrir les téléchargements avec ⌘J. Vérifier qu'au moins une ligne et son action sont visibles dès l'ouverture. Rechercher un épisode avec son numéro. Échap efface le filtre.
- Dans ⌘K, saisir le titre d'une vidéo terminée et valider. Vérifier qu'une entrée incomplète reste exclue et qu'Échap annule une ouverture en attente. Tester ⌘, puis les flèches et Entrée dans les réglages.
- Construire avec `pnpm tauri:build:macos`. Depuis le dépôt, lancer `bash scripts/smoke-macos-media.sh`. Le test utilise FFmpeg, FFprobe et libmpv du paquet avec une vidéo de synthèse, du son et une incrustation SRT. Il vérifie le décodage logiciel et la fin de lecture sans activer les sorties matérielles.

## Périmètre restant

Les essais WebKit ont utilisé des données de démonstration et un pont Tauri simulé. Le lecteur embarqué a été contrôlé séparément. La signature locale ne constitue pas une notarisation. La diffusion sur appareils réels, la mise à jour signée, la lecture prolongée, la diffusion vers un téléviseur et les salons à deux comptes restent à qualifier. Les essais multicast ont réussi lors de trois reprises après des expirations initiales.
