# Swingomètre

Analyse en direct d'un morceau de jazz, pensée pour les danseurs : l'appli écoute la musique
qui passe et affiche **les temps 1 à 8**, **la mesure dans la phrase**, **la section du chorus
(A1, A2, B, A3)** et **le numéro du chorus**. L'historique montre les chorus déjà joués, colorés
par section, et la réponse « se décante » au fil de l'écoute.

C'est une appli web (HTML + JavaScript, sans dépendance) : elle tourne dans le navigateur de
l'ordinateur comme de l'iPhone, et peut s'installer sur l'écran d'accueil (PWA, marche hors ligne).

## Ce que l'on voit

- **Le cadran** : anneau intérieur = les 8 temps du danseur (le 1 et le 5 plus marqués) ;
  anneau du milieu = les mesures de la section en cours ; anneau extérieur = le chorus entier,
  coloré par section, avec un curseur qui tourne.
- **Le gros chiffre** : le temps en cours. Gris tant que l'appli n'est pas sûre du « 1 » du 8,
  doré ensuite.
- **Les indicateurs** : tempo, « 1 », phrases, forme, chacun avec une jauge de confiance.
- **L'historique** : une ligne par chorus, une case par mesure ; l'intensité suit l'énergie de
  l'orchestre, ⚡ marque un break.
- **Le journal** : les découvertes (tempo trouvé, forme reconnue, nouveau chorus…).

## Sources de son

| Source | Où | Comment |
|---|---|---|
| 🎤 Micro | ordi, iPhone | l'appareil écoute la musique de la salle |
| 💻 Son de l'ordi | Chrome / Edge sur ordi | partager un onglet ou l'écran **en cochant « Partager l'audio »** |
| 📁 Fichier | partout | un MP3/WAV/FLAC lu et analysé en même temps |
| ✨ Démo | partout | un petit orchestre de swing synthétique (AABA ou blues) |

## Corriger à la main

L'analyse se trompe parfois, surtout au début. Quelques tapes suffisent :

- **C'est le 1** : tapez au moment où vous entendez le 1 du 8.
- **Début de chorus** : tapez au début d'un chorus (premier A).
- **×2 / ÷2** : le tempo affiché est deux fois trop lent / rapide.
- **Auto** : oublier les corrections.
- **Réglages → décalage** : à augmenter si les temps s'affichent en avance (casque Bluetooth…).
- **Réglages → filtre anti-bruit (micro)** : activé par défaut, voir plus bas.
- **Réglages → enregistrer mes écoutes** : garde le son et vos tapes dans un fichier .wav à
  télécharger à la fin, pour rejouer la soirée et améliorer l'analyse (voir « Tests »).

## Filtre anti-bruit (micro)

Quand le son vient du micro, l'analyse ignore ce qui n'est pas la musique : souffle et
ventilation, conversations, pas des danseurs, claquements de mains. Le filtre agit sur ce que
l'appli calcule, pas sur un son réécouté : il n'ajoute **aucun retard** à l'affichage des temps,
sur iPhone comme sur ordi, et ne coûte presque rien en calcul.

- **Plancher de bruit** suivi bande de fréquence par bande, puis retiré : le bruit de fond
  continu disparaît des attaques et de l'harmonie.
- **Attaques sans l'extrême grave** (< 60 Hz) : les pas et les chocs sur le téléphone ne
  passent plus pour des temps ; un claquement isolé est plafonné.
- **Accents plafonnés** : un claquement de mains ou de verres qui tombe sur un temps vaut
  dix coups de cymbale. Il ne compte pas plus de 1,5 fois l'accent habituel, pour ne plus
  faire basculer le « 1 » ou le début des phrases pendant de longues secondes.
- **Harmonie tenue** : on ne garde d'une note que ce qui dure au moins ~140 ms. Les accords
  de l'orchestre restent, les voix qui glissent et les bruits brefs s'effacent.
- **Indépendant du volume** : un micro qui capte 25 dB plus bas donne le même résultat.

Il ne s'applique qu'à la source 🎤 Micro (le fichier, la démo et le son de l'ordi sont propres).

## Comment ça marche

1. **Descripteurs** (`src/analysis/features.js`) : FFT, flux spectral (les attaques, dans
   toutes les bandes et dans les aigus seuls), chroma (les 12 notes) pour l'harmonie.
2. **Tempo** (`tempo.js`) : autocorrélation de la courbe d'attaques, avec un garde-fou contre
   l'erreur d'octave (en swing, les croches ternaires ne tombent pas à mi-temps). Un autre
   tempo ne remplace le tempo verrouillé que s'il s'impose plusieurs secondes et que sa
   pulsation est plus nette dans les attaques ; en début de morceau, un tempo bien plus net
   s'impose en 1,5 s.
3. **Temps** (`beats.js`) : boucle à verrouillage de phase qui prédit le temps suivant et se
   recale sur les attaques entendues ; l'affichage est donc à l'heure, pas en retard.
4. **Le « 1 »** (`meter.js`) : charleston sur 2 et 4, netteté des accords quand on découpe en
   mesures (bien calées, elles contiennent un accord franc), changements d'harmonie.
5. **Structure** (`structure.js`) : on compare l'harmonie mesure par mesure. Les sections A se
   ressemblent, le pont B tranche ; la bascule de ressemblance donne le début des phrases, la
   répétition donne la longueur du chorus (32 mesures, 16, ou blues de 12), et l'étiquetage
   donne AABA, ABAC… Les accents de batterie (crash en début de section) aident aussi.
6. **Suivi de la forme** (`form.js`) : l'analyse est refaite à chaque mesure ; une réponse
   doit tenir plusieurs mesures avant d'être dorée, et une forme sûre (AABA, blues…) ne
   cède pas tout de suite devant une réponse douteuse (ABCD, AAAA).
7. **Changement de morceau** (`songs.js`) : un silence, ou une musique qui ne suit plus la
   grille des temps. Tant que dure ce doute, rien n'est doré. Au retour : sur la grille et
   sur le « 1 », c'était un break ; une pulsation nette hors de la grille, c'est un nouveau
   morceau, sauf si la musique n'a pas cessé entre-temps (même volume, accords tenus : un
   point d'orgue) : le même morceau repart ailleurs, et l'appli recale les temps sans
   annoncer de nouveau morceau ; sinon (au micro, un passage sans attaques nettes ressemble
   à un blanc), une analyse neuve cherche le « 1 » pendant 8 mesures et l'appli ne réécoute
   que s'il a bougé.

`engine.js` relie ces pièces et répond à « où en est-on à l'instant t ? ». Tout le moteur
(`src/analysis/`) est indépendant du navigateur : il se teste hors ligne.

## Lancer en local

```powershell
python tools/serve.py
```

puis ouvrir <http://localhost:8765>. Le micro marche sur `localhost` ; ailleurs il faut du https.

## Tests

Les tests tournent avec [Bun](https://bun.sh) sur des morceaux de swing synthétiques dont on
connaît la vérité (tempo, temps, « 1 », sections, chorus). Il y a deux niveaux.

### Tests rapides (à lancer après chaque modification, ~20 s)

```powershell
bun test
```

- **Pièce par pièce** (`tests/units.test.js`) : tempo, suivi des temps, « 1 », forme, filtre,
  chacun sur des entrées fabriquées à la main. Quand un test de bout en bout casse, ceux-ci
  disent quelle pièce est en cause.
- **Ce que voit le danseur** (`tests/scenarios.test.js`) : le chiffre affiché toutes les
  0,25 s, comme dans l'appli. On vérifie qu'il n'est presque jamais **doré à tort**, qu'il ne
  saute pas, et qu'il est juste assez vite. Plus les bugs déjà corrigés (48 kHz, ABAC), une
  salle bruyante, une playlist sans blanc et une pause.
- **Vrais morceaux** (`tests/real-songs.test.js`) : ceux de `audio/` (non versionnés),
  décrits dans `tests/real-songs.json` (tempo attendu, forme quand on la connaît, défauts
  connus), écoutés tels quels puis au micro dans une salle simulée. Les défauts connus sont
  des `test.todo` : `bun test --todo` montre où ils en sont. Sans le fichier, le test est
  ignoré.
- **Moteur, FFT, filtre** (`engine`, `fft`, `noise`) et **enregistrements**
  (`recordings.test.js`) : la chaîne enregistrer → fichier → rejeu, puis vos vrais
  enregistrements s'ils ont une référence.

### Banc complet (avant de garder un changement, ~1 min)

```powershell
bun run bench
```

84 écoutes en 9 groupes, avec des taux de réussite plutôt qu'un seul cas qui passe :
4 grilles (AABA, ABAC, rhythm changes, blues) à 3 tempos et 2 graines, 48 kHz, variantes
(intro et tag, breaks, balais, sans batterie, two-beat, tempo qui accélère, autre tonalité,
arrivée en cours de route, swing léger), 3 salles bruyantes de 8 écoutes chacune, des breaks
dans ces salles (l'orchestre s'arrête deux mesures, le soliste continue), playlists et
pauses. Le résultat est comparé à la référence `tools/bench-baseline.json` ; le banc sort en
erreur si un groupe recule. `bun run bench:save` enregistre une nouvelle référence,
`--only "salle bal"` lance un seul groupe, `--detail` montre chaque écoute.

Résultats actuels (relevés toutes les 0,25 s pendant toute l'écoute, y compris le début où
l'appli cherche encore) :

| Groupe | Tempo | Compte juste | Doré | Doré mais faux | Juste dès | Forme | Place dans le chorus |
|---|---|---|---|---|---|---|---|
| grilles | 100 % | 84 % | 42 % | 0 % | 18 s | 100 % | 89 % |
| 48 kHz | 100 % | 84 % | 53 % | 0 % | 32 s | 100 % | 100 % |
| variantes | 100 % | 80 % | 50 % | 1 % | 13 s | 100 % | 94 % |
| salle calme | 100 % | 82 % | 46 % | 0 % | 34 s | 100 % | 87 % |
| salle de bal | 100 % | 78 % | 35 % | 0 % | 34 s | 100 % | 76 % |
| salle bondée | 100 % | 75 % | 20 % | 1 % | 44 s | 75 % | 57 % |
| breaks en salle | 100 % | 84 % | 32 % | 1 % | 28 s | 100 % | 86 % |
| playlists | 100 % | 80 % | 32 % | 1 % | 121 s | 100 % | 73 % |
| pause de 4 s | 100 % | 61 % | 3 % | 0 % | 95 s | 100 % | 95 % |

*Doré mais faux* est le chiffre qui compte le plus pour un danseur : quand le compte est doré,
il est juste dans 99 à 100 % des cas. *Juste dès* : médiane du moment où le compte devient
juste et le reste. Dans les playlists, le nouveau morceau est repéré dans 83 % des cas, y
compris sans blanc entre les deux.

### Autres outils

```powershell
bun tools/simulate.js 160 aaba 3
```

affiche toutes les 10 s ce que le moteur a compris (arguments : BPM, `aaba`, `abac`, `rhythm`
ou `blues`, nombre de chorus, début de l'écoute en secondes, graine).

```powershell
bun tools/bench.js --sans-filtre
```

refait le banc filtre anti-bruit coupé, pour mesurer ce qu'il apporte dans les salles
simulées (`src/demo/room.js` : petite enceinte, réverbération, souffle, brouhaha, pas,
claquements). `--filtre '{"chromaHold":5}'` essaie d'autres réglages du filtre. Sur 8 écoutes
par salle, sans → avec filtre (le tempo est juste partout) :

| Salle | Compte juste | Doré mais faux | Forme reconnue |
|---|---|---|---|
| calme (conversations 12 dB sous la musique) | 68 % → 82 % | 7 % → 0 % | 88 % → 100 % |
| bal (4 dB sous la musique) | 59 % → 78 % | 3 % → 0 % | 50 % → 100 % |
| bondée (aussi fort que la musique) | 46 % → 75 % | 22 % → 1 % | 25 % → 75 % |

### Vrai son : enregistrer puis rejouer

Le synthétique ne remplace pas une vraie soirée. Dans **Réglages**, cochez **Enregistrer mes
écoutes** : l'appli garde le son exactement tel que le moteur l'a reçu, avec vos tapes
« C'est le 1 » et « Début de chorus », et propose **Télécharger le .wav** à la fin de
l'écoute (12 min au plus ; rien n'est envoyé nulle part). Depuis le lien Claude, le
fichier arrive en **.zip** (la visionneuse n'accepte pas les .wav) : inutile de le
décompresser. Déposez le fichier dans `recordings/` (non versionné), puis :

```powershell
bun run replay
```

Le moteur réécoute le fichier sans appliquer vos tapes, et les prend comme vérité : sur
chaque « C'est le 1 », l'appli affichait-elle 1 ? sur chaque « Début de chorus », était-elle
au début d'un chorus ? `bun tools/replay.js recordings --save` fige le résultat comme
référence ; `bun test` vérifie ensuite que l'analyse ne recule pas sur vos enregistrements.
N'importe quel WAV marche aussi (sans tapes, on ne mesure que le tempo et la forme).

## En lien Claude (test sans installation)

L'appli est aussi publiée en artefact privé sur claude.ai. Le cadre de la page y bloque le
micro et le partage d'écran : on teste avec **📁 Fichier** (un vrai morceau) ou **✨ Démo**.
Avec **Enregistrer mes écoutes**, on peut y taper les « 1 » d'un vrai morceau et récupérer
l'écoute en .zip pour le rejeu.
Pour republier après une modification, publier les fichiers servis (`index.html`,
`manifest.webmanifest`, `sw.js`, `src/`, `icons/`). L'artefact déclare la capacité
`downloads` (téléchargement de l'enregistrement).

## Sur l'iPhone

Le micro de Safari exige une adresse **https** : il faut mettre l'appli en ligne une fois.
C'est un site statique, rien à compiler.

```powershell
bun run site
```

prépare le dossier `site/` (seulement la page, l'appli et les icônes : ni tests, ni
enregistrements). Glissez ce dossier sur <https://app.netlify.com/drop> (compte gratuit, sinon
le site disparaît au bout d'une heure) ; GitHub Pages marche aussi. Pour une nouvelle version,
relancez `bun run site` et glissez de nouveau le dossier (Netlify : onglet *Deploys* du site).

Sur l'iPhone, ouvrir l'adresse dans Safari, choisir 🎤 Micro et autoriser le micro, puis
**Partager → Sur l'écran d'accueil**. L'appli se lance alors en plein écran, garde l'écran
allumé pendant l'écoute et fonctionne hors connexion. Faites jouer la musique sur un autre
appareil (enceinte, ordinateur) : l'iPhone qui joue lui-même la musique baisse le son quand
le micro s'ouvre.

## Limites connues

- **Éprouvé surtout sur de la musique synthétique**, bruit de salle compris. Les
  enregistrements de vraies soirées (voir « Tests ») sont le moyen de le vérifier.
- **Sans batterie**, un AABA reste gris : sans charleston sur 2 et 4 ni crash, le « 1 »
  contre le « 3 » n'est pas tranché (le tempo et les temps tiennent). Le blues sans batterie
  passe mieux grâce à son harmonie.
- **Après une pause** de quelques secondes, l'appli reprend l'analyse de la forme à zéro :
  le compte revient vite, la place dans le chorus plus lentement.
- **Salle bondée** : le tempo et les temps tiennent ; la forme et le « 1 » du 8 deviennent
  fragiles, et l'appli reste alors grise plutôt que de se tromper en doré.
- **Vrais morceaux au micro** (deux morceaux testés, dans une salle simulée avec 8 bruits
  différents) : le tempo est juste 99 % du temps après 30 s. Au début, il peut se tromper
  jusqu'à 17 s (l'intro de *Benny's Bugle* est un riff à « 3 contre 4 »). Un passage sans
  attaques nettes rend l'appli grise. Elle vérifie alors le « 1 ». Si la grille a glissé d'un
  temps, elle réécoute en gardant le tempo (« Temps décalés : nouvelle écoute »). Après un
  long passage confus, elle annonce encore parfois à tort un « Nouveau morceau » (2 écoutes
  sur 48, en son propre et dans trois salles) ; elle réécoute alors de la même façon. La forme y
  reste moins sûre que sur le synthétique. Sur *Solid As A Rock*, l'écoute au micro place
  souvent le « 1 » sur le 3 de l'écoute propre, sans qu'on sache encore laquelle a raison.
- Formes reconnues : sections de 8 mesures (AABA, ABAC, 16 mesures) et blues de 12. Les
  chorus raccourcis et les formes irrégulières peuvent dérouter l'analyse ; d'où les boutons
  de correction.
- Le mode hors ligne (service worker) n'a pas pu être vérifié dans le navigateur de
  développement utilisé ; il est standard mais à confirmer sur l'iPhone.

## Structure du dépôt

```
index.html, manifest.webmanifest, sw.js   page, installation, hors ligne
src/analysis/   moteur d'analyse (sans DOM) :
  engine.js       chef d'orchestre : son → temps, « 1 », compte du 8, place dans la forme
  features.js     descripteurs (attaques, harmonie) et filtre anti-bruit
  fft.js          transformée de Fourier
  tempo.js        tempo (autocorrélation)
  beats.js        suivi des temps (boucle à verrouillage de phase)
  meter.js        le « 1 » de la mesure
  structure.js    forme (sections de 8 mesures, blues) à partir de l'harmonie
  form.js         suivi de la forme au fil de l'écoute, place de chaque mesure
  songs.js        changement de morceau sans silence
  music.js        outils partagés : accords, tonalité
src/audio/      sources audio, processeur Web Audio, enregistrement (.wav)
src/ui/         cadran et historique
src/demo/       orchestre synthétique (démo et tests)
tests/          tests rapides (bun test)
tools/          banc complet, rejeu, simulateur, scénarios, serveur local, icônes
recordings/     vos écoutes enregistrées (non versionnées)
audio/          vrais morceaux pour les tests, .m4a et .wav (non versionnés)
icons/          icônes de l'appli
```
