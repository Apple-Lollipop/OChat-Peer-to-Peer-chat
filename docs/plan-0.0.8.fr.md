# Ochat 0.0.8 — Suivi du plan d’implémentation

Base de travail du 13 décembre 2026 · [0.0.7, commit 82d3a02](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/tree/82d3a02dba70ea77b13a94c5663fdaf86a85aed6)

**Objectif de la version** — Un utilisateur doit pouvoir rouvrir son compte, retrouver chaque message dans le bon canal et choisir une seule fois quoi faire d’un transfert. Les changements proposés conservent Rust, Tauri, le protocole réseau et les identités actuelles.

Les cases cochées correspondent au travail local. Le [rapport de validation](VALIDATION-0.0.8.fr.md) distingue les essais effectués et les contrôles de publication qui restent à mener.

## Ordre de travail

| Lot | Résultat attendu | Dépendance |
|---|---|---|
| A · Transferts | Les deux tests actuellement en échec passent et les décisions persistent | Premier correctif isolé |
| B · Coffre | Un compte qui dépasse 100 000 objets peut redémarrer et être restauré | Commencer les essais en parallèle de A |
| C · Brouillons | Chaque conversation et chaque canal retrouvent leur propre texte | Indépendant de A et B |
| D · Historique | Fichiers et vocaux restent dans leur canal, y compris depuis le centre de transferts | Après A et C pour réutiliser leurs règles |
| E · Performances | Les longs historiques s’ouvrent progressivement et restent navigables | Après B et D pour la pagination native |
| F · Publication | Une régression bloque la publication et sa reprise | Préparer après A, valider sur la version complète |

Le coffre est le risque le plus grave. Le lot A offre le point de départ le plus rapide pour rétablir les tests existants. Chaque lot doit pouvoir être examiné séparément, avec un test qui reproduit le problème avant la correction.

## A · Distinguer une offre active d’une pièce jointe conservée

Dans [network.rs](../crates/ochat-core/src/network.rs), `incoming_offer` peut retrouver une offre dans l’historique après son retrait de la liste active. Vérifier ce chemin en priorité.

- [x] Séparer les opérations de décision, de reprise et de consultation. Identifier le salon, l’expéditeur et l’offre dans le [cœur](../crates/ochat-core/src/hub.rs) et les [commandes du bureau](../src-tauri/src/main.rs).
- [x] Après refus ou réception vérifiée, conserver la trace dans l’historique et fermer l’offre pour ce destinataire. Une reconnexion ne doit pas la réactiver. Un échec d’écriture ou une interruption doit permettre une nouvelle tentative valide.
- [x] Préserver la lecture locale d’un vocal déjà reçu, la suppression synchronisée et la protection des fichiers existants. Toute nouvelle copie doit résulter d’une action explicite.

**Validation** — Les assertions d’origine de [attachment_decisions](../crates/ochat-core/tests/attachment_decisions.rs) et [peer_to_peer](../crates/ochat-core/tests/peer_to_peer.rs) passent sans être affaiblies. Tester trois personnes, dont une refuse et une accepte, avec et sans coffre. Répéter après reconnexion et, pour les comptes persistants, après redémarrage.

Commande à exécuter avant et après le correctif, depuis la racine du dépôt.

```sh
cargo test -p ochat-core --locked --test attachment_decisions --test peer_to_peer --no-fail-fast -- --test-threads=1
```

## B · Rouvrir et sauvegarder les gros comptes

Le seuil concerne tous les objets du coffre. Un message envoyé peut produire une entrée d’historique et une entrée de livraison distinctes. La 0.0.7 accepte le 100 001ᵉ objet puis échoue lors du parcours complet nécessaire au démarrage et à l’export.

- [x] **B1 — Accès au profil.** Créer des profils temporaires de 99 999, 100 000 et 100 001 objets. Dans [vault.rs](../crates/ochat-core/src/vault.rs), dissocier la limite du cache de la capacité du coffre. Parcourir les objets par lots sur une vue cohérente de SQLite. Éviter la reconstruction de l’index complet après chaque écriture.
- [x] **B2 — Intégrité.** Adapter le [nettoyage des images](../crates/ochat-core/src/vault_blobs.rs), les suppressions de salons et la migration d’anciens profils. Vérifier toutes les références avant de supprimer des données. Si une lecture échoue, annuler l’opération sans nettoyage partiel.
- [x] **B3 — Portabilité.** Garder la lecture des sauvegardes v1 et v2. Conserver l’export v2 pour les archives compatibles avec la 0.0.7. Pour plus de 100 000 objets portables, prévoir une version distincte, signalée à l’utilisateur, avec import et export bornés. Conserver le plafond actuel de 256 Mio pour cette version. Tester aussi la sauvegarde automatique avant migration.

**Validation** — Pour chaque seuil, ouvrir le compte, écrire, fermer, redémarrer, exporter et restaurer dans un autre dossier. Comparer identité, historique, images référencées et messages en attente. Tester les anciens formats, l’espace disque insuffisant, une archive endommagée et un import interrompu. Le profil de destination doit rester utilisable en cas d’échec. Au-delà du plafond de taille, expliquer la limite sans tronquer l’archive ni empêcher l’accès au compte.

**Décision sur B3** — La version locale exporte automatiquement en v3 au-delà de 100 000 objets portables. La 0.0.7 ne lit pas ce format. Les [règles de compatibilité](DEVELOPMENT.md#backup-and-recovery) et les essais de restauration sont documentés. Une revue indépendante du format reste recommandée avant diffusion.

## C · Isoler les brouillons

- [x] Dans [app.js](../ui/app.js), centraliser les transitions déclenchées par sélection, création, invitation et événement natif. Sauvegarder le brouillon sous la clé du salon et du canal quittés avant de changer la sélection. Restaurer uniquement celui de la destination.
- [x] Ignorer une réponse tardive après changement de conversation ou verrouillage. Effacer les brouillons en mémoire au verrouillage et les clés du salon lors de sa suppression.

**Validation** — Dans [composer.test.cjs](../tests/composer.test.cjs), partir d’un message privé avec texte, réponse, mention et emoji. Créer ou rejoindre un groupe, puis revenir au privé. Le groupe affiche son propre brouillon ou un champ vide. Le privé retrouve son contenu. Tester les deux ordres possibles entre événement et réponse native, un échec d’adhésion et un changement rapide. Vérifier qu’aucun texte n’est envoyé automatiquement.

## D · Retrouver les fichiers au bon endroit

- [x] Définir une règle commune de lecture du canal et de l’identifiant. Les messages portent ces champs directement et les pièces jointes dans `offer`. Conserver le canal par défaut pour les anciens événements de groupe dépourvus de canal. Préserver les conversations privées sans canal.
- [x] Appliquer cette règle au [filtrage de l’historique](../crates/ochat-core/src/channel_node.rs), à la recherche et aux opérations sur les pièces jointes. Dans le [centre de transferts](../ui/productivity.js), ouvrir le bon salon et centrer la ligne du fichier, même hors des 450 dernières entrées. Afficher une indication claire si l’élément a été supprimé.

**Validation** — Envoyer un texte, un fichier et un vocal dans `#projects`. Après changement de canal puis redémarrage, les trois doivent être présents uniquement dans `#projects` chez les deux participants. Vérifier le saut depuis « View message » sur un transfert entrant et sortant. La consultation ne doit déclencher aucun téléchargement.

## E · Mesurer et réduire le coût de l’historique

- [x] Mesurer sur les mêmes profils de 500, 5 000 et 50 000 entrées le temps d’ouverture, le nombre d’objets lus, le volume transmis à l’interface et la mémoire. Distinguer démarrage à froid et réouverture.
- [x] Proposer une première page de 100 entrées et charger les précédentes au défilement. Utiliser un ordre stable, y compris lorsque deux messages ont la même date. Préserver la position de lecture, la recherche ciblée, les non-lus et les arrivées en direct.
- [x] Vérifier que le cœur évite de déchiffrer et trier tout le salon à chaque page. Si un nouvel index persistant devient nécessaire, examiner sa confidentialité et sa reconstruction avant de modifier le stockage.

**Validation** — Sur 5 000 messages, le premier affichage ne transfère que la première page. Remonter jusqu’au premier message sans doublon ni saut, puis revenir au dernier. Publier les mesures avant et après. Si cette optimisation retarde les correctifs A à D, livrer ces correctifs avec les mesures et reporter la pagination à la version suivante.

## F · Tester avant publication

- [x] Ajouter une tâche de tests Linux en parallèle des trois compilations dans [build.yml](../.github/workflows/build.yml). Conditionner la publication à sa réussite. Vérifier aussi les tests propres au bureau Windows sur un environnement Windows.
- [x] Adapter [la reprise de publication](../scripts/release/verify-build-run.cjs) et [ses tests](../tests/release-publish.test.cjs). Pour la nouvelle chaîne, une tâche de tests absente, échouée ou annulée doit bloquer la reprise. Distinguer les anciens builds par la version de leurs sources vérifiées.
- [x] Actualiser le [README](../README.md), les [prérequis](DEVELOPMENT.md), le [guide Linux](../LINUX.md) et les [instructions de publication](CI-DESKTOP-BUILDS.md). Aligner le dossier de sortie du [script macOS local](../scripts/macos/build.sh) sur le DMG réellement produit.
- [x] Une fois les correctifs validés, synchroniser la version 0.0.8 dans les manifestes npm, Cargo et Tauri et leurs fichiers de verrouillage. Préparer les notes dans `scripts/release/notes.json` en indiquant quelles sauvegardes peuvent être restaurées sur quelle version.

### Contrôles de sortie

Sur Windows, utiliser la version Node indiquée dans [le dépôt](../.node-version). Le scénario d’interface actuel utilise Edge. Une exécution sur Linux devra sélectionner un navigateur disponible.

```sh
npm ci
npm test
npm run test:workspace
cargo fmt --all -- --check
cargo check --workspace --locked
cargo test -p ochat-core --locked --no-fail-fast
cargo test -p ochat --locked
node scripts/release/check-version.cjs
node scripts/security/verify-vendored-glib.cjs
```

- [x] Aucun échec dans les suites locales. Documenter les tests ignorés et leur environnement requis. La référence 0.0.7 est de 301 succès JavaScript, 13 succès Tauri, 191 succès Rust du cœur, 2 échecs et 7 tests ignorés.
- [ ] Effectuer un essai à deux machines sur des réseaux distincts avec coupure, reprise, fichier et vocal. Valider le démarrage des paquets Windows, Linux et macOS ARM64.
- [ ] Lancer « Desktop builds » avec le champ `release_tag` vide pour produire les paquets sans diffusion. Vérifier les versions, les livrables et leurs empreintes. Tester la reprise avec des données fictives. En cas d’échec, conserver la version publiée et les profils existants.

## Après la stabilisation

L’écriture atomique de l’historique et de la file d’envoi est intégrée. Le test de panne reproduit le problème initial et vérifie l’annulation des deux écritures. Un second test vérifie la limite existante de 1 000 messages et la possibilité d’envoyer à nouveau après une annulation. Reste à décider du comportement souhaité lorsqu’un membre d’un groupe reste absent longtemps. La refonte visuelle, l’accueil et la traduction française restent à traiter séparément.
