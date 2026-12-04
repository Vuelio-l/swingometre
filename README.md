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

## Filtre anti-bruit (micro)

Quand le son vient du micro, l'analyse ignore ce qui n'est pas la musique : souffle et
ventilation, conversations, pas des danseurs, claquements de mains. Le filtre agit sur ce que
l'appli calcule, pas sur un son réécouté : il n'ajoute **aucun retard** à l'affichage des temps,
sur iPhone comme sur ordi, et ne coûte presque rien en calcul.

- **Plancher de bruit** suivi bande de fréquence par bande, puis retiré : le bruit de fond
  continu disparaît des attaques et de l'harmonie.
- **Attaques sans l'extrême grave** (< 60 Hz) : les pas et les chocs sur le téléphone ne
  passent plus pour des temps ; un claquement isolé est plafonné.
- **Harmonie tenue** : on ne garde d'une note que ce qui dure au moins ~140 ms. Les accords
  de l'orchestre restent, les voix qui glissent et les bruits brefs s'effacent.
- **Indépendant du volume** : un micro qui capte 25 dB plus bas donne le même résultat.

Il ne s'applique qu'à la source 🎤 Micro (le fichier, la démo et le son de l'ordi sont propres).

## Comment ça marche

1. **Descripteurs** (`src/analysis/features.js`) : FFT, flux spectral (les attaques) par bandes
   graves / médiums / aigus, chroma (les 12 notes) pour l'harmonie.
2. **Tempo** (`tempo.js`) : autocorrélation de la courbe d'attaques, avec un garde-fou contre
   l'erreur d'octave (en swing, les croches ternaires ne tombent pas à mi-temps).
3. **Temps** (`beats.js`) : boucle à verrouillage de phase qui prédit le temps suivant et se
   recale sur les attaques entendues ; l'affichage est donc à l'heure, pas en retard.
4. **Le « 1 »** (`meter.js`) : charleston sur 2 et 4, netteté des accords quand on découpe en
   mesures (bien calées, elles contiennent un accord franc), changements d'harmonie.
5. **Structure** (`structure.js`) : on compare l'harmonie mesure par mesure. Les sections A se
   ressemblent, le pont B tranche ; la bascule de ressemblance donne le début des phrases, la
   répétition donne la longueur du chorus (32 mesures, 16, ou blues de 12), et l'étiquetage
   donne AABA, ABAC… Les accents de batterie (crash en début de section) aident aussi.

Tout le moteur (`src/analysis/`) est indépendant du navigateur : il se teste hors ligne.

## Lancer en local

```powershell
python tools/serve.py
```

puis ouvrir <http://localhost:8765>. Le micro marche sur `localhost` ; ailleurs il faut du https.

## Tests

[Bun](https://bun.sh) fait tourner les tests sur des morceaux de swing synthétiques dont on
connaît la vérité (tempo, temps, « 1 », sections) :

```powershell
bun test
```

```powershell
bun tools/simulate.js 160 aaba 3
```

Le second affiche, toutes les 10 s, ce que le moteur a compris (arguments : BPM, `aaba` ou
`blues`, nombre de chorus, début de l'écoute en secondes, graine).

```powershell
bun tools/noise-bench.js 1,2,3
```

Ce banc d'essai fait entendre les mêmes morceaux à travers une salle simulée
(`src/demo/room.js` : petite enceinte, réverbération, souffle, brouhaha, pas, claquements),
filtre coupé puis activé. Sur 9 écoutes par salle (forme = AABA ou blues reconnu à la fin) :

| Salle | Tempo et temps, sans → avec filtre | Forme, sans → avec filtre |
|---|---|---|
| calme (conversations 12 dB sous la musique) | 100 % → 100 % | 89 % → 100 % |
| bal (4 dB sous la musique) | 100 % → 100 % | 22 % → 89 % |
| bondé (aussi fort que la musique) | 89 % → 100 % | 0 % → 44 % |

État actuel sur le synthétique : tempo à ±1 % de 120 à 240 BPM, temps à ±40 ms, « 1 » trouvé en
10 à 20 s, forme AABA reconnue en 50 à 90 s, blues en ~40 s, y compris en arrivant en cours de
morceau.

## En lien Claude (test sans installation)

L'appli est aussi publiée en artefact privé sur claude.ai. Le cadre de la page y bloque le
micro et le partage d'écran : on teste avec **📁 Fichier** (un vrai morceau) ou **✨ Démo**.
Pour republier après une modification, publier les fichiers servis (`index.html`,
`manifest.webmanifest`, `sw.js`, `src/`, `icons/`).

## Sur l'iPhone

Le micro de Safari exige une adresse **https**. Une fois l'appli publiée (GitHub Pages,
Netlify… : c'est un site statique, rien à compiler), ouvrir l'adresse dans Safari puis
**Partager → Sur l'écran d'accueil**. L'appli se lance alors en plein écran, garde l'écran
allumé pendant l'écoute et fonctionne hors connexion.

## Limites connues

- **Testé seulement sur de la musique synthétique** : les vrais enregistrements (souffle,
  tempo qui bouge, intros, breaks, fins de morceau) restent à éprouver. Le bruit de salle
  aussi est simulé : le filtre reste à essayer dans une vraie soirée.
- Dans une salle très bruyante, le « 1 » contre le « 3 » et la forme deviennent fragiles ;
  le tempo et les temps tiennent.
- Formes reconnues : sections de 8 mesures (AABA, ABAC, 16 mesures) et blues de 12. Les
  intros, tags, chorus raccourcis ou formes irrégulières peuvent dérouter l'analyse.
- Le « 1 » contre le « 3 » et la parité des 8 restent les points les plus fragiles : d'où les
  boutons de correction.
- Le mode hors ligne (service worker) n'a pas pu être vérifié dans le navigateur de
  développement utilisé ; il est standard mais à confirmer sur l'iPhone.

## Structure du dépôt

```
index.html, manifest.webmanifest, sw.js   page, installation, hors ligne
src/analysis/   moteur d'analyse (sans DOM)
src/audio/      sources audio et processeur Web Audio
src/ui/         cadran et historique
src/demo/       orchestre synthétique (démo et tests)
tests/          tests (bun test)
tools/          serveur local, simulateur, génération des icônes
icons/          icônes de l'appli
```
