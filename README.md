# A Love Written in Stars

Une petite page romantique qui transforme une photo en portrait animé composé de caractères ASCII, avec des couleurs, des cœurs flottants et des effets interactifs.

## Lancer le site

Le projet est statique : aucune installation ni compilation n'est nécessaire.

1. Ouvrir le dossier du projet dans VS Code.
2. Lancer `index.html` avec l'extension **Live Server** (ou un autre serveur web local).
3. Ouvrir l'adresse locale affichée par l'extension, par exemple `http://127.0.0.1:5500`.

Garder les fichiers du projet dans le même dossier pour que la page trouve ses scripts, son style et sa photo.

## Utiliser une autre photo

Remplacer `source.png` par la nouvelle image en conservant ce nom et ce dossier. Le portrait est généré depuis cette image au chargement de la page : ses dimensions sont lues automatiquement et les pixels transparents sont ignorés. Un PNG avec un fond transparent donne le meilleur résultat.

Après remplacement, actualiser la page. Si le navigateur affiche encore l'ancienne version, faire un rechargement forcé avec `Ctrl + F5`.

## Effets

- Le portrait se forme progressivement, puis zoome doucement vers le visage.
- Les cheveux et le visage ont de légères animations.
- Déplacer le pointeur sur la page pour faire réagir les caractères.
- Cliquer ou toucher l'écran pour créer une onde.
- Des cœurs flottent autour du portrait.
- La mise en page s'adapte aux changements de taille de la fenêtre.

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `index.html` | Page d'entrée et titre affiché dans l'onglet. |
| `styles.css` | Mise en page plein écran du canvas. |
| `wallpaper.js` | Traitement de la photo, animation et rendu Canvas. |
| `source.png` | Photo utilisée pour générer le portrait. |
| `portrait-data.js` | Configuration de la grille ASCII et palette de caractères. |
| `portrait-colors.js` | Anciennes couleurs pré-calculées ; le rendu actuel lit les couleurs de `source.png`. |

## Dépannage

- **La page est vide :** la lancer avec Live Server et vérifier la console du navigateur.
- **L'ancienne photo apparaît :** vérifier que le fichier remplacé est bien `source.png`, puis faire `Ctrl + F5`.
- **Le portrait est coupé ou peu lisible :** utiliser un PNG transparent, avec le sujet bien visible et suffisamment contrasté.

