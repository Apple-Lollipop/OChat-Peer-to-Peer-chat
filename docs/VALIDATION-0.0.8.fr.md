# Ochat 0.0.8 — Validation locale

13 décembre 2026 · Windows x64 · Node.js 24.22.1 · Rust 1.100.1 · Edge 159 · Base [v0.0.7](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/tree/82d3a02dba70ea77b13a94c5663fdaf86a85aed6)

## Résultat

| Vérification | Base 0.0.7 | Version locale 0.0.8 |
|---|---|---|
| JavaScript | 301 réussites | 340 réussites |
| Cœur Rust | 191 réussites et 2 échecs | 205 réussites |
| Bureau Tauri | 13 réussites | 15 réussites |
| Interface dans Edge | 4 largeurs | 480, 780, 1 180 et 1 600 px, puis essai dédié à la pagination |
| Démarrage Windows | — | Exécutable de développement 0.0.8, fenêtre réactive, WebView2 démarré et fermeture normale |

Les profils des essais sont temporaires. Le démarrage de l’exécutable a utilisé des dossiers de compte et de navigateur isolés, sans création d’identité. Les contrôles de formatage Rust, de compilation du workspace, de versions des manifestes, d’intégrité des 121 fichiers GLib et des différences Git ont réussi.

Les sept tests de prévisualisation externe, de Risibank, de relais publics et de Tor restent désactivés. Le test de mesure chiffrée et celui de la dernière version stable GitHub s’exécutent séparément, sur demande. Les totaux Rust du tableau proviennent de `cargo test --workspace --locked` et excluent ces essais facultatifs.

## Correctif du déverrouillage

Après la suite complète, 15 tests Rust ciblés ont vérifié le démarrage, l’intégrité des index en cas d’échec de transaction, les conversations supprimées, la pagination, les préférences et les échanges entre pairs. Les 340 tests JavaScript ont été rejoués.

Les 14 scénarios de `node scripts/qa/unlock.cjs` testent le formulaire en anglais et en français avec des données fictives. Ils couvrent le double envoi, le refus du mot de passe, une nouvelle tentative réussie et des pannes de chargement des contacts, de la disposition ou des salons. Une fois la session authentifiée, ces trois lectures secondaires s’exécutent en parallèle. Au bout de quatre secondes, le reste de l’interface devient accessible même si une lecture n’a pas abouti. Une disposition indisponible ne peut pas écraser la disposition enregistrée.

Le [test de démarrage](../crates/ochat-core/tests/unlock_profile.rs) crée un coffre temporaire de 139 259 904 octets contenant 530 objets synthétiques et 24 marqueurs de conversations oubliées. Il essaie un mot de passe incorrect, puis mesure la deuxième tentative, du déverrouillage jusqu’à la lecture des données initiales par le moteur Rust. Le temps exclut la création du profil, le premier refus, le rendu et le trafic entre appareils. Le nombre et la nature des données font varier la durée à taille égale.

| Même code corrigé, une mesure par mode | Vérification du mot de passe | Ouverture totale du moteur |
|---|---:|---:|
| Test sans optimisation | 2,77 s | 44,13 s |
| Test optimisé | 0,11 s | 0,61 s |

Pour rejouer la mesure optimisée, utiliser `cargo test --release --locked --workspace --test unlock_profile -- --ignored --nocapture` avec `CARGO_PROFILE_RELEASE_LTO=false` et `CARGO_PROFILE_RELEASE_OPT_LEVEL=2`. Pour comparer, relancer sans `--release`.

## Interface et mises à jour

À 1 180 px de largeur, le fil dispose de 940 px au lieu de 602 px avec la disposition par défaut. À 1 100 px, il conserve 860 px. Dans un historique de 106 messages, la touche Tab entre une seule fois dans le fil, puis les flèches permettent de parcourir les messages. Les tests utilisent des personnes fictives et des commandes Tauri simulées dans Edge.

| Commande depuis la racine | Vérification |
|---|---|
| `node scripts/qa/design.cjs` | Thèmes clair et sombre, navigation, brouillons, réglages, vérification manuelle et aperçu de partage avec une vidéo de test |
| `node scripts/qa/chat-refresh.cjs` | Clavier, médias, transferts et accusés dans les fenêtres de 480 et 1 180 px |
| `node --test tests/updates.test.cjs` | Vérification automatique, refus, verrouillage, demandes simultanées, erreurs et nouvelle tentative après démarrage simulé de Tor |
| `node scripts/qa/design.cjs --live-updates` | Le bouton dans Edge appelle le contrôle Rust qui interroge GitHub en direct, sans ouvrir de navigateur externe ni installer de fichier |

Le 13 décembre 2026, le contrôle réel a trouvé la version stable 0.0.7 pour un client local 0.0.8. Dans **Réglages → Compte → Mises à jour**, le bouton affiche les deux versions et l’heure du contrôle. À 480 × 520 px, le résultat reste visible même si le bouton se trouvait au bord inférieur du panneau. Une version 0.0.9 fictive permet de tester les deux choix de la fenêtre au-dessus des réglages. La page GitHub n’est demandée qu’après un clic explicite.

Le parcours du bouton dans la fenêtre WebView2 native, les appels entre deux appareils, les lecteurs d’écran et le portail de partage Linux restent à vérifier sur leurs plateformes respectives.

## Régressions vérifiées

- **Transferts.** Les tests d’origine [attachment_decisions](../crates/ochat-core/tests/attachment_decisions.rs) et [peer_to_peer](../crates/ochat-core/tests/peer_to_peer.rs) passent avec leurs assertions intactes. Un troisième participant peut recevoir le fichier qu’un autre refuse. Les décisions restent distinctes après reconnexion et réouverture. Une destination déjà occupée reste intacte et permet une nouvelle tentative ailleurs.
- **Anciens comptes.** Les preuves de refus et les réceptions vérifiées encore présentes en 0.0.7 permettent de retrouver les décisions. L’ancienne version excluait certains justificatifs locaux des archives portables. Une simple acceptation ne prouve pas une réception complète. Une carte d’historique seule ne permet aucun téléchargement.
- **Coffre.** L’ancien code bloquait à 100 001 objets. Les [essais de volume](../crates/ochat-core/src/vault_volume_tests.rs) couvrent 99 999, 100 000 et 100 001 objets, la réouverture, l’export puis la restauration vers un autre répertoire. Ils comparent l’identité, l’historique, une image et la file d’attente. Des erreurs de lecture, d’écriture et une interruption de remplacement de profil ont été simulées.
- **Envoi.** Une panne simulée à la deuxième insertion SQLite laissait un message visible sans entrée de livraison. L’enregistrement est désormais atomique. Le test vérifie l’absence de message, de livraison et d’événement après échec, puis la réussite du nouvel essai. La limite existante de 1 000 messages en attente reste en vigueur. Une annulation libère une place après réouverture.
- **Canaux et brouillons.** Les [tests du compositeur](../tests/composer.test.cjs) couvrent notamment création et invitation, changement rapide, verrouillage et réponses tardives. Les [essais avec des pairs locaux](../crates/ochat-core/tests/history_pages.rs) vérifient la recherche, la restitution des textes, fichiers et vocaux dans le canal d’origine, les dates identiques, les modifications et les insertions pendant la navigation.
- **Publication.** Les tests locaux vérifient qu’une tâche obligatoire absente, annulée ou en échec bloque la reprise. La règle des deux tâches de tests s’applique à partir de la 0.0.8. Les anciennes versions 0.0.1 à 0.0.7 conservent leurs contrôles de provenance et de compilation.

## Mesures de l’historique

### Stockage chiffré

Le [test Rust](../crates/ochat-core/src/vault_history_bench.rs) compare les deux modes de lecture du code actuel sur les mêmes données synthétiques, en compilation de test non optimisée. Les temps à froid comprennent le déverrouillage, la construction commune de l’index en mémoire et une première lecture sérialisée. La réouverture utilise l’index déjà en mémoire. Le cache disque du système reste actif. Ces mesures excluent le réseau, les modifications et réactions, les commandes Tauri et le rendu.

| Messages | Index initial | À froid, complet / page | Réouverture, complet / page | Lignes déchiffrées à la réouverture |
|---:|---:|---:|---:|---:|
| 500 | 184 ms | 3 878 / 3 721 ms | 200 / 41 ms | 500 / 100 |
| 5 000 | 1 904 ms | 7 569 / 5 468 ms | 2 139 / 44 ms | 5 000 / 100 |
| 50 000 | 18 503 ms | 43 639 / 22 149 ms | 19 039 / 44 ms | 50 000 / 100 |

Le déverrouillage d’un grand profil reste coûteux. Sur 50 000 messages, les clés et les coordonnées de l’index représentent au minimum 15,35 Mo, hors structures des arbres et surcoût d’allocation. L’index est reconstruit en mémoire après déverrouillage. Les recherches globales et le calendrier peuvent encore parcourir l’historique complet.

### Interface

Le [scénario Edge](../scripts/qa/history-pages.cjs) compare l’interface du tag 0.0.7 à la version locale avec des commandes natives simulées. Une ouverture et une réouverture par profil ont été chronométrées, conversion JSON et deux trames d’affichage incluses. La mémoire indique la variation du tas JavaScript après récupération des objets inutilisés. Ces chiffres dépendent de la charge de la machine.

| Messages | Première ouverture, 0.0.7 / 0.0.8 | Réouverture, 0.0.7 / 0.0.8 | JSON, en octets | Mémoire JS, en octets |
|---:|---:|---:|---:|---:|
| 500 | 691 / 67 ms | 331 / 57 ms | 225 079 / 45 167 | 1 024 460 / 363 388 |
| 5 000 | 368 / 76 ms | 397 / 70 ms | 2 254 751 / 45 471 | 4 081 168 / 366 832 |
| 50 000 | 1 028 / 82 ms | 1 261 / 78 ms | 22 596 063 / 45 367 | 35 327 700 / 369 876 |

Sur 5 000 messages, 49 chargements vers le haut et 46 vers le bas ont permis de parcourir tout le fil sans perte ni doublon. Le navigateur a conservé au maximum 400 lignes de messages, avec un décalage d’ancrage maximal de 0,5 px. Le saut vers le message 137, l’arrivée d’un message en direct pendant cette lecture, le retour au dernier message et le verrouillage pendant une requête ont réussi.

## Menus, salons vocaux et activité

Les scénarios Edge utilisent des profils fictifs et une interface de communication simulée. Les captures sont enregistrées dans `releases/reports/`.

| Commande depuis la racine | Vérifications |
|---|---|
| `node scripts/qa/menus-refresh.cjs` | Menus de conversation, de salon, de profil et de message, clavier, retour du focus et annulation de l’effacement. Fenêtres de 480 × 520 et 1 180 × 800, en français et anglais dans les deux thèmes. |
| `node scripts/qa/secondary-menus.cjs` | Recherche de commandes, archives, transferts, bibliothèques d’émojis et réactions. |
| `node scripts/qa/voice-roster.cjs --screenshots` | Aperçu sans rejoindre le salon, grille de 50 participants, recherche, locuteurs, commandes au clavier et verrouillage. |
| `node scripts/qa/activity-refresh.cjs` | Fil de 200 événements, filtres, demandes d’amis, erreurs, réponse tardive et verrouillage. |

À 1 180 × 800, la grille présente 25 participants au-dessus du fil et les 50 en vue agrandie. Les petites fenêtres gardent la recherche et le défilement dans la grille, indépendamment de la liste des salons.

## Groupes, amis, partage d’écran et sons du vocal

Les scénarios Edge emploient des comptes fictifs et une interface de test locale. Les partages vidéo proviennent de canevas synthétiques. Le navigateur n’accède ni au microphone ni au bureau.

| Commande depuis la racine | Vérifications |
|---|---|
| `node scripts/qa/spaces.cjs` | Groupes et amis, demandes et compteurs, changement d’espace pendant un appel, brouillons, ordre et favoris. Déplier les présences d’un groupe en arrière-plan conserve le brouillon et les non-lus. Les essais couvrent sept largeurs de 360 à 1 600 px. |
| `cargo test -p ochat-core --locked --lib already_active_voice_participants` | Deux clients locaux et un flux audio simulé. Le second client voit le participant d’un salon vocal personnalisé puis son départ, sans rejoindre l’audio. |
| `node scripts/qa/call-sounds.cjs` | Préécoute des trois sons, réglages indépendants et migration des préférences. Choix de la qualité, refus, nouvelle tentative, aperçu privé, confirmation, arrêt et interruption de l’aperçu en cas de reconnexion. |
| `node scripts/qa/screen-stage.cjs` | Invitations simultanées, accord pour regarder chaque flux, volume du partage, mosaïque, plein écran et fermeture. |

Les essais Rust vérifient les événements des deux côtés d’un appel, les préférences et la file de lecture. Le script `node scripts/generate-call-sounds.cjs --wav` régénère les trois ressources PCM mono à 16 kHz et place les extraits WAV dans `releases/reports/call-sounds/`.

Pour la recette sur deux PC, utiliser la même version sur chaque poste avec les sons activés et un casque. Vérifier l’entrée puis la sortie des deux côtés, y compris micro coupé. Annuler un premier aperçu puis démarrer un partage. Le son de diffusion doit se faire entendre une fois au démarrage, avant le clic sur « Regarder ». Modifier la qualité sur Windows et vérifier l’absence de nouveau son. Couper ensuite le son de partage sur un poste et vérifier que l’autre conserve le sien.

## Appels, invitations et saisie

Les contrôles Edge utilisent des participants et des sources simulés. Les commandes suivantes s’exécutent depuis la racine du dépôt.

| Commande | Vérifications |
|---|---|
| `node scripts/qa/interactions.cjs` | Lancement d’un appel privé, qualité de l’appel, notifications, indicateur de saisie, accès GIF et distinction entre nom du groupe et surnom privé. Les deux noms sont locaux. |
| `node scripts/qa/invitations.cjs` | Cartes d’invitation, actions explicites, affichage compact, refus et masquage du code. |
| `cargo test -p ochat-core --locked --test invitation_codes` | Codes de contact et de groupe, compatibilité, conservation des tickets et ouverture du salon textuel autorisé. |
| `node scripts/qa/sources.cjs` | Miniatures automatiques des écrans et fenêtres visibles avant sélection, masquage, expiration, refus d’accès, aperçu privé, retour au choix de la source, annulation et confirmation. |
| `node scripts/qa/call-sounds.cjs` | Compteur et liste des spectateurs, arrêt depuis la mini-barre et rejet des actions provenant d’un ancien partage. Le test vérifie la stabilité des pseudos, des photos et des statuts pendant les mises à jour du vocal et une erreur passagère, puis le départ et le retour d’un spectateur dans une liste de 17 personnes. |
| `node scripts/qa/catalog-toolbar.cjs --screenshots` | Recherche bilingue, favoris, variantes, navigation au clavier et mini-barre aux deux largeurs. |
| `node scripts/qa/emoji-supplement.cjs` | Correspondance des 3 963 séquences du catalogue avec les ressources locales et rendu des 19 compléments dans Edge. |

Le test Windows de l’encodeur utilise une texture artificielle en mémoire. Pour valider le partage réel, ouvrir une fenêtre de test sans contenu personnel sur un premier PC et rejoindre le groupe depuis un second PC. Vérifier qu’aucune image ne part avant confirmation. Regarder le partage, détacher la vidéo et vérifier qu’un seul spectateur apparaît. Arrêter de regarder puis vérifier que le compteur repasse à zéro. Réduire Ochat et essayer l’arrêt depuis la mini-barre puis depuis la zone de notification sur un nouveau partage.

Tester séparément le sélecteur système qui peut afficher son propre indicateur de capture, la galerie ScreenCaptureKit sur macOS et le portail PipeWire sur Linux. Si le système ne permet pas d’exclure la mini-barre de la capture, elle peut apparaître dans un partage d’écran entier. Pour les annonces de groupe, comparer le départ volontaire avec une reconnexion après interruption réseau.

## Fluidité et connexions de qualité différente

Les étapes ont été chronométrées séparément sur Windows. Le 95ᵉ percentile (p95) indique la durée que 95 % des observations ne dépassent pas. Ces valeurs ne s’additionnent pas et ne mesurent pas la latence entre deux ordinateurs distants.

| Mesure locale | Avant | Après |
|---|---:|---:|
| Texture synthétique 3 840 × 2 160 vers JPEG 1 920 × 1 080, p95 | 35,06 ms | 11,69 ms |
| Texture 1 920 × 1 080 vers JPEG 1 280 × 720, p95 | 14,29 ms | 5,62 ms |
| Intervalle entre deux envois VP8 720p dans Edge, p95 | 39,0 ms | 35,8 ms |
| Intervalle entre les signaux de capture Rust, p95 | 46,50 à 46,79 ms | 33,68 à 33,71 ms |
| Intervalle entre deux images VP8 affichées dans la conversation avec gigue simulée, p95 | 54,1 ms | 45,1 ms |

- `cargo test --locked -p ochat -- benchmark_native_screen_frames --ignored --nocapture` utilise WARP et des textures artificielles. Chaque série comprend six images de chauffe et quarante mesures. Les chiffres du tableau sont les médianes de trois séries. Les performances de la carte graphique et la capture d’une application réelle peuvent varier.
- `node scripts/qa/screen-cadence.cjs` utilise l’encodeur d’Edge avec une animation 720p, une lecture simulée de 5 ms et une transmission simulée de 2 ms. Les trois séries mesurent chacune trois secondes après préchauffage. Avec `--mixed`, les trois séries ont atteint 30 images/s avec deux débits médians de 2,01 et 0,80 Mbit/s. Le débit réellement produit par l’encodeur peut dépasser sa consigne. `--slow` vérifie la baisse du débit commun. `--jpeg` vérifie le mode de compatibilité limité à 15 images/s.
- `cargo test --locked -p ochat-core --lib visual_transport_benchmark -- --ignored --nocapture` suit trois séries de 90 paquets synthétiques entre deux clients QUIC locaux, avec 270 images et 9 images clés reçues. `cargo test --locked -p ochat-core --lib visual` couvre également trois comptes, une connexion ralentie simulée, la perte d’une image secondaire et la reprise sur image clé.
- `node scripts/qa/video-playback.cjs` utilise des images 1080p avec une variation d’arrivée de 0 à 19 ms dans la conversation et dans la fenêtre détachée. Chacune des trois séries comporte 15 images de chauffe et 75 images mesurées. Le lissage peut retarder une image de 15 ms au maximum.

Pour la recette sur Internet, utiliser trois postes et comparer le temps aller-retour du vocal avant le partage, pendant un partage 720p à 30 images/s puis après l’arrêt. Tester l’arrivée et le départ de chaque spectateur, le son du partage et un changement de fenêtre. Consigner le type de liaison directe ou relayée sur chaque poste. Les résultats locaux ne permettent pas de conclure sur une liaison Internet particulière.

## Fermeture, photos et orthographe

Trois essais Windows avec un profil synthétique déverrouillé ont vérifié le clic sur la croix, le même clic avec une visionneuse masquée et une fermeture demandée par Windows. Les trois sorties ont renvoyé le code 0 en 26 à 39 ms. Le profil a pu être rouvert, sans processus WebView2 enfant ni verrou restant sur le coffre. Le journal de débogage WebView2 a signalé le code 1412 lors de la libération d’une classe de fenêtre.

- `node scripts/qa/photo-viewer.cjs` vérifie la molette, le clavier, le déplacement de l’image, la taille réelle, le retour à l’affichage ajusté et la fermeture dans les discussions privées et les groupes.
- `cargo test --locked -p ochat spellcheck` vérifie les dictionnaires intégrés français et anglais, les accents et les limites des requêtes. En français, saisir « ❤️ bonjor ! », choisir « bonjour » au clic droit et vérifier que l’émoji et la ponctuation restent en place. Vérifier aussi la désactivation dans les réglages de l’espace de travail.
- `node scripts/qa/spelling.cjs` vérifie les suggestions au clic droit et au clavier, l’annulation de la correction, la modification et les réponses dans un fil, les groupes et les messages privés. Le test utilise un dictionnaire simulé et couvre aussi les moteurs dépourvus de soulignement natif, le verrouillage pendant une requête et l’envoi du texte sans remplacement automatique.

## Avant diffusion

Les exports restent en v2 jusqu’à 100 000 objets portables. Au-delà, la v3 nécessite Ochat 0.0.8 ou une version ultérieure compatible. Le plafond de l’archive chiffrée reste de 256 Mio. La [documentation de compatibilité](DEVELOPMENT.md#backup-and-recovery) détaille les limites et la copie locale avant migration.

Les essais effectués ne constituent pas un audit de sécurité indépendant. Les contrôles suivants restent ouverts dans le [plan](plan-0.0.8.fr.md).

1. Faire relire le format v3 et la récupération après interruption avant une diffusion publique.
2. Tester une coupure et une reprise entre deux machines sur des réseaux distincts avec fichiers, vocaux et périphériques réels.
3. Exécuter les compilations GitHub sans publication, puis vérifier les paquets Windows, Linux et macOS ARM64 et leurs empreintes. La validation locale n’a créé aucun tag ni publié de version.
