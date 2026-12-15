# Ochat sur iPhone personnel

**Objectif de l’essai** — Utiliser Ochat sur un iPhone 15 Pro sous iOS 27.3, PC éteint. Le coffre et le client réseau s’exécutent sur le téléphone. Le Mac de compilation est fourni par GitHub Actions. Aucun abonnement Apple ni serveur Windows permanent n’est prévu pour cet essai.

**Créer un compte Ochat de test distinct.** Cette version ne propose ni export ni restauration de sauvegarde. Supprimer l’application peut effacer le compte et son historique. La clé de récupération permet de réinitialiser le mot de passe du coffre présent sur cet appareil. Elle ne reconstitue pas un coffre perdu.

## Avant de brancher l’iPhone

Les trois fichiers `.ipa` sont des archives **non signées** pour appareil ARM64. Les ouvrir dans Safari ou depuis un PC ne suffit pas à installer les applications. Les sept jours de validité commencent à la création du profil Apple. Les fichiers peuvent attendre sur le PC.

| Ordre | Dossier sous `releases/iOS` | Rôle |
|---|---|---|
| 1 | `Probe/OchatProbe-0.1.0-1-unsigned.ipa` | Compteur jetable, sans compte ni messagerie |
| 2 | `Probe/OchatProbe-0.1.0-2-unsigned.ipa` | Mise à jour du même compteur |
| 3 | `Ochat/Ochat-0.0.10-7-unsigned.ipa` | Client de messagerie avec son propre coffre |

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

- Démarrer AltServer sur le PC, brancher l’iPhone ou rejoindre le même Wi-Fi. Ouvrir [My Apps](https://faq.altstore.io/altstore-classic/your-altstore), toucher **Refresh All** et vérifier la nouvelle échéance pour Classic et Ochat. Le renouvellement normal réutilise la version installée.
- Comparer identité, contacts et historique, puis refaire l’échange en 5G **après le septième jour initial**. Réserver tout test d’expiration volontaire au compteur jetable.
- Après sept jours sans renouvellement, le lancement peut être bloqué. Rétablir Classic avec le même compte si nécessaire et renouveler Ochat sans le supprimer. Ne jamais supprimer l’app pour tenter de réparer la signature.

Les [notes d’AltServer](https://faq.altstore.io/release-notes/altserver) et [de Classic](https://faq.altstore.io/release-notes/altstore) consultées le 15 décembre 2026 précèdent la publication d’[iOS 27.3](https://support.apple.com/en-us/150141). La signature sur cet iPhone et la persistance du coffre après renouvellement restent à confirmer en conditions réelles.

## État de validation du 15 décembre 2026

| Contrôle | Résultat et limites |
|---|---|
| Compteur | [Construction sur Mac hébergé](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/actions/runs/49508775171/job/152417730695). Deux IPA appareil et leurs empreintes SHA-256 vérifiés sous Windows. [Mise à jour sur iOS 27.2](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/actions/runs/49513137294/job/152432800947) réussie, compteur conservé à 37 après passage au build 2. |
| IPA Ochat pour iPhone | [Build 7](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/actions/runs/49511018264/job/152425474009), révision `d8f82b0`, Xcode 26.6 et SDK 26.5. Cible iOS 17, ARM64. Réseau local déclaré, aucun accès caméra ou microphone demandé. Empreinte SHA-256 vérifiée sur le PC et absence des marqueurs de test contrôlée. |
| Ochat sur simulateur | [Test natif iPhone 15 Pro](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/actions/runs/49511018264/job/152425473368) sous iOS 27.2 avec Xcode 27.1, puis navigation WebKit 27.2 sur Mac. Les deux tests ont réussi. Création et verrouillage du coffre, mauvais mot de passe refusé, deux messages échangés entre pairs locaux par le cœur Rust et retrouvés après arrêt et relance. |
| Même SDK que l’IPA | [Contre-vérification iOS 26.5](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/actions/runs/49515650750) sur iPhone 15 Pro simulé. Le compteur a survécu à la mise à jour et Ochat a retrouvé les messages après relance. |
| Windows | 354 tests JavaScript, 12 tests Android avec les simulations associées, historique et disposition sur quatre largeurs. Les parcours iPhone passent dans WebKit et Edge en français et anglais. |
| Rust sur Windows | 35 tests du client, 32 tests ciblés du cœur et 2 tests du compteur réussis. Le banc de performances graphique et le test externe Tor restent ignorés par défaut. |
| iPhone physique | Signature, installation, permissions, clavier, sélecteur d’apps, 5G, PC éteint et renouvellement hebdomadaire à tester. |

## Ce qui a été implémenté

- **Compilation** — [Workflow iOS](../.github/workflows/ios.yml) et [construction des deux cibles](../.github/workflows/ios-build.yml) sur des Mac ARM64 hébergés. Pour ce [dépôt public](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat), les [machines standard de GitHub Actions](https://docs.github.com/en/billing/concepts/product-billing/github-actions) sont gratuites. Le budget doit être réexaminé en cas de passage en privé.
- **Appareil** — [OchatProbe](../scripts/ios/probe/) utilise `app.ochat.probe`. [Ochat](../src-tauri/tauri.ios.conf.json) utilise `app.ochat.ios` et cible iOS 17 ou ultérieur. Chaque app possède son propre stockage. Seuls les IPA non signés et leurs empreintes sont conservés trois jours sur GitHub. Les copies locales n’expirent pas.
- **Compte** — La [couche native](../src-tauri/src/lib.rs) ouvre le coffre chiffré `profile-v2` dans le répertoire privé de l’app. Le [code UIKit](../src-tauri/native/ios_privacy.m) masque la vue à la perte d’activité et limite la copie de la clé de récupération à cet appareil pendant 60 secondes. Seul le document local de la fenêtre principale peut appeler les [commandes iOS](../src-tauri/src/ios_commands.rs).
- **Interface** — [Navigation mobile](../ui/mobile.js), [comportements iPhone](../ui/ios.js) et [styles iOS](../ui/styles/ios.css). Comptes, contacts, invitations, conversations privées, groupes et canaux texte, historique et non-lus en français et anglais. Marges de sécurité, brouillon, visibilité du clavier et orientation.
- **Réseau** — Les clients conservent le protocole `ochat/5` et le [cœur Rust](../crates/ochat-core/src/hub.rs). Le [correctif netwatch](../vendor/README.md) conserve l’énumération des interfaces et délègue le suivi des changements de réseau à Network.framework. Le mode « relais uniquement » reste disponible. Un profil exigeant Tor est refusé pour éviter un passage silencieux en connexion directe.
- **Hors périmètre** — Notifications push, appels, caméra, audio, partage d’écran, transfert de fichiers, sauvegardes via Fichiers, Tor et utilisation simultanée d’une identité sur plusieurs appareils. Avant toute migration d’un compte important, il faudra tester la restauration d’une [sauvegarde](DEVELOPMENT.md#backup-and-recovery) avec sa clé dans une installation vierge.

## Reproduire les essais

Sur la branche `codex/ios-preview`, ajouter `[ios-probe]`, `[ios-client]`, `[ios-all]` ou `[ios-core]` au message du commit envoyé pour déclencher respectivement le compteur, Ochat, les deux apps ou le cœur Rust seul. Pour ne rejouer que le simulateur, ajouter aussi `[sim-only]` à une demande de construction d’app. L’option `[ios-26]` sélectionne la génération de Xcode du build appareil pour cette simulation. Le lancement manuel dans Actions est prévu lorsque le workflow existe sur la branche par défaut. Ne fournir ni secret Apple, ni certificat, ni profil Ochat.

[Le script de construction](../scripts/ios/build.sh) régénère le projet Tauri, utilise les versions verrouillées et contrôle la plateforme Mach-O, ARM64, l’identifiant, la version, l’absence de profil provisionné et les autorisations de l’app. L’IPA **iphoneos** est distinct du paquet **iphonesimulator**. Après téléchargement depuis GitHub, extraire chaque archive dans un dossier séparé et vérifier les empreintes.

[Le test du simulateur](../scripts/ios/simulator.sh) crée et supprime un iPhone 15 Pro temporaire. Sur le compteur, il écrit la valeur 37 entre les deux lancements et vérifie que la mise à jour la préserve. Pour Ochat, [le scénario](../src-tauri/src/ios_smoke.js) vérifie que le formulaire apparaît, puis pilote les commandes Tauri. Il crée un coffre, tente un déverrouillage erroné, échange deux messages entre pairs locaux et vérifie l’historique après relance. La commande de test est exclue de l’IPA appareil.

Pour les contrôles d’interface sous Windows avec la version de Node indiquée dans `.node-version` et Edge installé, exécuter depuis la racine du dépôt les commandes suivantes.

```powershell
npm ci
npx --no-install playwright install webkit
npm run test:ios
npm test
npm run test:android
npm run test:workspace
npm run test:history
cargo test --locked -p ochat
cargo test --locked -p ochat-core --test vault --test peer_to_peer --test local_retry --test reconnect_message_order --test multiple_rooms --test read_and_mentions --test friend_retry --test channels --test contact_ids --test invitation_codes --test privacy_proxy
```

[Le test WebKit](../scripts/qa/ios.cjs) simule le pont natif, les comptes et les dimensions de l’écran. [Le test Rust](../src-tauri/tests/ios_echo.rs) utilise un coffre temporaire et deux pairs réels dans le même processus. Ces deux tests complètent les essais dans le simulateur et sur téléphone.
