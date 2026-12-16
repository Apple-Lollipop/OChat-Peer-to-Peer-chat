# Ochat sur iPhone personnel

**Objectif de l’essai** — Utiliser Ochat sur un iPhone 15 Pro sous iOS 27.3, PC éteint. Le coffre et le client réseau s’exécutent sur le téléphone. Le Mac de compilation est fourni par GitHub Actions. Aucun abonnement Apple ni serveur Windows permanent n’est prévu pour cet essai.

**Utiliser un compte Ochat de test distinct de celui du PC.** L’export chiffré se fait dans **Réglages → Compte**. Tester la restauration depuis l’écran de compte verrouillé dans une installation vierge avant toute migration. Supprimer l’application peut effacer le compte et son historique. La clé de récupération permet de réinitialiser le mot de passe du coffre présent sur cet appareil. Elle ne reconstitue pas un coffre perdu.

## Mettre à jour Ochat sur l’iPhone

Le build 28 corrige la demande de mot de passe au retour d’un partage quand iOS recharge l’interface et que la session native est toujours ouverte. Ochat retrouve l’appel, le bouton d’arrêt du partage et la sortie audio en cours. Aucun mot de passe n’est enregistré. Après un vrai verrouillage du coffre ou un redémarrage du processus, le mot de passe reste exigé. Le mode de connexion du compte reste inchangé à la mise à jour. **Conserver l’application installée** pour préserver le coffre. Garder le même compte Apple et la même méthode de signature.

1. Brancher et déverrouiller l’iPhone. Lancer AltServer sur le PC.
2. Avec la [méthode USB d’AltServer](https://faq.altstore.io/release-notes/altserver), maintenir **Maj** pendant le clic sur l’icône AltServer près de l’horloge Windows. Choisir **Sideload .ipa…**, puis l’iPhone et le fichier `releases/iOS/Ochat/Ochat-0.0.10-28-unsigned.ipa`. Si l’installation précédente a été faite dans AltStore Classic, importer ce même IPA via **My Apps → +** avec AltServer accessible.
3. Rouvrir Ochat et vérifier que l’identité, les contacts et les messages sont présents. Si une seconde icône apparaît ou si Ochat propose de créer un compte, conserver les deux installations et vérifier l’identifiant signé et le compte Apple avant de poursuivre.

### Tester le passage à une autre app

1. Autoriser les notifications d’Ochat sur l’iPhone. Dans **Réglages → Notifications** d’Ochat, envoyer une alerte de test. Vérifier aussi les réglages de concentration et le contenu visible sur l’écran verrouillé.
2. Ajouter un ami et accepter sa demande. Sur les deux comptes, le nom doit apparaître dans **Messages privés** avant le premier message.
3. Démarrer un appel privé avec Ochat affiché, passer à l’app Horloge, continuer à parler puis revenir dans Ochat. Refaire le test dans un salon vocal. Une interruption réelle de la session audio par iOS peut arrêter le son.
4. Sur iOS 27, en appel, toucher le bouton écran. Choisir **Contenu partagé → Tout l’écran → Choisir avec iOS**. Valider le sélecteur d’iOS et confirmer **Partager tout l’écran** dans l’aperçu privé. Ouvrir Horloge et vérifier que l’autre pair voit défiler les secondes. Arrêter la diffusion avant d’ouvrir des données personnelles.
5. Le mode **Tout l’écran** est expérimental avec AltStore. L’[exemple d’Apple](https://developer.apple.com/documentation/screencapturekit/capturing-screen-content-on-ios) déclare une capacité de signature pour la capture. Si [iOS refuse le profil](https://developer.apple.com/documentation/screencapturekit/scstreamerror/code/missingentitlements), choisir **Ochat uniquement**. Aucune autre source n’est partagée automatiquement.
6. Pendant que le chronomètre tourne, revenir dans Ochat. Vérifier que le partage et le vocal sont actifs, que la sortie audio choisie est inchangée et qu’aucun mot de passe n’est demandé. Arrêter le partage depuis Ochat en gardant l’appel. Si une ancienne version affiche une demande de mot de passe, arrêter la diffusion depuis iOS avant toute saisie.
7. Pour masquer les autres apps, garder **Ochat uniquement**. Ce mode s’arrête en quittant Ochat. Il reste le seul disponible avant iOS 27. Le choix de partager l’écran entier n’est pas mémorisé.

**Limite de réception** — Quand iOS laisse la session active, Ochat peut signaler un appel, un message ou une demande d’ami. Quand iOS suspend ou ferme Ochat, une connexion P2P seule ne peut pas réveiller l’app. Rouvrir Ochat pour reprendre la connexion. Un appel manqué peut déjà être terminé.

### Activer Tor dans Ochat

1. Terminer l’appel ou le transfert en cours. Dans Ochat, ouvrir **Réglages → Confidentialité**, activer **Utiliser Tor** et toucher **Enregistrer**.
2. Ochat ferme la session pour changer de connexion. Déverrouiller le même compte avec son mot de passe Ochat et garder l’app au premier plan. Le premier démarrage peut prendre un moment.
3. Revenir dans **Confidentialité**. **Connexion à Tor** indique une attente. **Tor est actif** indique qu’Ochat a réussi à ouvrir une connexion par Tor. Un contact peut encore être hors ligne.
4. Essayer un message dans les deux sens avec le compte de test du PC, puis un appel. Si le code de contact n’est pas encore disponible, attendre la connexion au relais et réessayer.

Tor est désactivé par défaut. Une fois activé, Ochat utilise son client Tor intégré pour les relais de discussion et les requêtes web de l’app. Si Tor est indisponible, ces échanges attendent ou échouent sans basculer en direct. Pour revenir à la connexion précédente, désactiver **Utiliser Tor**, enregistrer et déverrouiller le compte.

Les contacts voient toujours l’identité Ochat et peuvent voir que Tor est activé. Les appels peuvent avoir davantage de retard. Safari et les autres apps utilisent leur propre connexion. Avant d’ouvrir un lien à l’extérieur, Ochat propose de le copier ou de confirmer son ouverture.

### Vérifier la correction audio

1. Si Ochat est déjà autorisé dans **Réglages → Confidentialité et sécurité → Microphone**, conserver ce réglage. Garder Ochat ouvert pendant l’essai.
2. Sans écouteurs, décrocher un appel privé du PC. Parler dans les deux sens pendant une dizaine de secondes. Désactiver puis réactiver le haut-parleur et vérifier que le son continue de passer dans les deux sens.
3. Raccrocher puis rejoindre le même salon vocal sur les deux appareils. Répéter la bascule avec le micro coupé, puis le réactiver et vérifier la voix dans les deux sens.

### Prendre en main les nouveautés

- **Groupe** — Ouvrir le groupe puis toucher le chevron en haut à gauche. Dans **Salons vocaux**, choisir le salon où les autres sont connectés et confirmer. Pour changer de salon, rouvrir le panneau.
- **Sortie audio** — En appel, le bouton haut-parleur se trouve entre le casque et la caméra. Le désactiver pour revenir à l’écouteur ou au casque. Le micro coupe la voix envoyée, le casque coupe l’écoute. Le bouton rouge termine l’appel.
- **Message vocal** — Hors appel, toucher le micro près du champ de texte puis **Terminer l’enregistrement**. Réécouter et choisir **Envoyer le message vocal** ou **Abandonner**. Durée maximale de trois minutes. Sur une note reçue, choisir l’écouteur avant la lecture pour une écoute discrète.
- **Médias** — Toucher **GIF** pour parcourir RisiBank et les favoris, ou **+** pour ajouter une image ou un fichier. En appel, le partage n’inclut pas le son système.

Les sorties physiques, la caméra, le partage et la sauvegarde restent à vérifier sur téléphone. Utiliser une note sans contenu privé pour tester le son à faible volume.

### Tester un appel PC → iPhone

1. Ouvrir le compte de test sur l’iPhone et le laisser à l’écran. Utiliser un casque sur le PC pour éviter l’écho. Désactiver le mode silencieux de l’iPhone pour écouter la sonnerie.
2. Depuis le PC, appeler le compte de l’iPhone dans une conversation privée. Même dans une autre discussion, Ochat doit afficher le nom de l’appelant et les boutons **Refuser** et **Accepter**. Annuler côté PC et vérifier que la fenêtre disparaît.
3. Rappeler, toucher **Accepter** et autoriser le micro à la première demande. La sonnerie seule ne déclenche aucune demande d’accès au micro. Après un refus d’autorisation, activer Ochat dans **Réglages → Confidentialité et sécurité → Microphone** puis réessayer.
4. Parler à tour de rôle, couper puis réactiver le micro, raccrocher et renouveler le test depuis l’iPhone. Vérifier également **Refuser** et **Rejoindre avec le micro coupé**.

Ouvrir Ochat pour décrocher. Le mode audio en arrière-plan concerne un appel déjà engagé. Il ne maintient pas la connexion indéfiniment quand le téléphone est au repos.

## Première installation

Les fichiers `.ipa` sont des archives **non signées** pour appareil ARM64. Les ouvrir dans Safari ou depuis un PC ne suffit pas à installer les applications. Les sept jours de validité commencent à la création du profil Apple. Les fichiers peuvent attendre sur le PC. Les compteurs sont facultatifs et servent à tester la mise à jour avant la création d’un compte.

| Ordre | Dossier sous `releases/iOS` | Rôle |
|---|---|---|
| 1 | `Probe/OchatProbe-0.1.0-1-unsigned.ipa` | Compteur jetable, sans compte ni messagerie |
| 2 | `Probe/OchatProbe-0.1.0-2-unsigned.ipa` | Mise à jour du même compteur |
| 3 | `Ochat/Ochat-0.0.10-28-unsigned.ipa` | Appels, partage, notifications locales, messages, médias et Tor facultatif |

Chaque dossier contient `SHA256SUMS.txt`. Pour comparer une empreinte sur Windows, ouvrir PowerShell dans le dossier contenant l’IPA et utiliser `Get-FileHash *.ipa -Algorithm SHA256`.

## Installation gratuite depuis Windows

### Préparer AltStore Classic

1. Suivre la [procédure Windows officielle d’AltStore Classic](https://faq.altstore.io/altstore-classic/how-to-install-altstore-windows). Elle indique [iTunes du Microsoft Store](https://apps.microsoft.com/detail/9pb2mz1zmb1s) puis **AltServer pour Windows**. Elle ne demande plus iCloud pour installer Classic. Choisir **Classic** pour l’import des IPA.
2. Connecter l’iPhone déverrouillé au PC par USB et confirmer la confiance. Ouvrir iTunes et activer la synchronisation Wi-Fi. Lancer AltServer sur le PC et autoriser l’accès au réseau privé si nécessaire.
3. Depuis l’icône AltServer de la zone de notification, choisir **Install AltStore**, puis l’iPhone. Utiliser un compte Apple gratuit. Entrer les identifiants uniquement dans les logiciels locaux de confiance. Ne jamais les mettre dans Ochat, le dépôt, les journaux ou GitHub Actions.
4. Sur l’iPhone, approuver le profil correspondant dans **Réglages → Général → VPN et gestion de l’appareil**. Activer **Réglages → Confidentialité et sécurité → Mode développeur**, redémarrer et confirmer si iOS le demande. Ouvrir AltStore Classic, autoriser le réseau local et utiliser le même compte Apple.
5. Laisser l’option **Randomize Bundle IDs** désactivée pour ce test de mise à jour. [Cette option expérimentale](https://faq.altstore.io/release-notes/altstore) peut changer l’identifiant d’une app. Garder la même méthode et le même compte pour les mises à jour.

[Apple limite le profil gratuit](https://developer.apple.com/help/account/basics/about-your-developer-account) à trois apps par appareil. Classic, le compteur et Ochat utilisent les trois places. Le compteur peut être supprimé après validation. Le compte Apple signe les apps. Il ne sert jamais à déverrouiller un compte Ochat.

### Vérifier qu’une mise à jour conserve les données

1. Transférer les IPA vers l’app **Fichiers** de l’iPhone, par exemple via iCloud Drive si déjà utilisé. Si les IPA sont regroupés dans un ZIP, toucher l’archive dans Fichiers pour la décompresser. Conserver les fichiers `.ipa` intacts. Avec AltServer accessible, ouvrir **My Apps → +** dans Classic et sélectionner uniquement le premier IPA du compteur.
2. Ouvrir **OchatProbe** et appuyer cinq fois sur **Ajouter 1**. Fermer l’app, débrancher le câble, éteindre le PC et rouvrir le compteur. Il doit afficher **5**.
3. Rallumer le PC avec AltServer. Dans **My Apps**, utiliser **Refresh All** puis rouvrir le compteur. Contrôler que la valeur est toujours **5**.
4. Importer le deuxième IPA **sans désinstaller le premier**. La version affichée doit finir par `.2` et la valeur rester **5**. Si un deuxième compteur apparaît ou si la valeur revient à zéro, arrêter ici et vérifier le compte et l’identifiant signés.

Si l’import dans Classic échoue, [AltServer documente une solution USB](https://faq.altstore.io/release-notes/altserver). Maintenir **Maj** pendant le clic sur son icône puis utiliser **Sideload .ipa…**. Dans ce mode, refaire manuellement l’installation chaque semaine. Recommencer l’essai avec le compteur avant d’utiliser cette méthode pour Ochat.

### Vérifier l’autonomie d’Ochat

1. Importer l’IPA **Ochat** dans Classic comme le compteur. Ouvrir l’app en mode avion et créer une identité d’essai. Conserver la clé à part. Verrouiller le compte, essayer un mot de passe erroné, puis le bon. Fermer et rouvrir l’app.
2. Reconnecter l’iPhone. L’accès au réseau local sert aux connexions directes. Vérifier également que son refus laisse le coffre accessible. Échanger un identifiant de contact ou une invitation avec une autre identité Ochat sur un appareil indépendant.
3. **PC personnel éteint, câble débranché, iPhone en 5G**, ouvrir le même compte et envoyer un texte à ce correspondant connecté. Recevoir une réponse. Vérifier un privé puis deux canaux texte de groupe. Entrée ajoute une ligne et **Envoyer** transmet le texte.
4. Vérifier le brouillon en rotation avec clavier ouvert, l’aperçu masqué dans le sélecteur d’apps, la reprise après veille et les transitions Wi-Fi → 5G → Wi-Fi. Rouvrir l’app après fermeture forcée. Contrôler l’ordre, les accusés, les non-lus et l’absence de doublons.

Un échange avec le seul client du PC personnel ne prouve pas l’autonomie PC éteint. Les deux pairs doivent être joignables. Les relais Iroh ne conservent pas le courrier d’un destinataire absent. [iOS peut suspendre l’app](https://developer.apple.com/forums/thread/685525) en arrière-plan. Garder Ochat ouvert pour recevoir en direct. En cas d’envoi différé, laisser également l’expéditeur revenir en ligne.

### Renouveler à J+5 ou J+6

- Pour un IPA installé directement avec **Sideload .ipa…**, refaire cette installation manuellement avec le même compte Apple, sans supprimer Ochat.
- Pour une app gérée dans Classic, démarrer AltServer sur le PC, brancher l’iPhone ou rejoindre le même Wi-Fi. Ouvrir [My Apps](https://faq.altstore.io/altstore-classic/your-altstore), toucher **Refresh All** et vérifier la nouvelle échéance pour Classic et Ochat. Le renouvellement normal réutilise la version installée.
- Comparer identité, contacts et historique, puis refaire l’échange en 5G **après le septième jour initial**. Réserver tout test d’expiration volontaire au compteur jetable.
- Après sept jours sans renouvellement, le lancement peut être bloqué. Rétablir Classic avec le même compte si nécessaire et renouveler Ochat sans le supprimer. Ne jamais supprimer l’app pour tenter de réparer la signature.

L’installation, les messages privés et la conversation vocale en privé ont été vérifiés sur iPhone avec les versions précédentes. La persistance du coffre après renouvellement hebdomadaire reste à confirmer en conditions réelles.

## État de validation du 16 décembre 2026

| Contrôle | Résultat et limites |
|---|---|
| Reprise de session | [Build 28 pour appareil](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/actions/runs/49867318163/job/153667869780), révision `0e277f3`, ARM64 et SDK 27.1. Identifiant conservé, modes audio et capture et commande de reprise vérifiés. Empreinte SHA-256 vérifiée sur Windows `4d0081695271f8d2cf02ee7cabaafddddbc0ac343fc7953564fa9c5edd97f1f9`. |
| [Rechargement du document sur iOS 27.2](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/actions/runs/49867318163/job/153698838592) | Sur iPhone 15 Pro simulé, le même compte est revenu sans mot de passe ni restitution de la clé de récupération. Après verrouillage volontaire, la reprise a été refusée. Après redémarrage du processus, mot de passe exigé et historique retrouvé. Les contrôles HTTPS et relais via Tor et les parcours tactiles WebKit 27.2 ont réussi. L’essai du plein écran nécessite un appareil physique. |
| Arrière-plan sur iPhone | [Build 26 pour appareil](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/actions/runs/49677544848/job/153017850851), révision `0b76d7b`, Xcode et SDK 27.1, ARM64 et iOS 17 minimum. Les deux modes d’arrière-plan audio et capture sont présents, le chargement de ScreenCaptureKit est conditionnel. Même identifiant `app.ochat.ios` qu’au build 21. Empreinte SHA-256 de l’IPA non signé vérifiée sur Windows `3dd93cc998bbdd67e8a86780789cd22c72a073a16544f9c3eb2793c9c4d6e01e`. |
| [iPhone 15 Pro simulé sous iOS 27.2](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/actions/runs/49677544848/job/153017850371) | Au build 26, deux messages P2P, affichage de deux appels, annulation à distance, refus du micro et fermeture de l’appel. Au second lancement, compte et messages restaurés, refus du micro pour le salon et la note vocale. Navigation tactile WebKit 27.2 réussie en français et anglais. Le test de sélection de conversation reproduit la fermeture prématurée d’un appel constatée sur les essais précédents et vérifie le correctif. |
| Tor sur simulateur | Le service de contrôle du projet Tor a confirmé une requête HTTPS via Tor. Le compte a obtenu un code de contact via un relais, sans transport IP direct. Identité et historique conservés après désactivation. Un échange de messages et un appel entre deux appareils via Tor restent à vérifier. |
| Contrôles mobiles | Les parcours WebKit et Chromium utilisent un pont de test en français et anglais. Le passage en arrière-plan préserve le vocal et le partage intégral confirmé. La caméra et la capture limitée à Ochat s’arrêtent. Un refus de la signature ne démarre pas une autre source. Une bannière Ochat produite pendant une diffusion masque l’identité et le contenu du message. |
| Compteur | [Construction sur Mac hébergé](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/actions/runs/49508775171/job/152417730695). Deux IPA appareil et leurs empreintes SHA-256 vérifiés sous Windows. [Mise à jour sur iOS 27.2](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/actions/runs/49513137294/job/152432800947) réussie, compteur conservé à 37 après passage au build 2. |
| IPA de messagerie | [Build 7](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/actions/runs/49511018264/job/152425474009), révision `d8f82b0`. Aucun accès caméra ou microphone demandé. |
| IPA avec appels | [Build 11](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/actions/runs/49630701210/job/152850682568), révision `a2cc36e`, Xcode 26.6 et SDK 26.5. ARM64, iOS 17 minimum, même identifiant `app.ochat.ios`, réseau local et microphone déclarés, sans accès caméra. Empreinte SHA-256 et absence des marqueurs du simulateur vérifiées sous Windows. |
| Correctif des appels | [Build 21](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/actions/runs/49655373951/job/152939157279), révision `5d081af`, Xcode et SDK 27.1. Identifiant et autorisations identiques au build 19. Empreinte SHA-256 de l’IPA non signé vérifiée sur Windows `0d56d16c595594e5004b80f1e4156f82874c152279de0433f3b73cc037086022`. Les tests du cœur injectent les notifications de changement de sortie de CPAL sur les flux d’entrée et de sortie et vérifient que le vocal reste actif en privé et en groupe. Les vrais échecs de périphérique restent détectés. |
| IPA mobile | [Build 19](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/actions/runs/49649963855/job/152919743750), révision `618d0be`, Xcode et SDK 27.1. ARM64, iOS 17 minimum, même identifiant `app.ochat.ios`, autorisations de réseau local, de microphone et de caméra. Le code de l’application est identique à celui du simulateur du build 16. Les changements entre les deux concernent la documentation et la sélection des machines et caches de compilation. Empreinte SHA-256 vérifiée sur Windows pour l’IPA non signé `b1fb69c8305dc02b4a5c9030e3dee688cee7a24f3d72276540fb30949ef65b23`. |
| Groupe et notes sur simulateur | [Scénario natif et tactile du build 16](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/actions/runs/49641317740/job/152888705789) rejoué avec succès sur le [build 21](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/actions/runs/49655373951/job/152939158073). Deux lancements validés sur iPhone 15 Pro simulé, iOS 27.2, Xcode 27.1. Après récupération de l’historique, le groupe est créé et le refus du micro empêche l’entrée en vocal et l’enregistrement sans laisser de session active. Le parcours WebKit 27.2 en français et anglais utilise un pont natif simulé pour les appels, les notes, les GIF et les fichiers. |
| Appels sur simulateur | [Test natif du build 11](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/actions/runs/49630701210/job/152850683145) réussi sur iPhone 15 Pro simulé. Le premier appel affiche les deux boutons et disparaît à l’annulation distante. Le deuxième vérifie la réponse avec le micro interdit par iOS puis le refus local. Les deux messages sont retrouvés après relance. La conversation privée a ensuite été confirmée sur appareil avec le build 11. |
| Messagerie sur simulateur | [Test natif iPhone 15 Pro](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/actions/runs/49511018264/job/152425473368) sous iOS 27.2 avec Xcode 27.1, puis navigation WebKit 27.2 sur Mac. Les deux tests ont réussi. Création et verrouillage du coffre, mauvais mot de passe refusé, deux messages échangés entre pairs locaux par le cœur Rust et retrouvés après arrêt et relance. |
| Même SDK que l’IPA | [Contre-vérification iOS 26.5](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/actions/runs/49515650750) sur iPhone 15 Pro simulé. Le compteur a survécu à la mise à jour et Ochat a retrouvé les messages après relance. |
| Interface sous Windows | Les 360 tests JavaScript ont réussi. Les simulations Android et iOS contrôlent la navigation, le positionnement et la réduction des animations. Les parcours iPhone en français et anglais passent dans WebKit et Edge, y compris les appels depuis l’accueil et une autre discussion, le clavier et la rotation. |
| Rust sur Windows | 40 tests du client et un test avec deux pairs, 168 tests actifs du cœur. Le contrôle en ligne de RisiBank a aussi réussi. Les tests d’intégration couvrent les salons, le transfert des notes vocales, leur conservation chiffrée et la suppression après reconnexion. |
| iPhone physique | Messages privés au build 7 et appel vocal privé au build 11 confirmés. Au build 19, échec en privé et en groupe malgré le micro autorisé. Le retour d’usage de la version précédente confirme le partage hors de l’application et Tor. Sur le build 28, vérifier la reprise de l’appel et les commandes de partage, la sortie audio et le verrouillage volontaire. Les alertes en veille, le Bluetooth, les sauvegardes, la 5G et le renouvellement restent à tester sur téléphone. |

## Ce qui a été implémenté

- **Compilation** — [Workflow iOS](../.github/workflows/ios.yml) et [construction des deux cibles](../.github/workflows/ios-build.yml) sur des Mac ARM64 hébergés. Pour ce [dépôt public](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat), les [machines standard de GitHub Actions](https://docs.github.com/en/billing/concepts/product-billing/github-actions) sont gratuites. Le budget doit être réexaminé en cas de passage en privé.
- **Appareil** — [OchatProbe](../scripts/ios/probe/) utilise `app.ochat.probe`. [Ochat](../src-tauri/tauri.ios.conf.json) utilise `app.ochat.ios` et cible iOS 17 ou ultérieur. Chaque app possède son propre stockage. Seuls les IPA non signés et leurs empreintes sont conservés trois jours sur GitHub. Les copies locales n’expirent pas.
- **Compte** — La [couche native](../src-tauri/src/lib.rs) ouvre le coffre chiffré `profile-v2` dans le répertoire privé de l’app. Le [code UIKit](../src-tauri/native/ios_privacy.m) masque la vue à la perte d’activité et limite la copie de la clé de récupération à cet appareil pendant 60 secondes. Seul le document local de la fenêtre principale peut appeler les [commandes iOS](../src-tauri/src/ios_commands.rs).
- **Interface** — [Navigation mobile](../ui/mobile.js), [comportements iPhone](../ui/ios.js) et [styles iOS](../ui/styles/ios.css). Comptes, contacts, invitations, conversations privées, groupes et canaux texte, historique et non-lus en français et anglais. Marges de sécurité, brouillon, visibilité du clavier et orientation.
- **Réseau** — Les clients conservent le protocole `ochat/5` et le [cœur Rust](../crates/ochat-core/src/hub.rs). Le [correctif netwatch](../vendor/README.md) conserve l’énumération des interfaces et délègue le suivi des changements de réseau à Network.framework. Le mode « relais uniquement » reste disponible. Le [client Tor intégré](../crates/ochat-core/src/privacy.rs) utilise Arti avec un cache et un état privés au profil. Sur iOS, le moteur portable de sysinfo évite les appels système propres à macOS. Ochat fixe le seuil de récupération des files suivies par Arti à 256 Mio. Avant d’enregistrer le premier passage à Tor, Ochat vérifie la création locale du client. Au déverrouillage, il désactive les transports IP directs et la recherche d’adresses de pair, puis vérifie que le point de connexion n’expose aucune adresse IP directe.
- **Appels privés** — La [sonnerie](../src-tauri/src/ios_ring.rs) suit l’invitation en cours et respecte le mode silencieux. Le [contrôle du micro](../src-tauri/src/ios_audio.rs) intervient au lancement d’un appel ou à la réponse. La [session audio iOS](../crates/ochat-core/src/ios_audio_session.rs) utilise le mode conversation vocale et permet de demander le haut-parleur ou de revenir à la sortie privée via le [pont audio](../src-tauri/native/ios_audio.m).
- **Fonctions mobiles** — Voir le [guide des commandes et des essais](MOBILE.md) pour les appels de groupe, les notes vocales, RisiBank, les profils, les transferts, la sauvegarde, la caméra et le partage. Le [sélecteur de capture iOS 27](https://developer.apple.com/documentation/screencapturekit/capturing-screen-content-on-ios) permet de choisir le plein écran. Les modes audio et capture sont déclarés dans le fichier de configuration iOS.
- **Hors périmètre** — Réveil d’une app suspendue par [notification VoIP](https://developer.apple.com/documentation/pushkit/responding-to-voip-notifications-from-pushkit), son système et utilisation simultanée d’une identité sur plusieurs appareils. Avant toute migration d’un compte important, il faudra tester la restauration d’une [sauvegarde](DEVELOPMENT.md#backup-and-recovery) avec sa clé dans une installation vierge.

## Reproduire les essais

Sur la branche `codex/ios-preview`, ajouter `[ios-probe]`, `[ios-client]`, `[ios-all]` ou `[ios-core]` au message du commit envoyé pour déclencher respectivement le compteur, Ochat, les deux apps ou le cœur Rust seul. Pour rejouer une seule cible, ajouter `[sim-only]` pour le simulateur ou `[device-only]` pour l’appareil. Par défaut, la cible appareil utilise `macos-26` et le simulateur `xcode-27`. Les options `[ios-26]` et `[ios-27]` permettent de choisir la génération de Xcode pour les cibles demandées. Le lancement manuel dans Actions est prévu lorsque le workflow existe sur la branche par défaut. Ne fournir ni secret Apple, ni certificat, ni profil Ochat.

[Le script de construction](../scripts/ios/build.sh) régénère le projet Tauri, utilise les versions verrouillées et contrôle la plateforme Mach-O, ARM64, l’identifiant, la version, l’absence de profil provisionné et les autorisations de l’app. L’IPA **iphoneos** est distinct du paquet **iphonesimulator**. Après téléchargement depuis GitHub, extraire chaque archive dans un dossier séparé et vérifier les empreintes.

[Le test du simulateur](../scripts/ios/simulator.sh) crée et supprime un iPhone 15 Pro temporaire. Sur le compteur, il écrit la valeur 37 entre les deux lancements et vérifie que la mise à jour la préserve. Pour Ochat, [le scénario](../src-tauri/src/ios_smoke.js) vérifie que le formulaire apparaît, puis pilote les commandes Tauri. Il crée un coffre, tente un déverrouillage erroné, échange deux messages entre pairs locaux et vérifie l’historique après relance. Le pair appelle deux fois pour tester la fenêtre de réception, l’annulation à distance, la réponse avec accès au micro refusé et le refus local. Le simulateur recharge ensuite le document WebKit dans le même processus, vérifie que le profil s’affiche sans authentification puis verrouille le compte. La reprise du compte verrouillé doit échouer. Après relance, le test crée également un groupe et vérifie que le refus du micro empêche de rejoindre un salon ou d’enregistrer une note, sans laisser de session audio active. Le test active ensuite Tor, rouvre le même compte et vérifie le blocage des liens externes sans consentement. Il désactive Tor puis vérifie l’identité et les messages après déverrouillage. La commande de test est exclue de l’IPA appareil.

Pour ajouter une vérification réseau au test natif, combiner `[ios-client]` et `[tor-probe]`. Le simulateur demande au service de contrôle du projet Tor si la requête HTTPS passe par Tor, puis tente d’obtenir un code de contact via un relais. Le journal ne conserve que les verdicts. Un verdict négatif fait échouer le contrôle. Si le service ou le relais reste inaccessible, le contrôle correspondant est signalé comme non concluant.

Pour les contrôles d’interface sous Windows avec la version de Node indiquée dans `.node-version` et Edge installé, exécuter depuis la racine du dépôt les commandes suivantes.

```powershell
npm ci
npx --no-install playwright install webkit
npm run test:ios
npm test
npm run test:android
npm run test:mobile-shell
npm run test:mobile-resume
npm run test:workspace
npm run test:history
cargo test --locked -p ochat
cargo test --locked -p ochat-core --lib
cargo test --locked -p ochat-core --test voice_messages --test chat_media --test voice_deletion
# Contrôle facultatif en ligne
cargo test --locked -p ochat-core --lib risibank:: -- --ignored
cargo test --locked -p ochat-core --test social --test message_tools
cargo test --locked -p ochat-core --test vault --test peer_to_peer --test local_retry --test reconnect_message_order --test multiple_rooms --test read_and_mentions --test friend_retry --test channels --test contact_ids --test invitation_codes --test privacy_proxy
```

[Le test WebKit](../scripts/qa/ios.cjs) simule le pont natif, les comptes et les dimensions de l’écran. [Le test Rust](../src-tauri/tests/ios_echo.rs) utilise un coffre temporaire et deux pairs réels dans le même processus. Ces deux tests complètent les essais dans le simulateur et sur téléphone.
