# VAYRA pour macOS · Trois directions visuelles

Maquettes de travail pour comparer le même accueil, les mêmes films fictifs et les mêmes commandes. Ces fichiers restent dans la documentation. Ils ne modifient ni le paquet Tauri ni les réglages de l’application.

| Direction | Choix principal | Compromis |
| --- | --- | --- |
| Opale | Une barre latérale translucide, une sélection bleue et des libellés toujours visibles facilitent les allers-retours entre les vues. | La navigation prend une partie de la largeur. |
| Obscura | Le film occupe toute la largeur. Les commandes flottent au-dessus du visuel, avec un accent ambré. | Chaque affiche demande un contrôle du contraste. |
| Folio | Une mise en page de revue associe une typographie de lecture à des commandes compactes. | Les icônes du rail sont moins explicites au premier contact. |

Le symbole est celui de [VAYRA](../../../src/components/icons/harbor-mark.tsx). Les traitements de l’icône du Dock, la silhouette de la fenêtre, les commandes et les palettes varient selon la piste. La construction s’appuie sur les recommandations Apple pour [macOS](https://developer.apple.com/design/human-interface-guidelines/designing-for-macos) et les [matériaux](https://developer.apple.com/design/human-interface-guidelines/materials). Les maquettes simulent le verre en CSS.

La planche [photogrammes.png](photogrammes.png) a été créée pour cette proposition avec l’outil de génération d’images intégré. Les cinq images forment un seul décor découpé par les styles de présentation. Les titres, durées et progressions sont fictifs.

## Comparer sur Mac

Ouvrir [index.html](index.html) en local, sans serveur. Utiliser **1**, **2** et **3** pour changer de direction sur la même vue. Le soleil ou la lune inverse l’apparence. Le bouton de taille alterne entre 1 280 × 800 et 960 × 600 points. Les réglages de la maquette permettent de réduire la transparence et de rétablir l’apparence proposée.

- Passer d’un film à l’autre à l’accueil avec **←** et **→**. Essayer aussi une image très claire, comme celle de *Terre rouge*.
- Ouvrir la recherche avec **⌘ K**, taper « eclip » et valider avec **Entrée**. Changer de direction sans fermer la fiche.
- Ajouter le film à la liste ou aux téléchargements, puis retrouver ces choix dans la bibliothèque. **Échap** ferme la fiche ou revient à l’accueil.

Les commandes de fenêtre sont décoratives. Le lecteur illustre les commandes sur une image fixe. Les actions sur la liste, les téléchargements et le salon restent en mémoire le temps de la démonstration. La maquette ne lit et n’écrit aucun fichier utilisateur.

Pour produire un seul fichier HTML à emporter, lancer depuis ce dossier `node exporter.mjs /chemin/vers/VAYRA-identites-macOS.html`. Choisir un fichier de destination qui n’existe pas. L’image, les styles et le script sont alors intégrés à la page.

## Avis de conception

**Opale** est la piste recommandée pour l’usage quotidien. Les sections nommées rendent les téléchargements et la bibliothèque immédiatement repérables. La barre rétractable préserve l’espace du film quand la fenêtre rétrécit. **Obscura** donne la priorité à l’immersion et **Folio** à la lecture des fiches. Le choix reste ouvert avant toute intégration native.
