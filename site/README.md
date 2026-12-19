# Site public VAYRA

La vitrine Nacre et le guide sont des pages statiques en français. Vercel sert le dossier `public/` directement et déploie les fonctions de `api/` séparément.

## Domaines

| Adresse | Projet Vercel | Racine du déploiement |
| --- | --- | --- |
| [Site et téléchargements](https://vayra.eybo.tech/#download) | `vayra-nacre` | `site/` |
| [Guide d’utilisation](https://vayra.eybo.tech/guide) | `vayra-nacre` | `site/` |
| [Application web](https://app.vayra.eybo.tech/) | `vayra-site` | racine du dépôt |

L’adresse [vayra.eybo.tech/app](https://vayra.eybo.tech/app) sert le lecteur sur l’origine historique grâce aux réécritures de `vercel.json`. Garder cette URL et les chemins des ressources permet de rouvrir les données du même navigateur. Une redirection vers un autre domaine masquerait le stockage local existant. Les invitations avec les anciens paramètres de salon sont dirigées vers cette route.

## Contenu et vérifications

- Modifier `public/index.html` pour la présentation, les téléchargements et la FAQ. Pour chaque version, vérifier le lien public du fichier exact, son architecture, sa taille, son statut et son SHA-256. Vérifier également les exemples de noms dans `public/guide.html`.
- Chaque chapitre de `public/guide.html` a un identifiant unique correspondant à un lien du sommaire. Les textes restent consultables sans JavaScript. Le filtrage dans `public/motion.js` se fait dans le navigateur.
- Les images du dossier `public/images/` sont des illustrations de titres fictifs et l’icône Nacre. Les styles communs résident dans `public/styles.css`, ceux du guide dans `public/guide.css`.
- Depuis la racine du dépôt, exécuter `pnpm exec vitest run site src/lib/cira/discover-site.test.ts src/lib/vayra-auth-url.test.ts`. Sur la prévisualisation, vérifier les ancres de la FAQ, les liens GitHub, le guide sur mobile et les deux adresses du lecteur.
- Les fichiers de test, la configuration locale et les scripts de maintenance sont exclus du déploiement par `.vercelignore`.

## Déploiement

Depuis **`site/`**, vérifier le nom du projet Vercel lié avant de lancer `vercel deploy` pour une prévisualisation ou `vercel deploy --prod` pour publier. Si nécessaire, lier ce dossier avec `vercel link --project vayra-nacre`. Un déploiement depuis la racine du dépôt concerne l’application web.

Les versions de test sont proposées pour installation manuelle. Le manifeste de mise à jour automatique doit rester réservé aux versions signées prévues pour ce canal. Les services qui nécessitent une configuration privée sont documentés dans `VAYRA-INFRA-SETUP.md`. Le relais WebSocket VARA est un service distinct.
