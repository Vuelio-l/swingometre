# Enregistrements

Déposez ici les écoutes enregistrées par l'appli (Réglages → « Enregistrer mes écoutes »,
puis « Télécharger » à la fin de l'écoute) : un .wav, ou un .zip depuis le lien Claude, à
déposer tel quel. Elles ne sont pas versionnées : la musique reste chez vous.

```powershell
bun tools/replay.js recordings
```

rejoue chaque fichier dans le moteur et compare ce qu'il trouve à vos tapes (« C'est le 1 »,
« Début de chorus »). `bun tools/replay.js recordings --save` enregistre les résultats comme
référence (`*.expected.json`, versionnés eux non plus) ; `bun test` vérifie ensuite que
l'analyse ne recule pas sur vos enregistrements.

Pour de bons repères : tapez « C'est le 1 » de temps en temps sur le 1 du 8, et « Début de
chorus » au début d'un chorus. Un vrai fichier WAV de n'importe quelle source marche aussi
(sans tapes, on ne mesure que le tempo et la forme trouvés).
