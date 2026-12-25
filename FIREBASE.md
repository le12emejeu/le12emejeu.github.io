# Agenda et participations

## Préparer Firebase avant publication

1. Dans le projet `le12emejeu-calendrier`, créer une base Cloud Firestore et activer
   Authentication > Sign-in method > Anonyme. Ne pas activer la suppression
   automatique des comptes anonymes après 30 jours : elle rendrait les
   inscriptions récurrentes difficiles à gérer.
2. Publier le contenu de [firestore.rules](firestore.rules) dans Firestore,
   en suivant les étapes ci-dessous. Ne pas conserver les règles ouvertes du
   mode test. Tester les règles avant de les publier avec les commandes ci-dessous.
   La désactivation d'une réponse pour une séance récurrente nécessite ces
   règles actualisées : les publier avant la nouvelle version du site.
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
Les inscriptions récurrentes restent jusqu'à leur suppression. Si un utilisateur
perd sa session anonyme ou change d'appareil, il ne peut pas récupérer ses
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

## Activités récurrentes

En vue Calendrier, le site affiche le prochain événement sous l'agenda ;
sélectionner un autre événement à venir pour voir son détail et répondre. La
vue Planning permet de répondre directement aux 16 prochains événements.
Un second clic sur une réponse la désactive. Pour une inscription récurrente,
la désactivation ne concerne que la séance choisie : une exception « pas
répondu » est conservée dans Firestore sans modifier les autres séances.

Dans la description de chaque séance concernée dans Google Agenda, ajouter
exactement un marqueur adapté à l'activité :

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
exceptions qui ont leur propre description. Les abonnements sont séparés par
activité et jour de semaine ; seuls les mardis, vendredis et dimanches les
proposent. Une séance sans marqueur reste inscrivable individuellement.
Changer le marqueur d'une activité existante la traite comme une nouvelle
activité et ne transfère pas ses abonnements.

Le workflow [sync-agenda.yml](.github/workflows/sync-agenda.yml) valide les
marqueurs puis synchronise le fichier ICS chaque jour à 4 h UTC ou sur
déclenchement manuel. Un marqueur invalide ou multiple bloque la mise à jour.
La publication du site doit ensuite réussir pour que les changements soient
visibles. Les inscriptions sont liées aux UID et aux identifiants
d'occurrence ICS : supprimer et recréer un événement dans Google Agenda peut
donc lui attribuer une nouvelle identité.

Un abonnement ajoute automatiquement les futures séances correspondantes à
partir du jour de l'inscription. Une réponse ponctuelle « Présent », « Peut-être »
ou « Absent » prend le dessus pour une séance. Annuler cette réponse rétablit
l'abonnement ou l'absence de réponse. L'arrêt de la récurrence prend effet à
partir de la date sélectionnée, sans effacer les réponses ponctuelles. Lors d'un
nouvel abonnement, la réponse ponctuelle de l'événement sélectionné est retirée ;
les autres réponses restent inchangées.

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
