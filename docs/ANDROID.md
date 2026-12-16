# Portage d’Ochat sur Android

**Version de test pour téléphone et tablette.** Ochat peut échanger des messages chiffrés avec le PC, transférer des documents, restaurer une sauvegarde et passer des appels. Pour utiliser les deux clients en même temps, créer deux comptes distincts. Les deux utilisent le protocole [`ochat/5`](../crates/ochat-core/src/protocol.rs).

Ce plan décrit les résultats à vérifier. La compilation, l’exécution dans Android Emulator et les essais sur matériel sont trois validations distinctes.

> **Android — version expérimentale.** Le portage est encore en cours. Les tests ont été réalisés sur émulateur uniquement. Des bugs peuvent subsister, notamment pour les notifications en veille, les appels et la caméra. Sauvegardez votre compte avant de l’utiliser.

## Appels, partage et notifications en arrière-plan

### Rester joignable

1. Déverrouiller Ochat et ouvrir **Réglages → Notifications**. Toucher **Autoriser les notifications** et accepter la demande Android. En cas de refus antérieur, utiliser **Ouvrir les réglages de notification Android**. Vérifier les catégories des appels et des messages.
2. Activer **Signaler les messages, les appels et les demandes d’ami** et choisir les conversations à signaler. Pour éviter d’exposer du contenu, désactiver les aperçus et masquer l’identité de l’expéditeur. Android peut conserver un historique des notifications.
3. Toucher **Rester connecté en arrière-plan**. Le bouton agit immédiatement et Android affiche une notification de connexion. Toucher **Enregistrer** pour conserver aussi les préférences des alertes.
4. Revenir à l’accueil du téléphone en laissant le compte Ochat déverrouillé. Tester une demande d’ami, un message privé et un appel depuis un autre compte. Toucher la notification d’appel pour revenir dans Ochat puis décrocher. L’invitation seule ne démarre pas le micro.

Pour tester les connexions directes sur le même Wi-Fi sous Android 17, aller dans **Réglages → Confidentialité → Autoriser le réseau local** si le bouton apparaît. Le test entre deux pairs sans relais sur un émulateur neuf a nécessité cette autorisation. La connexion directe est désactivée en mode Tor et en mode relais uniquement.

Le [service de connexion](../src-tauri/android/OchatNotificationsPlugin.kt) mémorise ce choix sur l’appareil. Après verrouillage du compte, il s’arrête puis reprend au prochain déverrouillage d’Ochat si Android l’autorise. **Arrêter** dans la notification de connexion désactive cette reprise. Les alertes proviennent directement des événements reçus par le client P2P. Le mode occupé, les heures silencieuses et les réglages de conversation peuvent les limiter. Une demande d’ami affiche un texte générique, sans nom de contact.

La réception exige que le processus reste actif, que le compte soit ouvert et que les pairs puissent se joindre. Une fermeture de la tâche, un arrêt forcé ou une interruption du réseau peuvent empêcher la réception. [La veille Android](https://developer.android.com/training/monitoring-device-state/doze-standby) et les restrictions de batterie du fabricant peuvent la retarder. Ochat n’utilise aucun serveur de notifications capable de réveiller un processus arrêté.

### Passer à une autre application pendant un appel

Lancer ou accepter un appel privé ou rejoindre un salon vocal pendant qu’Ochat est visible. Autoriser le micro, puis revenir à l’accueil. Le [service vocal](../src-tauri/android/OchatCallService.kt) fournit une notification **Appel vocal en cours** avec l’action **Raccrocher**. Le son reste actif tant que la session est en cours. En mode parole libre, couper le micro dans Ochat pour que les autres ne puissent plus entendre la conversation autour du téléphone. En mode appuyer pour parler, le passage en arrière-plan relâche le bouton. Les tests de micro, les enregistrements de messages vocaux et la caméra s’arrêtent quand Ochat quitte l’écran.

Le service vocal est indépendant du réglage **Rester connecté en arrière-plan**. [Android impose un démarrage du service microphone avec une activité visible](https://developer.android.com/develop/background-work/services/fgs/service-types#microphone). Si les [notifications sont refusées](https://developer.android.com/develop/ui/compose/notifications/notification-permission), Android peut masquer le bouton de raccrochage du volet. Rouvrir alors Ochat pour terminer l’appel.

### Partager l’écran

En appel, utiliser le bouton de partage, choisir la source dans le sélecteur Android, vérifier l’aperçu privé puis confirmer la diffusion dans Ochat. Pour présenter d’autres applications, sélectionner l’écran entier si Android offre ce choix. Tout contenu visible peut alors être partagé. Pour limiter la diffusion à une seule application, la sélectionner dans le sélecteur si elle est proposée. Passer ensuite dans l’application à montrer. Vérifier depuis le second appareil que l’image évolue. Utiliser **Arrêter** dans la notification de partage ou le contrôle système pour couper la diffusion en gardant l’appel.

Le [partage natif](../src-tauri/android/OchatProjectionPlugin.kt) est limité à 720p et 10 images/s, sans le son système. [Android 15 QPR1 et les versions suivantes](https://developer.android.com/media/grow/media-projection) arrêtent automatiquement la projection au verrouillage de l’écran du téléphone. Une nouvelle diffusion nécessite de choisir la source et de confirmer de nouveau. Raccrocher ou verrouiller le compte Ochat arrête aussi le partage.

### Rechargement de l’interface pendant le partage

Si Android recharge l’interface pendant un appel, Ochat vérifie la session native en mémoire avant d’afficher un formulaire de déverrouillage. Le bouton d’arrêt reprend la diffusion déjà approuvée pour l’appel en cours. Les contrôles sont décrits dans [le guide mobile](MOBILE.md#revenir-dans-ochat-pendant-un-partage). Les versions antérieures pouvaient demander le mot de passe alors que le partage était toujours actif. Arrêter toute diffusion avant de saisir un mot de passe.

### Contrôles de régression

Avec deux comptes de test, vérifier ces transitions en appel privé puis dans un salon vocal.

| Action sur Android | Résultat attendu |
|---|---|
| Toucher Accueil puis ouvrir une autre application | La voix reste audible dans les deux sens. Le bouton de raccrochage reste accessible dans les notifications autorisées. |
| Toucher **Raccrocher** sans rouvrir Ochat | Le correspondant voit la fin de la communication. Le service vocal et le partage associé s’arrêtent. La connexion P2P facultative peut rester active. |
| Relancer un appel, changer de conversation puis faire raccrocher le correspondant en privé | La notification d’appel en cours disparaît. Un ancien bouton de raccrochage ne peut pas terminer une nouvelle session. |
| Verrouiller le compte Ochat puis le déverrouiller | Les notifications de l’ancienne session disparaissent. Seule la connexion P2P choisie reprend. Le micro et le partage restent arrêtés. |

Les contrôles locaux se lancent avec `npm run test:android` et `cargo test --locked -p ochat --lib mobile_alerts::`. Ils couvrent le manifeste, les réglages, les demandes d’ami répétées et la distinction entre invitation et appel démarré. L’utilisation du micro en veille et la qualité du partage nécessitent des essais sur le téléphone cible.

## Validation du retour dans Ochat du 16 décembre 2026

Sur Android 17 API 37, le rechargement du document sur la révision `0b76d7b` a reproduit la demande de déverrouillage malgré un appel natif actif. Le même essai sur les deux APK `0e277f3` a conservé l’identifiant du processus et de l’appel, le micro coupé et les commandes du partage. Un message du pair local a été reçu après le rechargement. Le tableau indique le nombre cumulé d’images JPEG décodées chez ce pair.

| APK | Avant rechargement | Après rechargement en arrière-plan | Après retour |
|---|---:|---:|---:|
| x86_64 | 60 | 71 | 110 |
| ARM64 par traduction | 66 | 73 | 113 |

Le bouton d’arrêt de la diffusion a bien laissé la voix active. Le verrouillage volontaire après raccrochage a retiré les services et le rechargement suivant a exigé le mot de passe. Ces essais utilisent un émulateur jetable sans micro physique ni enregistrement vidéo. Ils ne couvrent pas la fermeture du processus par Android.

## Validation sur l’émulateur du 16 décembre 2026

Essai sur un profil Android 17 API 37 jetable, distinct de tout profil utilisateur. Le système prend en charge les bibliothèques x86_64 et ARM64 par traduction. Les deux APK de la révision `0b76d7b` ont la même identité et la même clé de test que l’APK ARM64 précédent. Le manifeste, l’architecture et l’empreinte de la bibliothèque optimisée ont été contrôlés dans chaque archive.

- **ARM64 et x86_64 optimisés** — Mise à jour sans perte du compte, réouverture et reprise du service de connexion. Sur Accueil, une demande d’ami, un message et un appel provenant d’un pair Rust local ont produit chacun une alerte. L’annulation à distance retire l’alerte d’appel. Au retour, les bannières restantes sont retirées et les événements sont toujours visibles dans Ochat.
- **Salon vocal** — Même identifiant de session et même état du micro au retour. Arrêt du service vocal au raccrochage. Le bouton de raccrochage du volet Android a aussi été vérifié sur la version x86_64 finale et sur une version ARM64 intermédiaire. Le verrouillage du compte arrête les services et retire les notifications.
- **Capture en appel privé** — Sur l’APK ARM64 de la révision `0b76d7b`, un second pair Rust a décodé 24 images à l’arrivée sur Accueil, 41 depuis les réglages système puis 54 avant le retour, dont 20 changements d’image sur les 30 images supplémentaires. En x86_64, le compteur est passé de 24 à 38 puis à 50, soit 26 images supplémentaires dont 20 changements. Dans les deux cas, la session vocale est restée la même. Arrêter le partage a retiré le service de projection seul. Le raccrochage distant a retiré le service vocal et conservé la connexion P2P facultative.
- **Limites** — Le récepteur de test remplace le périphérique audio par une sortie synthétique. Le micro du test Android était coupé. Aucune vidéo enregistrée. Restent à tester la qualité sonore, le Bluetooth, la veille prolongée et le passage Wi-Fi vers réseau mobile sur du matériel physique.

## Construire les APK de test optimisés

Avec le SDK et le NDK configurés comme ci-dessous, exécuter `npm run android:preview -- aarch64` pour le téléphone et `npm run android:preview -- x86_64` pour un émulateur x86_64. Le profil de distribution de Rust optimise le traitement audio et vidéo. Gradle l’intègre dans l’application de test `app.ochat.mobile.debug`, signée avec la clé de débogage locale. Pour mettre à jour un essai sans effacer le compte, utiliser la même clé et le même identifiant. La commande `android:release` conserve son fonctionnement et produit des fichiers de distribution non signés.

## Commandes mobiles du 15 décembre 2026

Consulter le [guide des commandes sur téléphone](MOBILE.md) pour les salons vocaux, le choix du haut-parleur, les messages vocaux, RisiBank, les pièces jointes, le partage et les gestes de navigation.

L’APK de test ARM64 utilise `app.ochat.mobile.debug`. Ses données sont distinctes de l’application distribuée. Dans un profil temporaire d’Android 17 avec traduction ARM64, le parcours de groupe ouvre un salon avec le micro coupé, active les commandes de son et permet de raccrocher. La recherche RisiBank a renvoyé 60 résultats, avec une miniature et un GIF animé chargés via les commandes natives. Avec la bibliothèque Rust de débogage sous traduction ARM64, la capture perdait une grande partie des échantillons. Le paquet de test optimisé utilise la bibliothèque Rust de distribution et la signature locale de test. L’identité et le groupe ont été conservés à la mise à jour. Après démarrage, deux enregistrements chronométrés de 4 et 10 secondes ont donné des notes de 4,04 et 10,13 secondes, avec forme d’onde, lecture et abandon. Le premier essai à froid a donné 3,24 secondes pour 4,5 secondes demandées. Cet émulateur ne reçoit aucun son réel et ne propose aucun écouteur interne. Vérifier les premières secondes, la qualité sonore, le Bluetooth et la commutation des sorties sur téléphone.

Sous Windows, les parcours tactiles se rejouent avec `npm run test:android` et `npm run test:mobile-shell`. Les échanges de notes chiffrées entre deux pairs de test et la suppression après reconnexion se vérifient avec `cargo test --locked -p ochat-core --test voice_messages --test voice_deletion`.

## État de la préversion 0.0.10 au 14 décembre 2026

| Vérification | Résultat |
|---|---|
| Construction sur Windows | APK de débogage x86_64 et ARM64 générés. Signature v2, architecture, manifeste et alignement ZIP de 16 Ko vérifiés pour chacun. L’APK et l’AAB de distribution ARM64 non signés contiennent la même bibliothèque native, dont les segments ELF sont alignés sur 16 Ko. |
| APK ARM64 signé 0.0.10 | Signatures v2 et v3, empreinte du fichier installé et démarrage vérifiés sur deux émulateurs Android 17 x86_64 avec traduction ARM64. Aucun essai sur appareil physique. |
| Démarrage sans réseau | Le premier APK restait bloqué pendant la détection réseau. Le [correctif de netwatch](../vendor/README.md#netwatch-0193-on-android) permet de créer un compte en mode avion, puis de le déverrouiller après redémarrage. Le profil de test enregistré avant le correctif a lui aussi pu être rouvert après mise à jour. |
| Retour du réseau | Après désactivation du mode avion et autorisation du réseau local, le téléphone a rejoint la conversation du pair Windows de diagnostic. Il a reçu le message de bienvenue, envoyé un texte et reçu sa réponse par connexion directe. Après redémarrage de l’application en mode avion, le texte et la réponse étaient toujours visibles. |
| Tests sur le PC | Les 354 tests JavaScript, les 12 contrôles Android et les simulations en français et en anglais passent. Le dernier passage des tests unitaires Rust du client Windows donne 30 réussites et un test ignoré. Les 8 tests d’intégration ciblés du cœur sur les médias, les conversations et les coffres passent également. |
| Interface simulée | Dans Edge, le parcours de compte, les brouillons, les retours, la messagerie privée et les groupes passent avec des données fictives. Les essais couvrent le français et l’anglais, de 320 à 1 024 pixels de large. |
| Android 11 x86_64, WebView 83 | Installation et lancement vérifiés sur une image AOSP sans accélération. Le message de mise à jour de WebView apparaît comme prévu. Cette image ne permet pas de tester la messagerie. |
| Android 14 x86_64, WebView 113.0.5672.136 | Avec WHPX et Android Emulator 37.3.10, création du compte, arrêt forcé, déverrouillage avec le même nom et reverrouillage réussis. L’ancienne configuration sans accélération reste en échec. |
| Android 17 x86_64, WebView 145.0.7632.218 | Avec WHPX, le même APK atteint le formulaire de création sur le téléphone et la tablette. L’appel natif `account_status` fonctionne dans les deux WebView. Un compte fictif a été créé sur une tablette virtuelle distincte. |
| Messagerie locale Android 17 ↔ Windows | Échange chiffré dans un groupe et en privé avec deux processus de test Rust distincts. Accents et emoji reçus dans les deux sens. Après arrêt forcé et déverrouillage, même identité, historique séparé et nouvel échange après reconnexion. |
| Refus et nouvelle tentative | Test reproduit sur l’APK corrigé. Sans autorisation locale, une invitation inaccessible expire et le nombre de conversations reste inchangé. Après redémarrage, l’accord donné depuis **Rejoindre** permet de réutiliser cette même invitation et de recevoir la réponse du PC. Les éventuelles entrées vides des prototypes antérieurs sont conservées. |
| Écran et saisie | Sur l’émulateur de tablette, vue large de 1 280 pixels CSS puis fenêtre compacte de 410 pixels CSS. Avec le clavier virtuel ouvert, appui sur Envoyer et réception de la réponse. Le premier Retour ferme le clavier et le second ramène à la liste. |
| Mise à jour du téléphone et de la tablette | Réinstallation sans effacement. L’empreinte SHA-256 du paquet installé correspond à l’APK x86_64 final sur les deux appareils. Chacun détecte le compte existant et affiche le formulaire de déverrouillage. |
| Client Windows complet ↔ Android 17 | Demande d’ami, privé, invitation à un groupe, deux canaux texte, brouillons, compteurs de non-lus et reprise après redémarrage vérifiés avec deux comptes de test. Routes `direct` et `relay` observées sur les deux clients. |
| À valider | Appareils physiques ARM64, réseaux indépendants, bascule Wi-Fi et réseau mobile en conditions réelles, réception pendant une veille prolongée et qualité audiovisuelle sur matériel réel. |

**Configuration de référence.** Android Emulator 37.3.10, image Google Play x86_64 API 37 et WHPX opérationnel. Le téléphone virtuel a servi au contrôle de l’installation et du formulaire de compte. Les essais de communication ont utilisé une tablette virtuelle dédiée, en grand écran et en format compact, d’abord avec le pair de diagnostic Windows puis avec le client Windows complet. Sur Windows, relancer le diagnostic après tout changement de configuration de l’hyperviseur et un redémarrage.

Les deux premiers essais Android 14 sur l’image AOSP API 34 avec Android Emulator 32.1.15 en mode logiciel ont perdu le processus de rendu WebView avant l’écran de compte. La même version de WebView a fonctionné avec l’émulateur récent et WHPX. Plusieurs paramètres ayant changé entre ces essais, la cause du plantage initial reste à isoler.

### Essais avec le client Windows du 14 décembre 2026

Les deux applications ont été compilées depuis la copie de travail basée sur `e4b41b7`. Le client Windows de débogage et l’émulateur tournaient sur le même PC, avec deux identités et deux coffres fictifs distincts. Les essais ont piloté les interfaces WebView et les commandes natives, avec des actions tactiles dans l’émulateur. Le compte personnel n’a pas été déverrouillé.

| Parcours | Observation |
|---|---|
| Contact et privé | Android a envoyé la demande et Windows l’a acceptée. Les identifiants et invitations ont fonctionné tels quels. Avec les relais activés, les deux clients ont établi une connexion directe. Les textes avec accents et emoji ont été livrés dans les deux sens. |
| Groupe | Windows a créé le groupe et le canal `essais`. Android a rejoint le groupe par invitation. Les historiques du privé, de `general` et d’`essais` sont restés distincts. Lire le privé a laissé les deux canaux non lus. Ouvrir un canal a effacé son seul compteur. |
| Reprise | Deux messages envoyés pendant le verrouillage du compte Android sont restés en attente après redémarrage du client Windows. À la reconnexion, ils sont arrivés dans l’ordre, une fois chacun. Le test inverse a confirmé qu’un envoi en attente survit à un arrêt forcé du processus Android. |
| Relais uniquement | Les coordonnées des deux comptes ne contenaient que des adresses de relais. Les deux clients indiquaient `relay`. Après retrait de l’autorisation locale et redémarrage d’Android en format compact, le premier texte est resté en attente quelques dizaines de secondes avant la reconnexion automatique et la réception de l’accusé. La réponse de Windows a aussi été reçue. |
| Rotation | Un brouillon saisi en paysage a été conservé au passage en portrait avec le clavier ouvert. L’envoi depuis le portrait a été reçu sur Windows. |
| Redémarrage final | Les deux historiques contenaient les 20 mêmes textes, dont 13 en privé, 2 dans `general` et 5 dans `essais`. Les identifiants, les auteurs, les contenus et les dates concordaient, sans doublon. |

**Ordre des réponses rapides.** Avec environ 665 ms d’écart entre les horloges, la première version a rangé une réponse Android 40 ms avant la question Windows. Le [cœur partagé](../crates/ochat-core/src/network.rs) tient désormais compte des textes récents de la conversation et du canal actifs pour dater les nouveaux envois. Il limite l’avance à une seconde pour respecter la tolérance des marqueurs de lecture. Les dates existantes et les réessais restent inchangés. Cette correction ne garantit pas l’ordre pour de grands écarts d’horloge ou après une interruption de la session entre la question et la réponse.

Après recompilation, les trois réponses immédiates testées (privé en direct, privé par relais, canal par relais) suivent leur question de 1 ms dans les deux historiques, y compris après redémarrage. Le format réseau `ochat/5` reste inchangé.

Les contrôles ciblés après correction ont validé 4 tests unitaires Rust, 9 tests d’intégration Rust, les 8 contrôles Android et la simulation d’interface. Pour les reproduire depuis la racine du dépôt, exécuter les commandes suivantes.

```powershell
cargo test --locked -p ochat-core --lib -- message_times fast_response reversed_message_arrival
cargo test --locked -p ochat-core --test reconnect_message_order --test history_pages --test read_and_mentions --test multiple_rooms --test local_retry
npm run test:android
```

## Stockage et affichage des profils

Sur Windows et Android, **Paramètres → Stockage** affiche les images par conversation, les favoris et l’espace disponible sur le volume du coffre. Le réglage **Sans limite** s’applique aux comptes existants et nouveaux. Pour définir un plafond local, saisir un nombre entier de Mio et appliquer la limite. Le choix reste propre à cet appareil, même après restauration sur un autre appareil. Il n’y a aucune purge automatique de conversations ou de favoris pour respecter un quota.

Le calcul porte sur les données des images avant encodage en Base64, sans le surcoût de la base chiffrée. Une image présente dans deux conversations occupe deux emplacements. L’enregistrement en favori garde une copie indépendante. Les pièces jointes, le texte et les sauvegardes sont exclus du quota. La limite individuelle de 8 Mio reste en vigueur pour les images intégrées. Si une image a échoué avant la mise à jour, la redemander pendant que le correspondant est connecté.

Ochat vérifie l’espace libre au déverrouillage, puis toutes les deux minutes tant que la fenêtre est visible. L’alerte se déclenche sous 5 % de la capacité, avec un seuil compris entre 256 Mio et 2 Gio. L’état d’espace libre est distinct du quota choisi.

Les grandes [sauvegardes chiffrées](DEVELOPMENT.md#backup-and-recovery) passent automatiquement au format v4 au-delà de 16 Mio de données sérialisées ou de 100 images favorites. Utiliser une version compatible sur l’appareil de destination. Les clients antérieurs ne savent pas lire directement les nouvelles lignes de favoris du coffre.

### Contrôles du 14 décembre 2026

- Sur les profils de test Windows et Android, comparaison de l’empreinte des identités, des salons et de dix messages ou transferts du canal avant et après mise à jour. Chaque appareil a retrouvé ses propres données. Limites de 17 et 5 Mio conservées après verrouillage et déverrouillage, puis rétablissement du mode sans limite.
- Renvoi d’un favori Windows de 5 380 octets dans un autre groupe et réception sur Android. Après retrait du favori, les deux images de conversation occupaient encore 10 760 octets sur chaque appareil.
- Essai du cœur Rust sur PC avec 16 images enregistrées aussi en favoris. La sauvegarde de 289 142 943 octets a été restaurée dans un profil vierge. L’identité, les 16 entrées d’historique et les contenus binaires des images ont été vérifiés. Pour reproduire cet essai, prévoir environ 1 Gio temporaire et lancer la commande ci-dessous.
- Bio du compte Windows avec 😎 et 🕶️ affichée dans Android Emulator. Vingt rafraîchissements au format tablette et vingt au format téléphone ont conservé les mêmes images SVG visibles. Le passage de 1 280 à 411 pixels CSS, avec changement de densité, a conservé la session ouverte.

```powershell
cargo test --locked --release -p ochat-core --lib large_images_and_favorites_round_trip -- --ignored --nocapture
```

## Documents, notifications et appels

Essais du 14 décembre 2026 avec des profils fictifs, un client Windows isolé et des émulateurs x86_64 Android 17. Les mesures portent sur ce PC. La caméra et le micro étaient simulés.

| Fonction | Résultat et limites |
|---|---|
| Documents | Le [sélecteur de documents](../src-tauri/android/OchatDocumentsPlugin.kt) donne accès au fichier choisi. L’envoi demande confirmation du nom, de la taille et de la destination. Windows a reçu une proposition de fichier texte et affiché l’image PNG envoyée depuis Android. |
| Réception | Un fichier texte envoyé depuis Windows reste dans le coffre Android après annulation de la copie externe. **Enregistrer une copie** a produit un fichier de même empreinte SHA-256. Un transfert interrompu doit recommencer depuis le début sur Android. Un fournisseur de documents peut laisser un fichier vide en cas d’erreur d’écriture. |
| Sauvegarde chiffrée | Export par le sélecteur Android, verrouillage du compte source et restauration sur un émulateur vierge avec la clé de récupération et un nouveau mot de passe. Après déverrouillage, l’identité, le groupe, le canal et les identifiants et dates des cinq messages ou transferts du canal correspondaient à la source. |
| Notifications | Refus puis autorisation vérifiés. Avec la connexion en arrière-plan activée, un message Windows est arrivé sur Android depuis l’écran d’accueil. En mode privé, le système ne contenait ni le texte, ni le nom du groupe, ni celui du correspondant. Verrouiller le compte a retiré les notifications et arrêté le service. |
| Veille forcée | Sur l’APK final Android 17, écran éteint et service de connexion actif, un message du client Windows figurait dans l’historique avant le réveil, alors que le système indiquait encore `IDLE`. Ce bref essai ne mesure pas la réception pendant une nuit de veille. |
| Changement de réseau simulé | Après coupure du Wi-Fi et des données mobiles de l’émulateur, chaque message est resté uniquement chez son expéditeur. La reconnexion sur le réseau mobile simulé a livré les deux messages, puis un nouvel envoi a réussi après retour au Wi-Fi. Après redémarrage d’Ochat sur Android et réouverture des comptes, les cinq messages de la séquence avaient les mêmes identifiants, textes et dates sur les deux appareils, sans doublons. |
| Vocaux | Refus du micro puis autorisation vérifiés. Windows a reçu un vocal Android de 3,06 s. Le lecteur a ouvert les données WAV vérifiées de 293 804 octets. L’entrée simulée permet de tester le flux de données, sans mesurer la qualité acoustique. |
| Appels | Deux émulateurs ont rejoint le même salon vocal, puis établi et terminé un appel privé. Une invitation seule ne démarre pas le micro. Dans la version du 14 décembre, quitter l’écran de l’application interrompait l’appel des deux côtés. |
| Caméra | La caméra Android simulée a produit des images continues, décodées par le second appareil en 202 × 360 et 404 × 720 en portrait. L’encodage VP8 annoncé par la WebView n’a pas donné de flux lisible sur cette image. Android envoie donc des images JPEG à 15 images/s maximum. |
| Écran | L’[intégration MediaProjection](../src-tauri/android/OchatProjectionPlugin.kt) requiert une sélection système et un aperçu privé confirmé. Aucun flux distant avant confirmation. Réception vérifiée en 162 × 360, puis arrêt du service et du flux sur les deux appareils. Lors de cet essai, Ochat restait visible en écran partagé. |

### Autorisations et limites

La procédure actuelle figure dans la section [Appels, partage et notifications en arrière-plan](#appels-partage-et-notifications-en-arrière-plan).

Avant une diffusion publique, vérifier les transitions Wi-Fi et réseau mobile, les restrictions de veille de plusieurs fabricants, la caméra physique, le Bluetooth et l’écho sur du matériel ARM64. Pour Google Play, examiner la [déclaration du service de premier plan de type specialUse](https://developer.android.com/develop/background-work/services/fgs/service-types#special-use) et les exigences de [MediaProjection](https://developer.android.com/media/grow/media-projection).

## Compatibilité des comptes

L’application réutilise le [cœur Rust](../crates/ochat-core/src/lib.rs) pour l’identité, le coffre chiffré, les contacts, les salons et le transport. Elle conserve les identifiants de contact, les invitations `ochat:` et les formats de messages compris par les versions de bureau.

Les messages en attente restent chez l’expéditeur jusqu’à la reconnexion des deux participants. Un relais facilite la connexion sans stocker les messages hors ligne. Le [mode Sommeil d’Android](https://developer.android.com/training/monitoring-device-state/doze-standby?hl=fr) peut suspendre le réseau. La réception immédiate écran éteint reste donc hors du premier jalon.

**Un compte par appareil pour les essais.** La [sauvegarde chiffrée](DEVELOPMENT.md#backup-and-recovery) sert à migrer une identité après fermeture de l’ancien client. L’utilisation simultanée d’un compte sur plusieurs appareils fera l’objet d’un projet distinct pour l’association, la révocation, la livraison à chaque appareil et la synchronisation de l’historique.

## Travaux en parallèle

Les trois lots peuvent avancer indépendamment. Ils convergent lors du premier échange entre Android et le client de bureau.

| Lot | Travail | Critère de validation |
|---|---|---|
| A · Application Android | Dans [`src-tauri`](../src-tauri/), ajouter le [point d’entrée mobile Tauri](https://v2.tauri.app/start/project-structure/), isoler les fenêtres, les raccourcis globaux et la zone de notification du bureau. Définir les commandes accessibles à la vue principale. | Depuis une copie propre, générer le projet Android, produire un APK x86_64 et ouvrir l’écran de compte sans erreur de commande. Compiler aussi pour ARM64. |
| B · Cœur Rust | Vérifier les dépendances natives du [cœur](../crates/ochat-core/Cargo.toml) sur les deux architectures. Isoler les fonctions audio et de capture incompatibles. Stocker le coffre dans le répertoire privé de l’application. | Créer, verrouiller et rouvrir le compte. Retrouver la même identité et l’historique après arrêt du processus. Conserver les tests de compatibilité réseau et de coffre du bureau. |
| C · Interface tactile | Adapter [l’interface partagée](../ui/) à la largeur disponible. Sur téléphone, alterner entre liste et conversation. Sur tablette large, afficher les deux. Gérer le clavier virtuel, le retour Android et les bords de l’écran. | En portrait et paysage, atteindre le bouton d’envoi avec le clavier ouvert, revenir à la liste et retrouver le brouillon. Masquer les fonctions indisponibles. Vérifier le français et l’anglais. |

### Risques à vérifier dès le premier APK

- **Accès aux commandes** — Vérifier que seule la vue locale autorisée par la [configuration Android](../src-tauri/tauri.android.conf.json) accède aux commandes prévues. Contrôler aussi côté Rust les fonctions désactivées dans l’interface.
- **Confidentialité du réseau** — Si un mode demandé, par exemple Tor, est indisponible, bloquer la connexion concernée et l’expliquer. Ne jamais basculer silencieusement vers une connexion directe.
- **Reproductibilité** — Le répertoire `src-tauri/gen/` est [ignoré par Git](../.gitignore). Conserver dans les sources suivies les réglages nécessaires à la génération, notamment les autorisations. Répéter la compilation sur une copie propre.

## Jalons d’intégration

| Jalon | Action et résultat vérifiable |
|---|---|
| 1 · Messagerie | Réunir A, B et C. Réussir le scénario PC ↔ Android ci-dessous. Recevoir chaque message une seule fois dans le bon canal, y compris après reconnexion. |
| 2 · Documents | Passer par le [sélecteur de documents Android](https://developer.android.com/training/data-storage/shared/documents-files?hl=fr). Lire et écrire les URI `content://` avec les droits accordés. Tester une image, une pièce jointe et une sauvegarde de test. Vérifier l’annulation, le refus d’accès, le manque d’espace et la restauration sur un profil vierge. |
| 3 · Veille et notifications | Mesurer les délais après mise en veille, reprise et changement de réseau. Tester les notifications autorisées et refusées, les conversations silencieuses et le compte verrouillé. Évaluer séparément toute infrastructure de réveil et les métadonnées qu’elle exposerait. |
| 4 · Audio et vidéo | Ajouter d’abord les vocaux, puis les appels audio, la caméra et enfin le partage d’écran. Tester refus et retrait des autorisations, interruptions, changement de sortie audio et arrêt de toute capture au verrouillage ou à la fin de l’appel. |
| 5 · Distribution | Générer un APK signé de test puis vérifier la mise à jour sans perte de profil. Conserver les clés hors du dépôt. Préparer un AAB si la distribution par Google Play est retenue. |

Les cinq jalons ont une version testable. Pour le prochain essai sur matériel, donner la priorité à la veille, à la transition entre réseaux et à la qualité audio. Pour le partage d’écran, vérifier également la révocation de l’autorisation en cours de capture.

## Préparer Windows et l’émulateur

Depuis la racine du dépôt, lancer le [diagnostic PowerShell](../scripts/android/doctor.ps1).

```powershell
.\scripts\android\doctor.ps1
```

Le script inventorie les outils disponibles sans installation, sans démarrage d’ADB ou d’appareil virtuel et sans modification des variables d’environnement. `[--]` indique un composant absent ou désactivé et `[?]` une vérification impossible. La présence d’un fichier ne garantit pas la compatibilité des versions.

- Vérifier les [prérequis du dépôt](DEVELOPMENT.md#platform-prerequisites) et les [outils Android de Tauri](https://v2.tauri.app/start/prerequisites/#android). Repérer le JDK, le SDK et le NDK avec `JAVA_HOME`, `ANDROID_HOME` et `NDK_HOME`. Prévoir les cibles Rust `x86_64-linux-android` pour l’émulateur Windows x64 et `aarch64-linux-android` pour les appareils ARM64.
- Dans [Device Manager](https://developer.android.com/studio/run/managing-avds?hl=fr), prévoir un téléphone compact et une tablette avec une image x86_64. Un seul appareil virtuel à la fois suffit pour tester avec le PC. Vérifier ensuite une version récente d’Android et le niveau d’API minimal effectivement pris en charge par l’APK.
- [WHPX](https://developer.android.com/studio/run/emulator-acceleration?hl=fr) concerne l’accélération de l’émulateur sous Windows. On peut compiler sans émulateur. Vérifier séparément la disponibilité de l’accélération et la liste des appareils virtuels si `ANDROID_HOME` est renseigné.

```powershell
& "$env:ANDROID_HOME\emulator\emulator.exe" -accel-check
& "$env:ANDROID_HOME\emulator\emulator.exe" -list-avds
```

## Construire les APK de test

La [configuration Android](../src-tauri/tauri.android.conf.json) utilise une seule WebView, un identifiant de test `app.ochat.mobile.debug` et un niveau minimal d’API 26 pour la bibliothèque AAudio. Ce niveau de compilation reste à valider sur appareil. Utiliser une WebView à jour. Le projet Gradle généré par la CLI Tauri verrouillée dans le dépôt cible l’API 37. Les dépendances peuvent aussi demander la plateforme 36.

Installer les composants Android SDK Platform, Build-Tools et Platform-Tools. La configuration utilisée ici comprend le JDK d’Android Studio, le NDK 28.2.13676358 et CMake 3.31.6 avec Ninja. Le [script de construction](../scripts/android/build.cjs) cherche le SDK au chemin standard de Windows, le JDK dans Android Studio, le NDK et CMake dans le SDK. Les variables explicites sont prioritaires. Le script ne modifie pas les paramètres Windows.

Depuis la racine du dépôt, après installation des dépendances JavaScript avec `npm ci` sur une copie neuve, exécuter les commandes suivantes. L’initialisation est automatique au premier APK. On peut aussi l’exécuter seule avec `npm run android:init`.

```powershell
rustup target add x86_64-linux-android aarch64-linux-android
npm run android:apk
npm run android:apk -- aarch64
Get-ChildItem src-tauri\gen\android\app\build\outputs\apk -Recurse -Filter *.apk
```

Le premier APK cible les émulateurs x86_64. Le second cible les téléphones et tablettes ARM64. Les deux utilisent la signature locale de débogage. Le script applique les icônes, déclare l’accès au réseau et désactive la sauvegarde automatique du profil à chaque génération. Il installe le [traitement des marges](../src-tauri/android/OchatInsets.kt) pour que les [barres système et les découpes](https://developer.android.com/develop/ui/views/layout/edge-to-edge) laissent les contrôles accessibles. Si Windows refuse les liens symboliques, il copie la bibliothèque Rust de l’architecture demandée puis lance la tâche Gradle correspondante. Une erreur de compilation Rust interrompt la construction.

**Utiliser des profils de test.** Avant une désinstallation ou un changement d’appareil, exporter la sauvegarde chiffrée vers un emplacement durable et conserver la clé de récupération séparément. La clé seule ne suffit pas à reconstituer le coffre. Pour préserver les appareils virtuels lors d’un `cargo clean`, créer les profils à conserver dans le répertoire habituel d’Android Studio, en dehors de `target/`.

### Préparer une distribution ARM64

```powershell
npm run android:release
```

Le script vérifie la structure de deux fichiers sous `src-tauri/gen/android/app/build/outputs/`.

- `apk/arm64/release/app-arm64-release-unsigned.apk`
- `bundle/arm64Release/app-arm64-release.aab`

Ces fichiers nécessitent une signature de distribution distincte. Conserver la clé et les mots de passe hors du dépôt. Voir les [instructions de signature Android](https://developer.android.com/build/building-cmdline#sign_cmdline). La commande de préparation ne publie rien. Pour les essais locaux, installer l’APK de débogage correspondant à l’architecture.

La version de test utilise `app.ochat.mobile.debug` et la version de distribution `app.ochat.mobile`. Android sépare leurs données. Avant de passer de l’une à l’autre, exporter une sauvegarde et conserver la clé de récupération. Vérifier la restauration avant de retirer l’application de test.

### Tester le moteur optimisé avec la signature de débogage

Pour reproduire le paquet de test ARM64 sous Windows, exécuter `npm run android:release` ci-dessus et vérifier que la copie ou le lien dans le projet local pointe sur la bibliothèque optimisée. La tâche suivante conserve le nom de paquet de test. Elle réutilise le moteur déjà construit et ne signe aucun fichier de distribution. Définir `ANDROID_HOME` et `JAVA_HOME` pour cette session PowerShell si nécessaire.

```powershell
$native = 'target/aarch64-linux-android/release/libochat_lib.so'
$library = 'src-tauri/gen/android/app/src/main/jniLibs/arm64-v8a/libochat_lib.so'
if ((Get-FileHash $native).Hash -ne (Get-FileHash $library).Hash) { throw 'Bibliothèque ARM64 inattendue' }
Push-Location src-tauri/gen/android
try {
    & "$env:JAVA_HOME/bin/java.exe" -classpath gradle/wrapper/gradle-wrapper.jar org.gradle.wrapper.GradleWrapperMain :app:packageArm64Debug --rerun :app:assembleArm64Debug -x :app:rustBuildArm64Debug --console=plain
    if ($LASTEXITCODE) { throw 'Échec de Gradle' }
    Get-FileHash app/build/outputs/apk/arm64/debug/app-arm64-debug.apk
} finally { Pop-Location }
```

### Installer et lancer sur un émulateur Windows

Dans Android Studio, démarrer un appareil x86_64 depuis **Device Manager** et attendre l’écran d’accueil. Utiliser une image récente avec Android System WebView à jour. Le niveau d’API seul ne garantit pas la prise en charge des fonctions JavaScript et CSS de l’application. Une WebView trop ancienne déclenche un écran d’aide avant la connexion.

Après `npm run android:apk`, relever le numéro de l’émulateur avec ADB et remplacer `emulator-5554` par celui affiché.

```powershell
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Android\Sdk" }
& "$sdk\platform-tools\adb.exe" devices
.\scripts\android\run-emulator.ps1 -Serial emulator-5554
npm run test:android:emulator -- emulator-5554
```

Le [script de lancement](../scripts/android/run-emulator.ps1) cible uniquement l’émulateur indiqué. Il réinstalle l’APK de débogage x86_64 en conservant les données locales, puis contrôle le lancement de l’activité et la présence du processus. Le [contrôle de la WebView](../scripts/qa/android-emulator.cjs) vérifie que le formulaire visible correspond au résultat de `account_status` sans saisir de données. Le compte doit être verrouillé ou absent. Sur un autre PC, une signature de débogage différente peut empêcher la mise à jour. Dans ce cas, utiliser un appareil virtuel vierge pour préserver les données de l’ancien.

### Contrôles sans appareil

```powershell
npm test
npm run test:android
cargo test -p ochat --locked --lib
cargo test -p ochat-core --locked --lib
cargo test -p ochat-core --locked --test chat_media --test multiple_rooms --test read_and_mentions --test reconnect_message_order
```

Le [scénario navigateur](../scripts/qa/android.cjs) emploie Edge, des profils fictifs et des commandes Tauri simulées. Il vérifie la création et le verrouillage d’un compte, la navigation, la conservation des brouillons, les retours à la ligne et l’envoi dans le bon salon ou en privé. Il contrôle aussi les réglages du microphone, le passage du partage d’écran à la caméra et leurs limites de qualité. Les [réglages des notifications](../scripts/qa/android-notifications.cjs) sont testés en français et en anglais. Les tests Rust exercent séparément le réseau entre deux pairs.

### Essai local avec un seul PC

L’[autorisation de réseau local d’Android 17](https://developer.android.com/privacy-and-security/local-network-permission?hl=fr) s’applique aux sockets UDP de l’application, y compris vers l’hôte de l’émulateur. Le bouton proposé dans **Rejoindre** ou **Confidentialité** ouvre la demande système. Un refus laisse le reste de l’application utilisable. Les modes Tor et relais uniquement n’ont pas besoin de cette autorisation et ne proposent pas le bouton.

Pour tester une connexion directe, ouvrir un compte fictif sur l’émulateur et lancer le [pair de diagnostic](../crates/ochat-core/examples/local_peer.rs) dans un terminal du PC. Choisir un chemin de fichier neuf dans un répertoire privé. L’exemple utilise la pile réseau d’Ochat et un profil en mémoire, sans relais.

```powershell
cargo run -p ochat-core --locked --example local_peer -- target/essai-android.txt --android-emulator --direct
```

Le pair inscrit l’invitation dans le fichier, sans afficher le code dans le terminal. Dans Ochat, ouvrir **Rejoindre**, autoriser le réseau local et saisir le contenu du fichier. Garder cette invitation confidentielle. Le premier message du PC confirme la connexion. Envoyer un texte court et vérifier que le PC le renvoie à l’identique après le préfixe `Message received:`. Recommencer sans `--direct` avec un autre fichier pour tester un groupe. Les processus s’arrêtent au bout de dix minutes et suppriment leur invitation à la fermeture normale.

Pour tester la reprise, laisser les processus actifs, arrêter l’application Android, la relancer et déverrouiller le compte. Attendre la reconnexion, puis vérifier l’historique et l’envoi dans chaque conversation. Le [test de régression](../crates/ochat-core/tests/local_retry.rs) couvre la nouvelle tentative après un échec d’invitation. Ces essais locaux ne couvrent pas les correspondants derrière des accès Internet distincts.

## Scénario de validation PC ↔ Android

1. Utiliser un profil de bureau de test isolé avec `OCHAT_PROFILE_DIR` et un appareil virtuel vierge. Créer Alice sur PC et Bob sur Android. Ne jamais copier le profil personnel dans l’émulateur.
2. Garder les deux comptes déverrouillés. Copier l’identifiant public d’Alice, envoyer la demande depuis Bob, accepter sur PC. Tester les relais activés et relever la route réellement utilisée dans le profil du contact. Refaire l’essai en mode relais uniquement et vérifier la route.
3. Envoyer un texte avec accents et emoji dans chaque sens. Créer un groupe depuis le PC, le rejoindre sur Android par invitation, publier dans deux canaux puis revenir au privé. Vérifier la séparation des messages, des brouillons et des compteurs de non-lus.
4. Verrouiller le compte de Bob. Envoyer deux messages depuis le PC, puis redémarrer Ochat sur PC et déverrouiller le compte d’Alice. Déverrouiller celui de Bob et attendre la reconnexion. Vérifier l’ordre et l’absence de doublons. Inverser les rôles pour tester la file locale Android.
5. Fermer puis relancer l’application Android. Vérifier le verrouillage, l’identité et l’historique. Faire pivoter l’écran, ouvrir le clavier et utiliser le geste Retour. Refaire le parcours sur tablette, y compris en fenêtre réduite.
6. Faire répondre immédiatement le client dont l’horloge retarde légèrement. Comparer les horodatages et l’ordre visible sur les deux appareils avant et après redémarrage. Le test Rust `fast_response_follows_a_slightly_ahead_peer_on_both_clients` reproduit le décalage sans modifier l’horloge du système.

### Contrôles complémentaires

- **Dépôt** — Suivre les [contrôles locaux](DEVELOPMENT.md#local-checks) et les [tests du bureau](CI-DESKTOP-BUILDS.md). Les scénarios [de navigation](../scripts/qa/spaces.cjs) couvrent notamment 360, 480 et 780 px dans un navigateur. Vérifier aussi les événements réels de la WebView dans l’émulateur.
- **Matériel ARM64** — Dès qu’un appareil est disponible, répéter le scénario sur un téléphone, puis sur une tablette. Vérifier les transitions Wi-Fi ↔ réseau mobile sur téléphone, la veille prolongée, la consommation, le Bluetooth, l’écho, la caméra et la chauffe selon les fonctions activées. Conserver ces résultats comme non vérifiés tant que seuls des émulateurs sont disponibles.
- **Rapport d’essai** — Consigner la révision du dépôt, le type d’appareil, l’architecture, les versions Android et WebView, la route observée et le résultat de chaque étape. Exclure les clés, les identifiants de contact et les données de profils réels.
