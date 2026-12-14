# Particularités du fork OmaTasks

Base intégrée : [crmne/omatasks](https://github.com/crmne/omatasks), révision
`a20f58c5a3c986e2b144ee155ac0fefa078f669b` (1.4.0).
Le [README](README.md) reprend sa documentation, sans maintenir une seconde copie.
Cette fiche prévaut pour les différences ci-dessous.

## Installation et stockage

```sh
omarchy plugin add https://github.com/pomartel/omatasks.git --enable --yes
```

L’identifiant est `pomartel.omatasks` ; les commandes IPC du README utilisent
cet identifiant dans le fork. `togglePanel` reste aussi disponible.
Le jeton et `views.json` sont dans `$XDG_CONFIG_HOME/omatasks-fr`
(sinon `~/.config/omatasks-fr`), avec un jeton privé, jamais suivi par Git/YADM.
Le transport curl crée une connexion par requête, avec un délai de 20 secondes,
pour supporter les changements de réseau et les reprises de veille. Les
écritures ne sont pas rejouées automatiquement par curl.
Les réponses sont limitées à 16 Mio avec curl 8.4 ou plus récent, y compris
quand le serveur n’annonce pas leur taille. Une réponse plus volumineuse
interrompt la requête et affiche une erreur. La synchronisation automatique
est alors suspendue jusqu’à une actualisation manuelle ou un changement
de compte. En temps normal, elle a lieu une fois par minute.

## Comportements conservés

- **Aujourd’hui** : tâches principales du jour ou en retard.
- **Prochainement** : demain jusqu’au sixième jour inclus, regroupés en français.
- **Inbox** : tâches principales sans date de planification, dans tous les
  projets. Une date limite seule ne les exclut pas. Les sous-tâches restent
  dans les détails du parent, hors des listes principales et du compteur.
- Ouverture sur Aujourd’hui avec la première tâche sélectionnée.
- Interface française, dates françaises et anglaises lors des modifications,
  champs Qt natifs pour les accents, touches mortes, Compose et annulation.
  La restriction upstream de lecture du presse-papiers ne s’applique donc pas.
- Clic simple pour modifier sur place, puis clic sur une autre tâche pour enregistrer et passer à celle-ci ; double-clic pour terminer ; `v` pour ouvrir les détails ; survol pour le focus clavier ;
  `Ctrl` + clic pour sélectionner plusieurs tâches. Suppression immédiate.
- Liens HTTP/HTTPS et Markdown cliquables ; ouverture des tâches dans la
  fenêtre webapp Todoist. Les champs non modifiés restent inchangés.
- Compteur dans la barre par défaut, taille d’icône accordée à qs-yadm.
  La barre adapte le titre aux changements de largeur des sections.
- Les boutons de notification vérifient le compte et la version locale de
  la tâche. Un report reste en attente jusqu’à confirmation du serveur de
  notifications, dans la fenêtre de rattrapage de dix minutes. Les reports
  sont en mémoire et ne survivent pas au redémarrage complet du shell.
- Les noms de tâches affichés dans la barre sont traités comme du texte brut,
  afin qu’une balise d’image ne déclenche pas de requête réseau.
- Première ligne du titre centrée sur le rond de complétion, selon les
  métriques de la police, y compris pour les titres sur deux lignes.
- Dernière ligne « Ajouter une tâche » sans espace superflu sous le bouton,
  en conservant la marge du cadre.
- Ajout et modification sur place alignés comme les lignes de tâches, avec le
  rond, le nom et le champ de description visibles.
- Regroupement, tri et filtres de la vue courante accessibles dans les réglages.

## Raccourcis propres au fork

| Touche | Action |
| --- | --- |
| Tab / Maj+Tab ou ← / → | Parcourir les vues |
| a / p / i | Ouvrir Aujourd’hui / Prochainement / Inbox |
| 1 à 9 / 0 | Planifier dans 1 à 9 jours / retirer la date |
| ↑ / ↓ ou k / j | Sélectionner une tâche ou l’ajout |
| Entrée / v / e / Espace | Modifier sur place / détails / modifier dans les détails / terminer |
| u | Annuler la dernière complétion dans la session |
| o / x | Ouvrir dans Todoist / supprimer immédiatement |
| Ctrl+a | Sélectionner toutes les tâches visibles |
| q / r / , / ? | Ajouter / actualiser / réglages / aide |

`Alt+Space` ouvre l’ajout rapide ; son raccourci reste configurable sans
écraser une autre liaison. Les champs de saisie gardent leurs touches natives.

## Entretien

Les traductions françaises se modifient dans `i18n/fr.json`, puis se génèrent
avec `python3 tools/build-translations`. `i18n/Fr.js` est l’adaptateur généré,
chargé synchroniquement par QML et les modèles JavaScript. Ne pas le modifier
à la main. Les messages avec des données utilisent des paramètres `%1`, `%2`.
Le français reste explicite, indépendamment de la langue du shell.
Les mots reconnus par les parseurs de dates, les identifiants techniques et
les métadonnées du manifeste ne sont pas des traductions d’interface.

Garder les comportements locaux et leurs tests séparés autant que possible
des évolutions upstream. `EditParser.js` porte le parseur de modification,
`HttpRequest.qml` le transport curl, et `Service.qml` les préférences durables.

```sh
node --test tests/*.test.cjs
python3 tests/notifier_test.py
tests/check-bar
tests/check-drag
tests/check-composer
tests/check-french-input
omarchy plugin validate "$PWD"
```

Les tests utilisent des données synthétiques. Le test de saisie nécessite
Qt 6 et un compilateur C++ ; il ne remplace pas un essai physique du clavier.
La suite `tests/check-drag` recrée la liste et ses menus entre les scénarios
pour isoler la sélection, les délégués et l’état de saisie.
Les captures acceptent tout moteur OpenGL matériel, dont Intel, AMD et NVIDIA ;
les moteurs logiciels sont refusés.
Conserver [LICENSE](LICENSE) et [LICENSE.EditParser](LICENSE.EditParser).
