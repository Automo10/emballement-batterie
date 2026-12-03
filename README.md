# Emballement thermique d'une batterie Tesla — simulateur

Projet Transferts Thermiques GM4, INSA Strasbourg, 2026-2027.
Simulateur d'une cellule 2170 de Tesla Model 3/Y : essai au four, court-circuit interne et propagation dans une rangée de cellules refroidies par un ruban à glycol.

Adresse publique : **https://automo10.github.io/emballement-batterie-test/**

## Contenu

| Fichier | Rôle |
| --- | --- |
| `index.html` | page du site (structure et mise en forme) |
| `modele.js` | modèle physique : bilans d'énergie, coefficients d'échange, cinétique, Semenov |
| `app.js` | interface : entrées, résultats, graphiques, export CSV |
| `chart.umd.min.js` | bibliothèque de graphiques Chart.js 4 (licence MIT), embarquée pour fonctionner sans connexion |

Tout le calcul s'exécute dans le navigateur : aucun serveur, aucune installation. Le site fonctionne aussi hors ligne en ouvrant `index.html` directement.

## Mettre le site en ligne avec GitHub Pages

1. Connectez-vous à GitHub avec le compte **Automo10**.
2. Créez un dépôt **public** nommé exactement `emballement-batterie` (bouton *New repository*).
3. Dans le dépôt : *Add file* → *Upload files*, déposez les 4 fichiers ci-dessus (et ce `README.md`), puis *Commit changes*.
4. *Settings* → *Pages* → *Build and deployment* : *Source* = *Deploy from a branch*, *Branch* = `main`, dossier `/ (root)` → *Save*.
5. Après 1 à 2 minutes, le site est visible à l'adresse ci-dessus. C'est l'adresse codée dans le QR code du poster : ne renommez pas le dépôt.

## Vérification

Le dossier `python/` du projet contient `verification.py`, qui réimplémente le modèle avec un solveur indépendant (SciPy, LSODA) et compare ses résultats à ceux de `modele.js` (exécuté avec Node.js). Écart constaté : moins de 0,1 % sur toutes les grandeurs comparées.

## Sources principales

- H. Chen et al., *A simplified mathematical model for heating-induced thermal runaway of lithium-ion batteries*, J. Electrochem. Soc. 168 (2021) 010502.
- S. Ohneseit et al., *Thermal and mechanical safety assessment of type 21700 lithium-ion batteries with NMC, NCA and LFP cathodes*, Batteries 9 (2023) 237.
- F. P. Incropera et al., *Fundamentals of Heat and Mass Transfer* (corrélations de convection, facteurs de forme, ailettes).
