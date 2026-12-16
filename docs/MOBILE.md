# Ochat sur téléphone

Cette préversion partage l’interface de conversation entre iPhone et Android. Pour tester avec un PC, ouvrir **deux comptes Ochat distincts** et démarrer l’essai avec les deux applications à l’écran. Voir [l’installation iPhone](IOS.md) et [l’installation Android](ANDROID.md).

## Se déplacer entre groupes et amis

Dans une conversation, toucher le chevron en haut à gauche ou balayer depuis le bord gauche. Le panneau s’ouvre sur le groupe ou les contacts. Utiliser **Groupes** et **Amis** pour changer de liste. Balayer le panneau vers la gauche ou toucher la croix pour le refermer. Le brouillon reste dans sa conversation. Les animations suivent le réglage de réduction des mouvements du téléphone.

Dès l’acceptation d’une demande d’ami, les deux comptes retrouvent le contact dans **Messages privés**, même si la conversation est vide. Toucher son nom pour ouvrir la discussion. Si un échange existe, Ochat réutilise la conversation.

## Rester joignable

Dans **Réglages → Notifications**, autoriser les alertes, vérifier leur contenu et envoyer un test. Les notifications locales dépendent de la présence du pair sur le réseau. Les préférences du salon, les heures calmes et le statut occupé s’appliquent.

- **Android** — Pour les messages, les appels entrants et les nouvelles demandes d’ami quand une autre app est affichée, choisir **Rester connecté en arrière-plan**. La notification permanente confirme le service. Le réglage est mémorisé sur cet appareil et prend effet à l’ouverture du compte. Android peut restreindre le réseau en veille. Verrouiller le compte ou fermer complètement Ochat arrête le service.
- **iPhone** — Une alerte locale peut s’afficher pendant que le processus reçoit encore les événements, par exemple lors d’un appel en cours. [iOS peut suspendre le processus](https://developer.apple.com/documentation/xcode/configuring-background-execution-modes). Dans ce cas, rouvrir Ochat pour retrouver les pairs. L’application n’utilise aucun serveur de réveil ni de stockage de messages.
- **Au retour** — Ochat interroge le moteur natif sur les appels, les contacts, l’activité et les non-lus. Un appel déjà terminé ne peut plus être décroché.

## Revenir dans Ochat pendant un partage

Quand le téléphone recharge l’interface, [la reprise de la session native](../src-tauri/src/mobile_resume.rs) n’ouvre aucun nouveau coffre. Elle ne s’applique que si Ochat possède encore la session déverrouillée en mémoire. L’interface récupère l’appel et les commandes de la diffusion déjà confirmée dans cette même session vocale. Une source en attente de confirmation est annulée. La sortie audio est lue sans changer de périphérique. Les brouillons non enregistrés de l’interface peuvent être perdus lors d’un rechargement complet.

Un verrouillage volontaire, un changement de mode de connexion et un redémarrage du processus exigent un nouveau déverrouillage. En cas d’échec de communication avec le moteur natif, Ochat propose de réessayer sans présenter de champ de mot de passe. En cas de doute, arrêter la diffusion avec la commande système du téléphone avant de saisir des informations sensibles.

Le test `npm run test:mobile-resume` utilise WebKit et Chromium avec des données synthétiques. Il vérifie la reprise en privé et en groupe, la protection des réglages, un arrêt pendant le chargement, le refus d’un contrôle d’une ancienne session, l’échec du pont natif et le verrouillage explicite.

## Rejoindre un appel

- **Groupe** — Ouvrir le groupe, revenir à son panneau de navigation, puis toucher le nom du salon sous **Salons vocaux**. Choisir au besoin de rejoindre avec le micro coupé, puis confirmer. Les participants doivent être dans le même salon vocal. On peut continuer à lire les salons texte pendant l’appel.
- **Privé** — Toucher le téléphone en haut de la discussion ou accepter l’invitation reçue dans Ochat.
- **Micro** — Couper ou rétablir sa propre voix. Pour participer en mode « appuyer pour parler », maintenir le bouton de parole à l’écran.
- **Casque** — Couper ou rétablir l’écoute de l’appel. Pour modifier le volume d’une seule personne, utiliser ses commandes de participant.
- **Haut-parleur** — L’icône colorée indique la diffusion sur le haut-parleur du téléphone. La désactiver pour revenir à l’écouteur ou à l’accessoire disponible. La sortie dépend du matériel. Sans écouteur intégré, par exemple sur certaines tablettes, brancher un casque pour une écoute discrète.
- **Téléphone rouge** — Quitter le salon vocal ou raccrocher.

En cas de refus du micro, rétablir l’autorisation d’Ochat dans les réglages système puis réessayer. Commencer l’appel avec Ochat à l’écran. L’audio peut continuer en changeant d’application ou en verrouillant l’écran. Sur Android, la notification d’appel permet de raccrocher. Une interruption système, la perte du réseau ou l’arrêt du processus peuvent mettre fin à un appel. Le microphone en mode « appuyer pour parler » est relâché à la perte de focus.

## Enregistrer ou écouter une note vocale

1. Hors appel, ouvrir le privé ou le salon texte voulu. Toucher une fois le **micro** à droite du champ de message. Autoriser son utilisation à la première demande.
2. Parler puis toucher **Terminer l’enregistrement**. L’enregistrement s’arrête automatiquement à trois minutes.
3. Choisir la sortie avec le **haut-parleur**, puis toucher **Lecture** pour réécouter le brouillon. Utiliser la forme d’onde pour se déplacer dans l’enregistrement.
4. Toucher **Envoyer le message vocal** ou **Abandonner**. Le brouillon reste local jusqu’à l’envoi. Changer de conversation ou quitter l’application pendant l’enregistrement peut l’annuler.

Sur une note reçue, le bouton de sortie est à côté de la durée. Pour écouter discrètement, désactiver le haut-parleur **avant** de lancer la lecture. Le débranchement d’un casque suspend la lecture. Pour les premiers essais, régler le volume au minimum et vérifier la sortie avec une note sans contenu privé.

## GIF, images et documents

- **GIF → Risibank** permet de parcourir les nouveautés ou d’effectuer une recherche. Toucher une vignette pour ouvrir l’aperçu, puis confirmer l’envoi. L’étoile permet de retrouver une image dans **Favoris**. Les requêtes de recherche vont au service public RisiBank.
- **+** ouvre les actions de pièce jointe. Choisir une photo ou un fichier, puis vérifier la conversation de destination. Pour les fichiers reçus, garder les deux correspondants en ligne pendant le transfert.
- **Réglages → Profil** permet de choisir son avatar. **Réglages → Compte** donne accès aux emojis personnels et à l’export chiffré. Choisir une destination durable dans le sélecteur système. Conserver la clé de récupération à part. Les fichiers téléchargés sont exclus de la sauvegarde. Tester la restauration depuis l’écran de compte verrouillé sur une installation vierge avant toute migration.

## Vidéo et partage

Pendant un appel, utiliser le bouton écran. Vérifier la source et les personnes présentes avant de partager. Masquer les notifications privées avant tout partage du téléphone entier. Arrêter le partage avant d’ouvrir un contenu sensible. Pendant la capture, les nouvelles alertes d’Ochat masquent le nom et le texte du message. L’ouverture des réglages d’Ochat ou de sa clé de récupération arrête la diffusion sur les deux plateformes. Cette protection ne masque pas les alertes d’autres applications.

- **iPhone sous iOS 27 ou ultérieur** — Choisir **Contenu partagé → Tout l’écran → Choisir avec iOS**, valider le sélecteur système puis **Partager tout l’écran** dans l’aperçu privé. Changer d’app seulement après cette confirmation. Le choix par défaut **Ochat uniquement** est limité à la fenêtre Ochat et s’arrête en quittant l’app. Ce dernier mode reste disponible si la signature personnelle refuse le plein écran. Il est le seul proposé avant iOS 27.
- **Android** — Choisir l’écran entier dans la demande système pour montrer plusieurs applications. Sélectionner une seule application limite la diffusion à cette source. La [projection Android](https://developer.android.com/media/grow/media-projection#status-bar-chip-and-auto-stop) peut s’arrêter au verrouillage de l’écran.
- **Réception** — Remettre Ochat à l’écran pour revoir le flux. Le partage n’inclut pas le son système. La caméra suit des règles différentes et peut s’arrêter à la sortie de l’app.

## Ce qui reste à vérifier sur appareil

Les tests automatisés contrôlent les commandes, les échanges entre pairs, les autorisations refusées et l’interface. Ils ne mesurent pas la sortie sonore du téléphone. Avec un autre compte et des écouteurs sur le PC, essayer successivement un appel privé, un salon de groupe puis un changement de salon en écoute privée. Envoyer une courte note dans chaque sens, vérifier le son sur les deux sorties et débrancher le casque pendant la lecture. Essayer aussi la caméra, le partage, les sélecteurs de fichiers et la restauration dans un environnement de test.

Les fonctions propres au PC, comme les fenêtres flottantes, les raccourcis globaux et le choix d’un périphérique par son pilote, n’ont pas d’équivalent direct dans cette interface. Sur iPhone, aucun service push ne réveille un compte suspendu.

## Connexion Tor

Dans **Réglages → Confidentialité**, activer **Utiliser Tor**, enregistrer puis déverrouiller le compte Ochat. Attendre **Tor est actif** avant d’essayer un message. Cette option est désactivée par défaut. En cas d’indisponibilité de Tor, les connexions protégées restent bloquées. Les participants reconnaissent toujours le compte et les appels peuvent avoir plus de latence. Les liens ouverts dans une autre application sortent du périmètre d’Ochat. Voir [le test sur iPhone](IOS.md#activer-tor-dans-ochat).
