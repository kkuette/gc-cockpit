# Le mode appel d'un maire : guide

Ce guide dit ce que fait le mode appel du module `maire` (version 0.24.0), comment l'allumer pour un maire, et ce qui n'est pas encore vu dans un navigateur. Il couvre les deux étapes livrées de #121 :

- **Étape 1 (0.23.x)** : un message tapé en mode appel part marqué « vocal », la réponse du maire est lue à voix haute par la synthèse du navigateur.
- **Étape 2 (0.24.0, #135)** : le **micro**. Le navigateur reconnaît la parole **sur l'appareil**, la page juge la fin de tour et envoie le texte par le chemin d'envoi existant.

Les étapes 3 à 6 (couper la parole au maire en parlant, transcription à part, modèle rapide devant le maire, annonce des travaux de fond) ne sont pas livrées : aucun bouton ne les annonce.

Tout se règle **dans la config de l'instance**, par maire, jamais depuis la page, un message ou une commande. Les noms ci-dessous (`projet-a`, `maire-1`, chemins sous `/srv/`) sont factices.

## 1. La clé `voix`

Absente par défaut. Elle se pose dans l'entrée du maire (celle de `projets`, ou `maire`), comme `relance` et `pieces` :

```jsonc
// Exemple COMMENTÉ, jamais dans un fichier d'exemple livré : à poser après lecture de ce guide.
// "voix": {
//   "gabarit": "/srv/maire-1/gabarit-vocal.md",   // requis ; chemin vu du MAIRE
//   "distantes": true,                            // facultatif : voix de synthèse distantes admises
//   "micro": { "fin_tour_ms": 1200 }              // facultatif : le micro (ou `true` : délai par défaut)
// }
```

| Champ | Forme | Effet |
| --- | --- | --- |
| `gabarit` | chemin absolu, 300 caractères au plus, sans `..`, sans caractère de contrôle, de mise en forme ni de combinaison, sans saut de ligne, sans caractère hors du plan multilingue de base, sans crochet | allume le mode appel : bouton en forme d'onde, marque « vocal » posée par le serveur. Le cockpit **ne lit pas** le fichier et ne vérifie pas qu'il existe : il cite le chemin au maire. |
| `distantes` | `true` seulement (absent ou `false` : éteint) | admet les voix de synthèse **distantes** (le texte prononcé part alors chez l'éditeur du navigateur, le cockpit n'envoie rien). Ne concerne que la **synthèse** : n'ouvre jamais une reconnaissance distante. |
| `micro` | `true`, ou `{ "fin_tour_ms": <entier> }` ; `false` ou absent : pas de micro | allume le micro. `true` = délai de fin de tour par défaut. **Exige `gabarit`.** |

**Délai de fin de tour** (`fin_tour_ms`) : entier de **500 à 5 000 ms inclus**, défaut **1 500 ms**. En dessous de 500 ms une respiration coupe la phrase ; au-delà de 5 s la réponse traîne plus que la cible de 2 s entre l'envoi et la voix. Les bornes et le défaut ont **une seule source**, `modules/maire/regles-micro.ts`, que le serveur et la page lisent.

**Refus au chargement.** Une valeur hors bornes, d'un autre type, une clé de trop, un `micro` sans `gabarit` : le module refuse de charger la config, par un message qui nomme la clé et le maire et **jamais la valeur**. Rien n'est ramené aux bornes en silence. Les textes exacts sont figés par `modules/maire/test/appel-cle.test.ts` et `micro-cle.test.ts`.

**Config de l'instance seulement** : jamais dans `DEFAUTS`, jamais dans un exemple de `deploiement/`. Prise en compte comme toute clé d'un maire (`GESTE=config`, puis relance du Deployment). **Retour arrière** : retirer la clé (ou seulement `micro`), mêmes gestes ; sans `micro`, plus de bouton micro, l'étape 1 reste telle quelle.

**Ce que publie le serveur.** Dans la vue du maire (jamais dans la liste des maires), et seulement avec `appel_permis: true` : `appel_micro`, le délai entier en ms. Clé absente : le champ est **omis** (jamais `false`, jamais `0`), et la vue, les trames et la page sont identiques à l'octet à 0.23.2. La page relit le champ strictement : toute valeur autre qu'un entier dans les bornes veut dire « pas de micro », et l'emplacement libre à gauche du bouton d'appel reste tel qu'il était.

## 2. Ce qui s'envoie, et ce qui ne s'envoie pas

- Le seul chemin d'un texte reconnu vers le maire est la commande **`envoyer`** existante, avec `vocal: true`, comme un message tapé : aucune commande, aucune route, aucun chemin d'écriture nouveaux. Côté serveur, le texte reconnu **est** un texte tapé : mêmes gardes, mêmes bornes ; une phrase reconnue qui commence comme la marque est refusée 400, jamais retirée en silence.
- Hors mode appel, **rien ne part jamais d'office** : le texte reconnu s'ajoute au champ, le user relit et envoie.
- Le journal du cockpit ne porte ni le texte reconnu, ni sa longueur ; aucun résultat partiel ne quitte la page.
- La page **n'ouvre aucun flux audio** : ni `getUserMedia`, ni `enumerateDevices`, ni `MediaRecorder`, `AudioContext`, `AudioWorklet`, `MediaStream`. Le micro est ouvert par la reconnaissance du navigateur et par elle seule. **Il n'y a donc pas de chevron de choix du micro** à cette étape : c'est le micro par défaut du système, et la place du chevron reste libre.
- Aucune dépendance, aucune ressource externe, aucun `innerHTML` dans les fichiers du micro.

## 3. Sur l'appareil, et seulement là : la garde

Un navigateur qui ne connaît pas la propriété `processLocally` accepte pourtant l'affectation `processLocally = true` (elle crée une propriété quelconque) et enverrait le son au service de son éditeur. **Poser la propriété ne prouve donc rien.** La reconnaissance ne démarre que si toutes ces conditions sont vues, **dans cet ordre** :

1. le constructeur de reconnaissance existe (`SpeechRecognition` ou `webkitSpeechRecognition`) ;
2. la propriété `processLocally` existe **sur son prototype** ;
3. la fonction statique `available` existe ;
4. `available({ langs: ['fr-FR'], processLocally: true })` répond `available`, dans une borne de 3 s ;
5. alors seulement : `processLocally = true` (le littéral), puis `start()`.

Dans le doute, **on n'écoute pas**. La garde est rejouée **à chaque démarrage**, relances comprises. Elle n'a **qu'un seul endroit** (`garder`, dans `web/reconnaissance.ts`) ; **un seul fichier** nomme l'interface du navigateur (`web/reconnaissance-navigateur.ts`, l'adaptateur mince, un seul `start()`) ; **un seul appel** `demarrer(` existe ailleurs (dans le contrôleur `web/micro-etat.ts`). Aucun réglage ne lève la garde. La langue est une constante, `fr-FR`.

**Un navigateur qui n'a pas le paquet français.** `available` répond `downloadable` : le bouton le dit et **propose** le téléchargement (`install`), sur un clic du user, jamais d'office ; pendant `downloading` il le dit ; une fois `install` fini, la garde est **rejouée** avant de dire « prêt ». `unavailable` : micro inactif, raison dite.

## 4. Le bouton micro et ses états

Le bouton est dans la barre de saisie de l'onglet Maire (jamais le panneau latéral), à gauche du bouton en forme d'onde, en SVG en ligne. Il existe seulement si le serveur publie `appel_micro` pour ce maire, et il n'est **jamais caché** dans ce cas. Chaque état est dit **en mots**, dans le nom accessible (« micro : <état> ») et dans une ligne d'aide visible : jamais la couleur seule.

| Cas | Mots | Bouton |
| --- | --- | --- |
| avant la réponse du navigateur | vérification… | inactif |
| `available` | prêt | actif |
| `downloadable` | paquet français à télécharger | actif (le clic lance `install`) |
| `downloading` | téléchargement en cours | actif ; un clic relance la garde |
| écoute ouverte | dictée en cours / écoute ouverte | actif (le clic arrête) |
| pas de constructeur, pas de `processLocally` au prototype, pas d'`available` | ce navigateur ne sait pas reconnaître sur l'appareil | inactif, non caché |
| `unavailable` | pas de paquet français sur cet appareil | inactif |
| `available` rejette, ne répond pas dans la borne, ou répond un mot inconnu | pas de réponse du navigateur | inactif |
| erreur `language-not-supported` | français non pris en charge sur cet appareil | inactif |
| `install` rend faux | téléchargement du paquet refusé ou impossible | actif |
| `install` rejette | téléchargement du paquet en échec | actif |
| erreur `not-allowed` | micro refusé | actif (un clic redemande) |
| erreur `service-not-allowed` | reconnaissance refusée par le navigateur | actif |
| erreur `audio-capture` | micro introuvable ou occupé | actif |
| erreur `network` | reconnaissance arrêtée (réseau) | actif ; **aucune relance, aucun repli** |
| code d'erreur inconnu | reconnaissance arrêtée | actif ; aucune relance |
| relances épuisées | plus rien entendu : rouvre le micro | actif |

Un état « arrêté » ne repart **jamais seul** : seul un clic du user relance la garde. Un état « indisponible » se relit au prochain affichage (rechargement de la page). Une erreur **réseau** en mode local est un arrêt, jamais une invitation à réessayer autrement : il n'y a aucun repli sur le service de l'éditeur, y compris après cette erreur.

Pas de raccourci clavier, pas de « appuyer pour parler » : aucun écouteur global de touche (`page-touches.test.ts` reste sans entrée nouvelle).

## 5. Hors mode appel : la dictée

Un clic démarre la dictée, un second clic l'arrête.

- Les résultats **finaux** s'ajoutent à la **fin** du champ courant (`joindre` : une espace si besoin). La position du curseur n'est pas suivie.
- Le résultat **partiel** n'apparaît que dans une ligne distincte sous le champ (« en cours : … », `aria-live="polite"`) ; il n'entre jamais dans le champ et disparaît au final, à l'arrêt, à l'erreur.
- Ce que le user **tape pendant la dictée** n'arrête rien et n'est jamais écrasé : l'ajout se fait sur le contenu courant.
- Le second clic arrête **en douceur** (`stop`) : les finaux reçus avant la fin de session s'ajoutent, rien après ; sans fin de session dans les 2 s, la session est abandonnée.
- **Envoyer** le champ (Entrée ou bouton) pendant la dictée arrête l'écoute tout de suite (`abort`) ; le partiel est jeté.
- **Jamais d'envoi d'office** : en dictée, le contrôleur n'appelle jamais la sortie d'envoi.

## 6. En mode appel : la conversation

Ouvrir l'appel **n'ouvre pas** l'écoute. Un clic sur le micro ouvre l'écoute (il sert de bouton « muet ») ; un second clic la ferme, le tour en cours est jeté, la voix du maire n'est pas touchée.

**Fin de tour.** Une fonction pure à état, à horloge injectée (`web/fin-de-tour.ts`). Un tour finit quand il y a un texte **final** non vide **et** que rien de nouveau (ni partiel ni final) n'est arrivé depuis le délai de fin de tour. Tant que des résultats arrivent, le délai repart : une phrase hésitante n'est pas envoyée à moitié. Les morceaux finaux d'un même tour sont réunis par une espace en **un seul** message.

- *Exemple, délai de 1 500 ms* : un final « je voudrais savoir » à t = 0, un partiel à t = 1 400, le final « je voudrais savoir si c'est fini » à t = 2 600 : rien n'est envoyé avant t = 4 100, puis un seul message « je voudrais savoir si c'est fini ».
- **Double final** : un même résultat rejoué pour la même clé remplace le précédent (un seul morceau) ; deux résultats distincts de même texte (« oui » puis « oui ») restent deux morceaux et font **un** envoi.
- Un tour de blancs seuls n'envoie rien. Un tour, un envoi : le tour suivant repart de zéro.
- La fin d'une session du navigateur au milieu d'un tour perd le partiel non final, garde les finaux ; la reprise continue le même tour.

**Suspension pendant la voix.** Sans cela la page entendrait sa propre voix. Dès que la synthèse a au moins une phrase en file ou en cours, **ou** qu'un envoi est en vol, l'écoute est abandonnée tout de suite. Le texte **final** du tour entamé est **rendu au champ** (jamais envoyé, jamais perdu : une demi-phrase gardée puis complétée après la réponse mêlerait deux intentions en un ordre), le partiel est jeté. Quand la voix s'est tue et que plus aucun envoi n'est en vol, l'écoute reprend après une **garde de 500 ms** (assez pour ne pas capter la queue de la voix) ; une voix qui revient pendant la garde l'annule. Pour que l'écoute ne reparte pas d'un envoi refusé sans que le user le sache, la suspension posée par un envoi est levée à la fin de la commande, réussie ou refusée. **Une suspension par porteur** : chaque `Chat` tient sa propre `Occupation` auprès du `Micro` de l'onglet (`Micro.occupe(oui, porteur)` garde l'ensemble des porteurs) ; au démontage ou au changement de maire, son occupation se ferme et ne relâche que ce qu'elle tenait, sans toucher à la suspension d'un autre — une fin d'envoi tardive d'un maire démonté ne rouvre donc jamais l'écoute pendant la voix d'un autre maire.

**Relances.** Le navigateur s'arrête parfois de lui-même (silence long, fin de session). Tant que l'écoute est voulue et non suspendue, la page relance, après un recul de 250 ms doublé à chaque relance sans résultat, plafonné à 4 s ; **après 5 relances sans résultat**, l'état devient « plus rien entendu : rouvre le micro ». La page demande le mode continu avec résultats partiels, et **enchaîne des sessions** quand le navigateur s'arrête : si le mode continu ne tient pas sur l'appareil, le comportement est le même et la fin de tour ne dépend pas des sessions. Un arrêt **voulu** incrémente un jeton : les fins et erreurs tardives de la session coupée sont ignorées, jamais prises pour un arrêt spontané ; le jeton est relu **après** chaque attente (réponse d'`available`, recul, garde de reprise) : un arrêt voulu pendant l'attente n'est jamais suivi d'un démarrage.

**Arrêts immédiats, tour jeté (rien rendu, rien envoyé)** : fermeture de l'appel, changement de maire, démontage de l'onglet, réglage retiré par le serveur, page cachée ou fermée. **Au retour de la page, l'écoute ne reprend pas** : le user rouvre le micro. Conséquence à connaître : « je fais autre chose pendant l'appel » coupe l'écoute (la voix, elle, continue comme à l'étape 1). Sans cela, un ordre pourrait partir d'une page en arrière-plan. Un seul maire est écouté par onglet : cliquer sur le micro d'un autre maire arrête le premier.

**Ce qui s'affiche avant l'envoi.** La ligne « en cours » montre ce que la reconnaissance entend (finaux et partiel) ; le message envoyé apparaît ensuite dans le fil comme une bulle « vocal » ordinaire.

**Ce qui ne part pas, et revient au champ avec sa raison** : un texte reconnu quand une question est ouverte, quand une invite ou une approbation attend, quand un dialogue est ouvert, ou pendant un téléversement ; un texte qui se lit comme une commande (`/` ou `!`) : « une commande ne part pas à la voix » (elle partirait sans `vocal`, donc hors de la garde du mode appel). Ces états sont lus **au moment de l'envoi**, pas au moment du clic. Un refus du serveur se comporte comme pour un message tapé : texte rendu au champ, erreur affichée, **jamais renvoyé d'office** ; l'écoute reprend.

## 7. La mesure du délai

La page garde en mémoire (les vingt dernières, **rien n'en part au serveur**) le délai « envoi → début de la voix » de l'étape 1, en trois parts (envoi → remise, remise → bloc, bloc → voix). Un tour **parlé** ajoute une part : **parole → envoi**, de l'instant du **dernier résultat** reçu jusqu'à l'envoi. En pratique c'est le délai de fin de tour plus la latence de la page : il sert à **régler `fin_tour_ms`**, ce n'est pas un délai de reconnaissance.

Le texte de la mesure ajoute ` · parole → envoi x,x` après la parenthèse, seulement pour un tour parlé. Le bouton « copier les mesures » donne une ligne par mesure, des nombres séparés par des tabulations : **total, envoi → remise, remise → bloc, bloc → voix**, plus une **cinquième colonne**, parole → envoi, **seulement** aux lignes d'un tour parlé (virgule décimale, champ vide pour une part inconnue, ni en-tête ni message). Sans micro, texte, copie et mesures sont identiques à l'octet à l'étape 1. Une mesure n'est valable que si le maire était au repos à l'envoi ; sinon la page affiche « non mesuré : le maire travaillait encore à l'envoi » et la tient hors des nombres copiés. **La cible du user est de moins de 2 s** entre l'envoi et le début de la voix ; c'est cette mesure, lue sur une vraie instance, qui dira s'il faut un modèle rapide devant le maire (étape 5).

## 8. La politique d'en-têtes

Le cœur envoie un en-tête `Permissions-Policy` **constant**, qui ne dépend ni de la config ni d'un module :

- **toute réponse admise** (document de la page, scripts, styles, API) : `microphone=(self), on-device-speech-recognition=(self)`, ces deux directives et rien d'autre ;
- **toute réponse de `/cadre/`** (succès, 403 « adresse expirée », 404) : `microphone=(), on-device-speech-recognition=()`, posée en première instruction du gestionnaire ; elle **remplace** celle de la page (même mécanisme que la politique de contenu).

Sans l'en-tête, la valeur par défaut de ces directives est déjà « la page elle-même » : l'en-tête **fixe** cette valeur, il ne l'élargit pas. **Les documents de `/cadre/` (les planches) ne peuvent jamais obtenir le micro**, tenus par trois choses : l'origine opaque du bac à sable (`sandbox="allow-scripts"` sans `allow-same-origin`), **aucun attribut `allow`** sur un `<iframe>` de la page, et l'en-tête de refus.

La politique de contenu (`cspPage`, `cspCadre`) **n'a pas changé d'un octet**. La recette de l'étape 1 qui figeait l'**absence** de `Permissions-Policy` (E-29, dans `serveur/test/securite-appel-vocal.test.ts`) fige maintenant la **valeur exacte** de la page, et refuse toujours tout autre en-tête `permissions-policy`/`feature-policy`. C'est un déplacement de la valeur figée, pas un assouplissement, et le seul endroit où une recette de sécurité existante change à cause de cette étape. Le nom de la directive `on-device-speech-recognition` est celui de la documentation relevée ; un navigateur qui ne le connaît pas l'ignore avec un avertissement et garde la valeur par défaut : rien ne casse. Voir la liste « non vu » plus bas.

## 9. Recettes qui gardent tout cela

- `serveur/test/securite-micro.test.ts` : M-1 (jamais hors de l'appareil), M-2 (ordre de la garde), M-3 (un seul fichier, un seul `start()`, aucun flux audio), M-4 (clé absente : vue, page, deux maires), M-5 (clé absente : aucune interrogation), M-6 (le texte reconnu n'a aucun privilège), M-7 (jamais d'envoi d'office en dictée, jamais de blancs, jamais deux envois), M-8 (`DEFAUTS` et exemples sans `micro`), M-9 et M-10 (valeurs exactes de l'en-tête), M-11 (aucun `allow`), M-12 (aucune ressource externe, `package.json` inchangé). M-5 et une partie de M-6 sont des **lectures de code**, pas des comportements joués.
- Essais de module : `micro-cle`, `fin-de-tour`, `micro-etat`, `micro-garde`, `micro-sorties`, `micro-page`, `voix-parole`, `appel-mesure-parole` (dans `modules/maire/test/`), avec une reconnaissance factice, un faux constructeur de navigateur et une horloge injectée (`fixtures-micro.ts`, `fixtures-voix.ts`). Aucun essai ne dépend d'un délai fixe.
- Références `reference-93`, `-101` et `-114` : **non régénérées** (clé absente = identique à l'octet).

## 10. Le risque, tel quel : NON FERMÉ

**Le maire agit sans demander de permission : un message envoyé est un ordre.** En mode appel, une phrase **mal reconnue**, ou la voix de **quelqu'un d'autre dans la pièce**, part comme un ordre à la fin du tour. Les seules parades de cette étape sont :

1. l'**affichage de ce qui est reconnu** pendant qu'on parle (la ligne « en cours ») ;
2. le **bouton qui coupe l'écoute** (le même que celui qui l'ouvre) ;
3. l'**arrêt de l'écoute** dès que la page n'est plus au premier plan.

Ce n'est pas une fermeture du risque : rien n'empêche un ordre mal compris de partir si le user ne regarde pas la ligne ou ne coupe pas à temps. Les étapes suivantes de #121 (confirmation, transcription à part) n'existent pas encore. Allumer `voix.micro` pour un maire est une décision d'administrateur, maire par maire, qui accepte ce risque.

## 11. Non vu dans un navigateur

Un pod n'a ni micro ni navigateur. **Joué** : les essais automatiques ci-dessus, contre une reconnaissance factice, un faux constructeur de navigateur et une horloge injectée ; une instance d'essai sans navigateur, dont on a relu les en-têtes de la page et de `/cadre/` et la vue de deux maires. **Non vu dans un navigateur**, donc **à essayer par le user** (rien de ceci n'est « vérifié ») :

- que le **français existe** sur l'appareil, et ce que répond `available` (aucune liste officielle des langues n'a été trouvée) ;
- que **`available` n'ouvre pas le micro** (la documentation le laisse entendre, non établi) ;
- le **téléchargement du paquet** (`install`, sur un clic) et ses trois issues ;
- la **demande de micro** : à chaque session ou une fois par site, et si elle revient après une relance ;
- la tenue réelle du **mode continu** et des **résultats partiels** sur l'appareil, la durée d'une session avant un arrêt spontané, les arrêts spontanés réels ;
- la **qualité** de la reconnaissance, la ponctuation et les majuscules ;
- le **délai de fin de tour sur de vraies phrases** (le réglage de `fin_tour_ms`) ;
- la **reprise de l'écoute après la voix** et l'**écho** (la reconnaissance entend-elle la synthèse malgré la suspension et la garde de 500 ms) ;
- l'**effet réel de l'en-tête** de permissions sur les deux directives et le **nom de directive accepté** (`on-device-speech-recognition`) ;
- le clic, l'état enfoncé du bouton et le rendu de la ligne « en cours ».

Pas de chevron : le micro est celui par défaut du système.

## 12. Dépannage rapide

- **Pas de bouton micro** : `voix.micro` absente pour ce maire, ou `voix.gabarit` absente ; ou on est dans le panneau latéral (le micro n'y est jamais).
- **Bouton inactif** : lire les mots à côté ; « ce navigateur ne sait pas reconnaître sur l'appareil » veut dire que le navigateur n'a pas `processLocally` : c'est la garde, pas une panne.
- **« micro refusé »** : l'autorisation du navigateur ; un clic redemande.
- **L'écoute s'est coupée quand j'ai changé d'onglet** : voulu (§6) ; rouvrir le micro.
- **Le config refuse de charger** : le message nomme la clé et le maire, jamais la valeur ; relire §1.
- **Retour arrière** : retirer `micro` (ou `voix`), `GESTE=config`, relancer le Deployment.
