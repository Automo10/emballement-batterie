# Emballement thermique d'une batterie Tesla : simulateur 3D

Projet Transferts Thermiques GM4, INSA Strasbourg, 2026-2027.
Groupe : KLEM Arnaud, DIOP Mouhamed, SATO André Mizobe. Encadrant : Hicham Chibane.

Le simulateur modélise un pack de batterie Tesla complet, cellule par cellule. Trois packs sont proposés : Model S (7 104 cellules 18650), Model 3 (4 416 cellules 2170) et Model Y (828 cellules 4680). On peut aussi choisir un pack personnalisé.

Un parcours guidé en cinq étapes conduit le visiteur :

1. choix de la batterie ;
2. lieu du court-circuit interne, à placer sur n'importe quelle cellule en cliquant dans la vue 3D ;
3. réglage du refroidissement ;
4. simulation avec animation 3D de la propagation ;
5. dimensionnement du chiller.

Un second onglet reproduit l'essai d'une cellule seule dans un four.

Adresse publique : **https://automo10.github.io/emballement-batterie/**

## Contenu

| Fichier | Rôle |
| --- | --- |
| `index.html` | page du site : structure, mise en forme, onglet « Comprendre le modèle » |
| `modele.js` | modèle d'une cellule et d'une rangée : bilans d'énergie, coefficients d'échange, cinétique, Semenov |
| `pack.js` | modèle du pack complet : géométrie des packs Tesla, conductances, moteur de calcul (Web Worker) |
| `chiller.js` | bilan d'énergie du pack en recharge rapide et sur circuit, dimensionnement du chiller |
| `vue3d.js` | vue 3D : cellules colorées par leur température, sélection du court-circuit, vue en coupe |
| `commun.js` | utilitaires d'interface (champs, graphiques, export CSV) |
| `app-parcours.js` | parcours guidé en 5 étapes |
| `app-four.js` | onglet « Cellule dans un four » |
| `chart.umd.min.js` | Chart.js 4 (licence MIT) |
| `three.min.js`, `OrbitControls.js` | Three.js r147 (licence MIT) |
| `logo_insa.png` | logo de l'INSA Strasbourg |

Tout le calcul s'exécute dans le navigateur : aucun serveur, aucune installation. Le site fonctionne aussi hors ligne en ouvrant `index.html` directement.

## Mettre le site en ligne avec GitHub Pages

1. Connectez-vous à GitHub avec le compte **Automo10**.
2. Créez un dépôt **public** nommé exactement `emballement-batterie` (bouton *New repository*).
3. Dans le dépôt, cliquez sur *Add file* → *Upload files*. Déposez les 12 fichiers ci-dessus et ce `README.md`, puis cliquez sur *Commit changes*.
4. Allez dans *Settings* → *Pages* → *Build and deployment*. Choisissez *Source* = *Deploy from a branch*, *Branch* = `main`, dossier `/ (root)`, puis *Save*.
5. Après une à deux minutes, le site est visible à l'adresse ci-dessus. Le QR code du poster pointe vers cette adresse : ne renommez pas le dépôt.

Le dépôt existe déjà avec l'ancienne version ? Supprimez `app.js` et remplacez `index.html` et `modele.js`.

## Vérification

Le dossier `python/` du projet contient trois contrôles :

- `verification.py` réimplémente le modèle de la cellule et de la rangée avec un solveur indépendant (SciPy, LSODA). Il compare ses résultats à ceux de `modele.js`, exécuté avec Node.js : écart inférieur à 0,1 %.
- Sur une rangée de 9 cellules, le moteur du pack complet retrouve le modèle de rangée à 2 % près. Le bilan d'énergie du pack se ferme à la précision de la machine.
- Le bilan global du chiller (0D) est comparé au pack complet en recharge : il est prudent de 0,1 à 1,5 K.

## Sources principales

- H. Chen et al., *A simplified mathematical model for heating-induced thermal runaway of lithium-ion batteries*, J. Electrochem. Soc. 168 (2021) 010502.
- F. P. Incropera et al., *Fundamentals of Heat and Mass Transfer* : corrélations de convection, facteurs de forme, ailettes, méthode NUT.
- Panasonic, fiche technique NCR18650B : plages de température en charge et en décharge.
- Valeo, chillers de batterie à plaques brasées (gamme de 4 à 20 kW).
