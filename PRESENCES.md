# Présences avec Google Sheets

Le site lit directement le premier onglet du document lié sur la page, sans
copie des réponses dans le dépôt. Le document doit être accessible en lecture
par lien public et modifiable par les personnes autorisées à répondre. Les
prénoms et réponses affichés sur le site sont publics.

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

Les disponibilités sont actualisées au retour sur l'onglet et normalement toutes
les cinq minutes lorsqu'il est visible. En cas d'erreur réseau temporaire ou
d'erreur HTTP 429 ou 5xx, une nouvelle tentative est effectuée après cinq secondes.
Si Google Sheets est inaccessible ou refuse la lecture, le calendrier reste
disponible, le planning affiche les 12 prochains événements et le lien vers le
document est affiché.
La lecture directe dépend de l'accès réseau à Google et des permissions/CORS
appliqués par Google ; elle doit être vérifiée depuis un réseau autorisé.
