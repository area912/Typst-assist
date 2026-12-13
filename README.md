# Typst Assist

Un éditeur [Typst](https://typst.app) **local et hors ligne**, qui s'utilise dans votre navigateur.

Un petit serveur Python (bibliothèque standard uniquement) tourne sur votre machine : il enregistre vos fichiers et les compile avec la commande `typst`. Vos documents ne quittent jamais votre ordinateur.

## Fonctionnalités

- Éditeur avec coloration syntaxique Typst, numéros de ligne, parenthèse liée surlignée, fermeture automatique des `( [ { "`
- Aperçu en direct (multi-pages, zoom) et export PDF
- Arborescence de projet : dossiers, glisser-déposer, menu clic droit, actualisation automatique si le disque change
- Images : import, glisser-déposer et collage de captures d'écran
- Écran d'accueil (projets épinglés et récents) et navigateur de dossiers pour ouvrir ou créer un projet
- Intégration Git : commit, pull, push, branches, anciens commits, couleurs des fichiers
- *(optionnel)* Assistant IA 100 % local, basé sur `llama.cpp`, spécialisé dans l'aide à l'écriture de Typst
- Aide complète intégrée (bouton **?** du rail, ou menu Aide)

## Prérequis

| Élément | Obligatoire | Remarque |
|---|---|---|
| Python **3.9 ou plus** | oui | Aucune bibliothèque à installer (`pip` inutile) |
| CLI **`typst`** | oui | Voir ci-dessous |
| Navigateur récent | oui | Chrome, Chromium, Edge ou Firefox à jour |
| Git | non | Pour le menu Git |
| `llama.cpp` + un modèle `.gguf` | non | Pour l'assistant IA local |

Conçu et utilisé sous **Linux**. macOS et Windows ne sont pas testés ; le code en tient compte en partie, mais des ajustements peuvent être nécessaires.

## Installation

### 1. Vérifier Python

```bash
python3 --version      # 3.9 ou plus
```

### 2. Installer la CLI Typst

| Système | Commande |
|---|---|
| Fedora | `sudo dnf install typst` |
| Arch / Manjaro | `sudo pacman -S typst` |
| macOS (Homebrew) | `brew install typst` |
| Via Rust | `cargo install --locked typst-cli` |
| Autres (Debian, Ubuntu, Mint…) | binaire officiel, voir ci-dessous |

Binaire officiel (Linux x86-64 ; pour ARM, remplacez par `aarch64`) :

```bash
cd /tmp
curl -LO https://github.com/typst/typst/releases/latest/download/typst-x86_64-unknown-linux-musl.tar.xz
tar -xf typst-x86_64-unknown-linux-musl.tar.xz
install -Dm755 typst-x86_64-unknown-linux-musl/typst ~/.local/bin/typst
```

Vérifiez que `~/.local/bin` est dans votre `PATH`, puis :

```bash
typst --version
```

### 3. Récupérer Typst Assist

Copiez le dossier du logiciel où vous voulez (par exemple `~/typst-assist`). Il doit contenir au minimum :

```
typst-assist/
├── server.py        serveur local (point d'entrée)
├── skill.py         fiches d'exemples Typst pour l'assistant IA
├── index.html       page de l'application
├── app.js           interface : arborescence, éditeur, compilation
├── highlight.js     coloration syntaxique et parenthèses
├── ai.js            assistant IA
├── git.js           menu Git
├── style.css        styles
└── icons/           icônes de l'interface (fichiers .svg)
```

> Le dossier `icons/` est indispensable : sans lui, les boutons s'affichent sans icône.

### 4. Lancer

```bash
cd ~/typst-assist
python3 server.py
```

Le navigateur s'ouvre sur <http://127.0.0.1:8000>. Sinon, ouvrez cette adresse vous-même.

Pour ouvrir directement un projet :

```bash
python3 server.py ~/Documents/mon-rapport
```

Au premier lancement sans argument, un projet d'exemple est créé dans `projet/`. Les lancements suivants rouvrent le dernier projet utilisé.

**Arrêter** : `Ctrl+C` dans le terminal, ou menu *Fichier › Quitter l'application*.

*Optionnel — lanceur de bureau* (`~/.local/share/applications/typst-assist.desktop`) :

```ini
[Desktop Entry]
Type=Application
Name=Typst Assist
Path=/chemin/vers/typst-assist
Exec=python3 server.py
Terminal=true
```

### 5. Git (optionnel)

```bash
sudo apt install git      # Debian / Ubuntu / Mint
sudo dnf install git      # Fedora
```

Git ne peut pas demander de mot de passe depuis l'application : pour `pull` et `push`, configurez une clé SSH (avec agent) ou un `credential.helper`.

## Première utilisation

1. Sur l'écran d'accueil, cliquez sur **Ouvrir ou créer un projet** (ou menu *Fichier › Nouveau projet…*).
2. Ouvrez `main.typ` dans l'arborescence et écrivez : l'aperçu se met à jour tout seul.
3. Le bouton d'export de la barre d'aperçu produit le PDF.
4. Le bouton **?** du rail ouvre l'aide complète (fichiers, éditeur, Git, IA, raccourcis, dépannage).

Le chevron **‹** en haut à gauche ramène à l'écran d'accueil.

## Assistant IA local (optionnel)

L'assistant utilise `llama-server` (projet [llama.cpp](https://github.com/ggml-org/llama.cpp)) et un modèle au format GGUF. Tout reste sur votre machine.

### Installer llama.cpp

```bash
git clone https://github.com/ggml-org/llama.cpp
cd llama.cpp
cmake -B build            # ajoutez -DGGML_CUDA=ON (NVIDIA) ou -DGGML_VULKAN=ON si besoin
cmake --build build --config Release -j
# le programme est build/bin/llama-server
```

Des binaires précompilés existent aussi sur la page des versions du projet. Utilisez une version **récente** : l'application emploie des options comme `-fa on` et `--cache-ram`.

### Choisir un modèle

Prenez un petit modèle de code, de préférence quantifié en 4 bits (`Q4_K_M` ou `Q4_K_S`), par exemple une variante *Coder* de 1 à 2 milliards de paramètres : environ 1 à 1,5 Go de fichier. Déposez le `.gguf` dans un dossier de votre choix (par défaut `models/` à côté de `server.py`). Comptez de l'ordre de 2 Go de mémoire (RAM ou VRAM) avec un contexte de 4096 tokens.

### Activer

1. Menu **AI › Configuration…** : renseignez le dossier des modèles, choisissez le modèle et indiquez le chemin complet de `llama-server`.
2. Menu **AI › Enable** : l'icône de l'assistant apparaît dans le rail.
3. Posez une question : le modèle se charge à la première utilisation.

Réglages principaux :

| Réglage | Rôle |
|---|---|
| Couches sur le GPU | `0` = tout sur le CPU, `99` = tout sur le GPU. À baisser si la mémoire vidéo déborde |
| Contexte | Mémoire de la conversation, en tokens |
| Décharger après (min) | Libère la mémoire après inactivité (`0` = jamais) |
| Cache 8 bits | Réduit la mémoire du contexte |
| Réponse max | Longueur maximale d'une réponse |

L'assistant peut, si vous cochez la case prévue, écrire des fichiers dans le projet. Versionnez votre projet avec Git avant de l'autoriser.

## Fichiers créés par le logiciel

| Fichier / dossier | Contenu |
|---|---|
| `config.json` | Dernier projet ouvert |
| `ai.json` | Configuration de l'assistant IA |
| `llama.log` | Journal de `llama-server` (utile en cas de problème) |
| `projet/` | Projet d'exemple créé au premier lancement |
| `models/` | Dossier de modèles par défaut |

Les préférences d'interface (projets récents et épinglés, tailles des panneaux, zoom, fichier principal par projet…) sont stockées dans le navigateur, pour l'adresse `127.0.0.1:8000`.

## Sécurité

- Le serveur n'écoute que sur **127.0.0.1** et refuse les requêtes dont l'hôte ou l'origine n'est pas `127.0.0.1:8000` / `localhost:8000`, ce qui protège contre les pages web tierces.
- Il n'a **aucune authentification** : ne le rendez pas accessible depuis le réseau (ne remplacez pas `127.0.0.1` par `0.0.0.0`). Pour un accès distant, passez par un tunnel SSH.
- L'assistant IA n'accepte qu'une adresse locale, masque les liens dans ses réponses et refuse d'écrire des fichiers contenant une action réseau.
- Le logiciel peut lire et modifier tout dossier que vous ouvrez comme projet, et lister vos dossiers dans le sélecteur : lancez-le avec votre compte habituel, pas avec les droits administrateur.

## Dépannage

| Problème | Solution |
|---|---|
| `CLI typst introuvable` au démarrage | Installez Typst (étape 2) et vérifiez `typst --version` dans le terminal qui lance `server.py` |
| `Address already in use` | Un autre programme utilise le port 8000. Fermez-le, ou changez `PORT` en haut de `server.py` |
| Boutons sans icône | Le dossier `icons/` manque ou n'est pas à côté de `server.py` |
| Erreur de compilation | Ouvrez le panneau *Compilation* (icône à visage du rail) : fichier et ligne sont indiqués |
| Paquet `@preview/…` introuvable hors ligne | `typst` doit le télécharger une première fois (avec Internet) ; il reste ensuite en cache |
| `git introuvable` | Installez Git |
| Push ou pull qui échoue | Configurez une clé SSH ou un assistant d'identifiants ; aucune saisie de mot de passe n'est possible |
| IA : `llama-server introuvable` | Donnez son chemin complet dans *AI › Configuration…* |
| IA : `Aucun fichier .gguf` | Vérifiez le dossier des modèles dans la configuration |
| IA : le modèle ne charge pas | Lisez `llama.log` ; baissez les couches GPU ou le contexte |
| IA : l'interface saccade | Réduisez « Threads CPU » ou « Couches sur le GPU » |
| Réglages perdus | Ils sont liés au navigateur et à l'adresse `127.0.0.1:8000` |

## Mettre à jour, désinstaller

- **Mise à jour** : remplacez les fichiers du dossier (conservez `config.json`, `ai.json` et vos modèles).
- **Désinstallation** : supprimez le dossier du logiciel ; vos projets, stockés ailleurs, ne sont pas touchés.

## Structure du code

| Fichier | Rôle |
|---|---|
| `server.py` | Serveur HTTP local : fichiers du projet, compilation `typst`, Git, pilotage de `llama-server` |
| `skill.py` | Ajoute à l'assistant des exemples Typst vérifiés selon la question posée |
| `index.html`, `style.css` | Page et styles |
| `app.js` | Menus, arborescence, éditeur, compilation, accueil, projets |
| `highlight.js` | Coloration syntaxique et appariement des parenthèses |
| `ai.js` | Panneau et configuration de l'assistant |
| `git.js` | Menu Git |
| `icons/` | Icônes SVG de l'interface |

## Remarques
Application entièrement généré par IA. ~35 prompts, ~2L d'eau et 500Wh d'electricité (très approximatif)

## Licence

MIT
