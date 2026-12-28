# Agenda et participations

> Documentation de l'ancienne intégration : le site lit désormais les présences
> dans Google Sheets et ne se connecte plus à Firebase. Les données, comptes et
> règles Firebase existants ne sont ni modifiés ni supprimés automatiquement.
> Les instructions ci-dessous ne décrivent donc plus le fonctionnement du site actuel.

## Présences avec Google Sheets

Le site lit directement le premier onglet du document lié sur la page, sans
Firebase ni copie des réponses dans le dépôt. Le document doit être accessible
en lecture par lien public et modifiable par les personnes autorisées à répondre.
Les prénoms et réponses affichés sur le site sont publics.

La première ligne doit contenir `Prénom`, puis des dates comme `Ven 08/01`.
La ligne `Note, remarque` contient, pour chaque date, une remarque facultative
affichée sous le titre de l'événement. Pour les participants, inscrire un prénom
par ligne et `Oui`, `Peut-être` ou `Non` dans les colonnes des dates ; une cellule
vide signifie aucune réponse. L'ancien format avec la colonne `Jeux apportés / Note`
reste compatible.

Les années sont déduites du jour de la semaine dans les dix prochains mois, à
l'heure de Paris. Les dates non reconnues dans cette période sont ignorées et
signalées. Le planning affiche les événements à venir de l'agenda correspondant
à ces dates, sans limite de nombre ; plusieurs événements le même jour partagent
les réponses de cette date.

Les disponibilités sont actualisées au retour sur l'onglet et au plus toutes les
cinq minutes lorsqu'il est visible. Si Google Sheets est inaccessible ou refuse
la lecture, le calendrier reste disponible, le planning affiche les 12 prochains
événements et le lien vers le document est affiché.
La lecture directe dépend de l'accès réseau à Google et des permissions/CORS
appliqués par Google ; elle doit être vérifiée depuis un réseau autorisé.

## Préparer Firebase avant publication

1. Dans le projet `le12emejeu-calendrier`, créer une base Cloud Firestore et activer
   Authentication > Sign-in method > Google et Facebook. Vérifier que
   `le12emejeu.github.io` figure dans les domaines autorisés d'Authentication.
   Les comptes anonymes existants peuvent être liés à Google ou Facebook tant
   que leur session existe. Ne pas supprimer ces comptes ou activer leur
   suppression automatique avant la migration.
2. Publier le contenu de [firestore.rules](firestore.rules) dans Firestore,
   en suivant les étapes ci-dessous. Ne pas conserver les règles ouvertes du
   mode test. Tester les règles avant de les publier avec les commandes ci-dessous.
   Les nouvelles règles refusent les écritures anonymes : publier le site et
   les règles ensemble. Les anciennes versions du site ne pourront plus
   enregistrer de réponses anonymes après la publication des règles.
   Le nouveau format de profil ne reprend pas automatiquement les anciennes
   inscriptions : supprimer uniquement les données de test devenues inutiles
   dans Firestore avant la mise en service. Ne pas supprimer la base ni les
   événements dans Google Agenda. Dans Firestore, les sous-collections doivent
   être supprimées séparément de leur document parent.
3. Facultatif si la facturation est activée : configurer une politique TTL sur
   le groupe de collections `participations`, champ `expiresAt`. Chaque réponse
   ponctuelle expire un mois
   après le début de l'événement. La suppression n'est pas immédiate et TTL ne
   supprime pas les sous-collections. **Les suppressions TTL nécessitent
   l'activation de la facturation** ; vérifier les tarifs et les quotas avant
   activation. Sans cette politique, les données ne sont pas supprimées
   automatiquement.
   Si un événement déjà inscrit est déplacé, les documents existants conservent
   leur ancienne date d'expiration : ils peuvent être supprimés trop tôt ou
   trop tard. Une synchronisation administrative des dates serait nécessaire
   pour garantir la conservation en cas de déplacement.
4. Vérifier la connexion et les inscriptions depuis
   `https://le12emejeu.github.io`, puis surveiller l'utilisation et configurer
   des alertes budgétaires. Une alerte ne bloque pas les dépenses.
   Publier ensemble `index.html`, `agenda.js`, `participations.mjs` et
   `social-login.mjs` : une
   ancienne version de l'agenda ne peut pas initialiser les nouveaux boutons
   de connexion. Lors d'une mise à jour de ces modules, modifier également
   leur paramètre de version dans les URL afin d'éviter un cache obsolète.

### Publier les règles dans la console Firebase

Il ne faut pas déposer le fichier sur le site GitHub Pages : il faut copier son
contenu dans l'éditeur de règles de Firebase.

1. Ouvrir la [console Firebase du projet](https://console.firebase.google.com/project/le12emejeu-calendrier/firestore)
   et se connecter avec un compte autorisé à administrer le projet.
2. Dans le menu, ouvrir **Firestore Database** (ou **Cloud Firestore**).
   Si nécessaire, créer d'abord la base Cloud Firestore, puis sélectionner la
   base `(default)`.
3. Ouvrir l'onglet **Règles** / **Rules**.
4. Dans VS Code, ouvrir [firestore.rules](firestore.rules), sélectionner tout
   son contenu (`Ctrl+A`) et le copier (`Ctrl+C`).
5. Dans l'éditeur de la console, sélectionner toutes les règles existantes
   (`Ctrl+A`), puis coller le contenu du fichier (`Ctrl+V`).
6. Cliquer sur **Publier** / **Publish** et vérifier la confirmation. Si la
   console signale une erreur, corriger le problème et republier.

La publication remplace les règles de la base sélectionnée. Si d'autres
applications utilisent cette base, conserver une copie des règles existantes et
vérifier leurs besoins avant de les remplacer : les accès non autorisés par
ce fichier seront refusés. Modifier le fichier local et republier après toute
évolution des règles ; un déploiement CLI ultérieur utilise le fichier local et
écrase les règles publiées dans la console.

Autre méthode, depuis le dossier du projet et après installation des dépendances :

```sh
npx firebase login
npx firebase deploy --only firestore:rules --project le12emejeu-calendrier
```

Il suffit de choisir une des deux méthodes pour publier les règles.

### Activer les connexions sociales

Les connexions Google et Facebook sont temporairement masquées par défaut et la
vérification automatique Facebook est suspendue. Les visiteurs non connectés ne
peuvent pas répondre tant qu'aucune connexion n'est activée. Une session Google
ou Facebook déjà connectée reste utilisable.

Pour activer Google uniquement dans un navigateur, exécuter dans sa console,
sur le site :

```js
localStorage.setItem("google_active", "true");
location.reload();
```

Pour le masquer à nouveau :

```js
localStorage.removeItem("google_active");
location.reload();
```

Pour tester Facebook uniquement dans un navigateur :

```js
localStorage.setItem("facebook_active", "true");
location.reload();
```

Pour la masquer à nouveau dans ce navigateur :

```js
localStorage.removeItem("facebook_active");
location.reload();
```

Ces réglages restent locaux au navigateur et ne constituent pas une protection
d'accès. Pour activer un fournisseur par défaut pour tous, passer
`GOOGLE_LOGIN_ENABLED_BY_DEFAULT` ou `FACEBOOK_LOGIN_ENABLED_BY_DEFAULT` à
`true` dans `agenda.js`, mettre à jour sa version dans `index.html` et publier
les deux fichiers ensemble. Tester au préalable la connexion réelle et les
autorisations Meta ci-dessous.

### Configurer la connexion Facebook

1. Dans [Meta for Developers](https://developers.facebook.com/apps/), créer
   une application et ajouter le cas d'utilisation Facebook Login pour le Web.
2. Dans [Authentication > Sign-in method](https://console.firebase.google.com/project/le12emejeu-calendrier/authentication/providers),
   activer Facebook et saisir l'identifiant et le secret de l'application Meta.
   Le secret doit rester dans la console Firebase : ne pas le placer dans le
   code, GitHub ou une page publique.
3. Dans les paramètres Facebook Login de Meta, autoriser l'URI de redirection
   OAuth affichée par Firebase :
   `https://le12emejeu-calendrier.firebaseapp.com/__/auth/handler`.
   Activer **Login with JavaScript SDK** et ajouter `le12emejeu.github.io`
   aux domaines autorisés pour ce SDK. Configurer l'URL du site
   `https://le12emejeu.github.io/` et les informations demandées par Meta,
   notamment la politique de confidentialité et la suppression des données.
4. Tester avec un compte autorisé en mode développement, puis passer
   l'application Meta en mode public après avoir rempli ses exigences
   éventuelles de vérification ou de révision. Sans cette étape, la connexion
   peut rester limitée aux comptes de test et aux rôles de l'application.
   Vérifier ensuite la connexion sur le site HTTPS publié.

Le bouton Facebook utilise le SDK JavaScript Meta et demande uniquement la
permission `public_profile`, sans demander `email`. Le jeton Facebook est
transmis à Firebase Authentication pour identifier l'utilisateur. Vérifier
dans les autorisations du cas d'utilisation que `public_profile` est disponible
pour les utilisateurs concernés, puis tester le parcours réel. Voir la
[documentation Meta](https://developers.facebook.com/documentation/facebook-login/web/).
Une autorisation `email` précédemment accordée ou une adresse déjà enregistrée
dans Firebase n'est pas supprimée par cette modification.

La configuration Web Firebase est publique : elle identifie le projet, mais
ne protège pas la base. Ne jamais placer de clé privée de compte de service dans
le dépôt. Restreindre la clé API aux API Firebase nécessaires et limiter les
accès administratifs Google Cloud. Ni une restriction de domaine ni les règles
ne remplacent une authentification forte ou une protection anti-abus.

Les réponses et abonnements sont lisibles publiquement ; le profil personnel
utilisé pour colorer l'agenda est lisible et modifiable uniquement par son
propriétaire. Les règles limitent les écritures à l'UID authentifié propriétaire,
avec validation des champs publics. Elles ne peuvent pas
vérifier que l'événement existe dans l'ICS, empêcher les faux pseudos, limiter
efficacement la création de comptes ou empêcher un client malveillant de
fournir une date d'expiration incorrecte. L'association doit surveiller et
modérer les données. Le projet n'utilise ni App Check, ni reCAPTCHA, ni Analytics.

Les pseudos sont limités à 20 caractères et, comme les inscriptions, sont
publics, y compris les réponses « Peut-être » et « Absent ». Indiquer cette
visibilité aux participants et prévoir un contact pour demander la suppression.
Le site ne copie pas l'adresse e-mail, la photo ni le nom Google ou Facebook dans Firestore ;
Firebase Authentication peut néanmoins conserver des données du compte associé
(notamment e-mail, nom et URL de photo). Les données d'authentification ne sont
pas affichées dans la liste publique des participants. Une politique de
confidentialité doit expliquer ces traitements et la suppression des données.

Les connexions Google et Facebook sont masquées par défaut, mais une session
sociale déjà connectée reste utilisable. Lier un compte social à un compte
anonyme existant conserve son
identifiant et ses inscriptions. La liaison est demandée sur le navigateur
d'origine lors de la prochaine réponse. Si le compte choisi
est déjà associé à un autre compte, l'utilisateur peut annuler ou choisir ce compte après avertissement :
les réponses anonymes ne sont pas transférées et peuvent devenir inaccessibles.
L'interface ne propose pas de déconnexion ; les inscriptions restent attachées
au compte choisi. Un changement de compte ne reprend pas le pseudo d'un autre
compte depuis le stockage local. Lors de la première réponse, seuls les
fournisseurs activés sont proposés ; le compte local n'est plus proposé.
La connexion est proposée lorsqu'une réponse est choisie. Si Facebook est
réactivé, le site vérifie si Facebook a déjà autorisé l'application. Cette vérification
dépend du navigateur et des autorisations accordées ; les boutons restent
disponibles si elle ne fonctionne pas. Elle ne contourne pas le consentement
initial et contacte Facebook au moment de la première réponse : ce traitement
doit être décrit dans la politique de confidentialité. Après une déconnexion
effectuée avec une ancienne version du site, la vérification reste désactivée
sur ce navigateur jusqu'à une nouvelle connexion volontaire.
Les sessions anonymes existantes peuvent encore lire leur profil pour préparer
la liaison, mais ne peuvent plus modifier leurs données. Un compte connecté sans
pseudo doit en confirmer un : le nom fourni par Google ou Facebook est proposé
par défaut s'il est disponible, limité à 20 caractères et modifiable avant
enregistrement. Le même compte Google ou Facebook permet ensuite de
retrouver ses réponses sur un autre navigateur ou appareil.

Le site ne propose pas d'associer Google et Facebook ni de fusionner leurs
inscriptions : utiliser le même fournisseur pour retrouver ses réponses.
Selon le réglage Firebase relatif aux comptes par adresse e-mail, un même e-mail
peut empêcher la création du second compte ; dans ce cas, utiliser le fournisseur
d'origine. Pour permettre deux comptes distincts avec la même adresse,
configurer l'option correspondante dans les paramètres Authentication après
avoir examiné ses [conséquences](https://support.google.com/firebase/answer/9134820?hl=fr)
pour les autres applications du projet. Le comportement des comptes déjà
associés dépend de Firebase.

Les inscriptions récurrentes restent jusqu'à leur suppression. Si un utilisateur
perd sa session anonyme non liée ou change d'appareil, il ne peut pas récupérer ses
inscriptions : l'association peut supprimer les documents concernés dans la
console Firestore, y compris son profil dans `profiles`, ses participations et
ses abonnements. Supprimer un document parent ne supprime pas automatiquement
ses sous-collections.

Le détail public des événements sélectionnés et le profil personnel sont mis
en cache pendant deux heures dans l'onglet. Une nouvelle sélection non encore
chargée nécessite une lecture. La vue Planning charge les participations des
16 prochains événements et réutilise les lectures d'activités communes. Elle
peut donc entraîner jusqu'à 16 requêtes d'événement et une requête par activité
distincte à chaque chargement ou expiration du cache ; chaque requête peut lire
plusieurs documents. Rouvrir ou recharger la page recharge les
données lorsque l'onglet est visible. L'actualisation automatique n'est pas
déclenchée tant que l'onglet est masqué ; à son retour à l'écran, les données
expirées sont actualisées. Une requête déjà lancée peut toutefois se terminer
après le masquage de l'onglet. Les changements effectués par l'utilisateur dans
cet onglet sont affichés après confirmation, sans attendre deux heures. Les autres modifications
peuvent rester invisibles jusqu'au prochain rafraîchissement automatique.
Sans TTL, prévoir la suppression manuelle des anciennes participations ; les
réponses passées sont retirées du profil personnel lorsque celui-ci approche de
sa limite, mais leurs documents publics restent dans Firestore. Le profil est
limité à 500 réponses ponctuelles et 100 abonnements.

## Réponses aux événements

En vue Calendrier, le site affiche le prochain événement sous l'agenda ;
sélectionner un autre événement à venir pour voir son détail et répondre. La
vue Planning permet de répondre directement aux 16 prochains événements.
Chaque réponse concerne une seule séance ; un second clic sur la même réponse
la désactive. La création et l'arrêt des abonnements récurrents ne sont plus
proposés dans l'interface.

Les anciens abonnements ne sont pas supprimés automatiquement et restent pris
en compte tant qu'ils existent dans Firestore. Pour repartir sans abonnement
récurrent, supprimer les données de test concernées, y compris les documents
des sous-collections et les profils. Ne pas supprimer la base Firestore ni les
événements Google Agenda.

### Marqueurs d'activité existants

Les marqueurs existants restent reconnus pour les anciens abonnements :

```text
[TAG:mardi-soir]
[TAG:vendredi-soir]
[TAG:dimanche-apem]
```

Par exemple, utiliser `[TAG:mardi-soir]` pour les séances du mardi.
L'ancien format `[12J-ACTIVITE:nom]` reste accepté, mais ne pas utiliser les
deux formats dans une même description.

Le nom doit contenir 1 à 40 caractères minuscules non accentués, chiffres ou
tirets, et commencer par une lettre ou un chiffre. Utiliser le même marqueur
pour les séries et événements isolés de la même activité, y compris les
exceptions qui ont leur propre description. Les anciens abonnements sont séparés
par activité et jour de semaine. Une séance sans marqueur reste inscrivable individuellement.
Changer le marqueur d'une activité existante la traite comme une nouvelle
activité et ne transfère pas ses abonnements.

Le workflow [sync-agenda.yml](.github/workflows/sync-agenda.yml) valide les
marqueurs puis synchronise le fichier ICS chaque jour à 4 h UTC ou sur
déclenchement manuel. Un marqueur invalide ou multiple bloque la mise à jour.
La publication du site doit ensuite réussir pour que les changements soient
visibles. Les inscriptions sont liées aux UID et aux identifiants
d'occurrence ICS : supprimer et recréer un événement dans Google Agenda peut
donc lui attribuer une nouvelle identité.

## Vérification locale

Avec Node.js 22 et un JDK 25 ou plus récent installés :

```sh
npm ci
npm test
npm run test:rules
```

Les tests de règles utilisent uniquement le projet fictif `demo-le12emejeu`
et l'émulateur Firestore. Pour tester visuellement, servir le dossier avec un
serveur HTTP local. Attention : l'application utilise le projet Firebase réel ;
ne pas créer d'inscriptions de test en production.
