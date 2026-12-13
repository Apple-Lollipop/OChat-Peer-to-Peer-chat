# Correcteur orthographique hors ligne

Dans **Réglages → Espace de travail → Correcteur orthographique**, choisissez la langue de l’interface (par défaut), le français, l’anglais ou la désactivation. Enregistrez pour appliquer ce choix au compte.

Une courte pause de frappe suffit pour souligner les erreurs dans les messages privés, les salons, les réponses, les fils et les modifications. Faites un clic droit sur le mot ou placez le curseur dessus et appuyez sur **Maj + F10**. Choisissez une suggestion, ignorez le mot ou fermez le menu avec **Échap**. L’envoi conserve votre texte.

Les dictionnaires sont intégrés à Ochat. Le correcteur traite localement des lots de mots distincts et ne demande les suggestions que pour le mot sélectionné. Les mots de passe et les champs d’invitation sont exclus. Un nom propre peut être souligné même s’il est exact.

## Vérification de l’interface

Avec les dépendances de développement et Edge installés, exécutez `node scripts/qa/spelling.cjs`. La recette utilise des profils fictifs et une commande de dictionnaire simulée. Elle contrôle notamment le clic droit, le clavier, les emojis, les accents, les lots de 256 mots, les compositions au clavier, le verrouillage et les préférences. Elle produit ses captures dans `releases/reports/spelling/`. Les tests Rust du moteur vérifient les dictionnaires réels séparément.
