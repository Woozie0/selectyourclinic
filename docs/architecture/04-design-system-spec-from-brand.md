# 04 — Spécification du Design System (Charte Officielle)

> **Règle Phase 1 :** Ce document formalise uniquement les spécifications de design system extraites des fichiers officiels `SYC-Essentials/03 Brand Guide/` (`Brand Guidelines.pdf`, `Color Palette.txt`, `Website Colors.css`, `START HERE.txt`) et des séquences de `Marketing Video.mp4`. Aucun code CSS/HTML/composant n'est généré dans cette phase.

---

## 1. Réconciliation des Tokens de Couleur (Point de Validation)

L'audit des fichiers sources officiels (`Website Colors.css` et `Color Palette.txt`) révèle un léger écart avec les valeurs indicatives citées dans le brief initial :

| Rôle sémantique | Valeur indicative du brief | **Valeur officielle `SYC-Essentials` (Recommandée)** | Justification |
| :--- | :--- | :--- | :--- |
| **Fond principal (Ivory)** | `#F5F0E6` | **`#F3ECE1`** (`--syc-ivory`) | Aligné sur `manifest.webmanifest`, `Color Palette.txt` et les frames vidéo `selectyourclinic*.mp4`. |
| **Encre & fond sombre (Evergreen)** | `#153226` | **`#1D3B2F`** (`--syc-evergreen`) | Présent dans tous les SVG officiels, `ic_launcher_background.svg` et calculé à `10.41:1` WCAG AAA. |
| **Accent signature (Terracotta)** | `#D98555` | **`#C4693F`** (`--syc-terracotta`) | Conçu spécifiquement pour atteindre `3.29:1` sur Ivory et `3.80:1` sur Warm White (WCAG UI ≥ 3:1), là où un terracotta plus clair échoue. |

> **Décision proposée :** Adopter intégralement les **8 tokens officiels** de `Website Colors.css` et `Color Palette.txt` comme source canonique.

---

## 2. Système Chromatique & Matrice de Contraste WCAG 2.2

### 2.1 Palette Canonique

| Token CSS prévu | Nom officiel | HEX | RGB | Usage strict |
| :--- | :--- | :--- | :--- | :--- |
| `--syc-evergreen` | **Evergreen** | `#1D3B2F` | `29, 59, 47` | Texte principal, titres, logo (`select`, `clinic`), CTA primaire plein, fonds sombres |
| `--syc-ivory` | **Ivory** | `#F3ECE1` | `243, 236, 225` | Surface d'arrière-plan primaire (effet papier chaud médical rassurant) |
| `--syc-warm-white` | **Warm White** | `#FFFDF8` | `255, 253, 248` | Surface des cartes (options de quiz, cartes cliniques), champs de formulaire |
| `--syc-soft-sage` | **Soft Sage** | `#DDE6DB` | `221, 230, 219` | Surface de support discrète (encarts d'aide, badges neutres, info aftercare) |
| `--syc-terracotta` | **Terracotta** | `#C4693F` | `196, 105, 63` | Mot `your` du logo, point signature, marqueurs de sélection et indicateur *"Best fit"* |
| `--syc-terracotta-text` | **Terracotta Text** | `#A4522C` | `164, 82, 44` | Texte d'accent **< 24 px** sur fonds clairs (ex. label `Selected`, liens accent) |
| `--syc-terracotta-light` | **Terracotta Light** | `#E89A73` | `232, 154, 115` | Mot `your` et point signature exclusivement sur fond sombre **Evergreen** |
| `--syc-night` | **Night** | `#10231B` | `16, 35, 27` | Mode sombre / icône dark-mode uniquement |

### 2.2 Règles de Contraste Vérifiées (Source : `Color Palette.txt` / `Brand Guidelines.pdf` p. 14)

| Paire (Premier plan / Fond) | Ratio mesuré | Niveau WCAG 2.2 | Règle d'emploi |
| :--- | :--- | :--- | :--- |
| `Evergreen` (`#1D3B2F`) sur `Ivory` (`#F3ECE1`) | **10.41 : 1** | **AAA** | Corps de texte, titres, bordures actives, logo |
| `Ivory` (`#F3ECE1`) sur `Evergreen` (`#1D3B2F`) | **10.41 : 1** | **AAA** | Texte inversé sur CTA primaires et bandeaux sombres |
| `Evergreen` (`#1D3B2F`) sur `Soft Sage` (`#DDE6DB`) | **9.55 : 1** | **AAA** | Badges informatifs et encarts d'accompagnement |
| `Muted` (dérivé Evergreen atténué) sur `Ivory` | **5.60 : 1** | **AA** | Texte secondaire (villes, sous-titres d'options) |
| `Terracotta Light` (`#E89A73`) sur `Evergreen` (`#1D3B2F`) | **5.41 : 1** | **AA** | Accent et point signature sur fond sombre |
| `Terracotta Text` (`#A4522C`) sur `Ivory` (`#F3ECE1`) | **4.68 : 1** | **AA** | **Obligatoire** pour tout texte terracotta `< 24 px` sur fond clair |
| `Terracotta` (`#C4693F`) sur `Warm White` (`#FFFDF8`) | **3.80 : 1** | **AA Large / UI** | Point d'état sélectionné sur cartes ; interdit pour petit texte |
| `Terracotta` (`#C4693F`) sur `Ivory` (`#F3ECE1`) | **3.29 : 1** | **AA Large / UI** | Réservé au mot `your`/`you` (≥ 24 px), au point et aux marqueurs graphiques |

---

## 3. Système Typographique

La charte repose sur un duo de deux polices Open Source (**SIL OFL 1.1**) à **auto-héberger en `.woff2`** (jamais de requête runtime vers `fonts.googleapis.com` pour conformité RGPD) :

| Rôle | Police & Graisse | Taille / Interlignage / Tracking | Règles d'usage strictes (`Brand Guidelines.pdf` p. 15) |
| :--- | :--- | :--- | :--- |
| **Display Hero** | **Figtree** `600` (SemiBold) | `64 px` / `1.05` / `-0.02em` (`-2%`) sur desktop ; échelle fluide adaptée mobile (`34–44 px`) | Titres d'accroche courts, terminés par le point signature ou ponctuation claire. |
| **Heading (Section / Étape)** | **Figtree** `600` (SemiBold) | `34 px` / `1.2` | En-têtes d'étapes (*"Tell us what matters to you."*, *"Compare suitable clinics."*). |
| **Body (Interface & Mobile)** | **Figtree** `400` (Regular) | **Minimum `18 px`** / `1.5` sur téléphone | Phrases courtes, vocabulaire simple (*traitement, prix, durée, étape suivante*). |
| **Label / UI / Bouton** | **Figtree** `700` (Bold) | `18 px` · Hauteur bouton **`58 px`** minimum | Libellés de boutons pill (`rounded-full`) et titres de cartes. |
| **Prix & Métriques** | **Figtree** `800` (ExtraBold) | `font-variant-numeric: tabular-nums` | Alignement vertical parfait des tarifs indicatifs (`€5,400`, `€4,900`) lors de la comparaison. |
| **Accent Personnel** | **Fraunces** `400` **Italic** | **`1.1×`** la taille du texte environnant | **Exclusivement** pour les mots personnels (*`your`*, *`you`*, ou équivalents localisés ciblés). **Jamais** pour des phrases entières. |

---

## 4. Langage Graphique : « Le Point Signature » (*The Dot at Work*)

D'après `Brand Guidelines.pdf` (p. 16 & p. 27) et les captures de `Marketing Video.mp4`, le point Terracotta n'est **jamais purement décoratif** ; il encode 5 significations UI précises :

1. **Réponse sélectionnée :** Remplit le cercle radio d'une option choisie dans le quiz (bordure carte passant à `Evergreen` `#1D3B2F`, label `Selected` en `Terracotta Text` `#A4522C`).
2. **Recommandation *"Best fit"* :** Positionné en haut à droite de la carte recommandée (rappelant l'extrémité du `y`), associé au label *"Best fit for your answers"*.
3. **Marqueur humain :** Ancré au coin de l'avatar/photo d'un **Patient Guide** ou d'un patient réel.
4. **Ponctuation éditoriale :** Point final de certains titres majeurs (*"Take your time."*, *"Compare suitable clinics."*).
5. **Indicateur de progression :** Série de 4 points (`● ● ○ ○ Step 2 of 4`) — rempli `Evergreen` (complété), rempli `Terracotta` (étape active), contour `Evergreen` (à venir).

**Règles d'interdiction marque (p. 27) :** Zone de protection autour du logo égale à la hauteur d'x de `"select"` ; largeurs minimales : `120 px` (logo horizontal), `80 px` (empilé), `16 px` (monogramme `Y` — utiliser le `favicon` dédié de `16` à `48 px`) ; aucune ombre portée, contour, déformation ou placement sur photo chargée.

---

## 5. Architecture Responsive à Deux Layouts Natifs & Accessibilité

Le produit cible simultanément des patients sur smartphone (parcours calme, guidé) et des utilisateurs desktop (comparaison tabulaire patient + portails B2B cliniques & guides).

```mermaid
flowchart LR
    subgraph Mobile["Layout Natif Mobile (360px - 767px) : Thumb-Zone First"]
        M_HDR["Header compact 56px (Logo horizontal + Aide Patient Guide)"]
        M_PRG["Barre progression 4 points (Step X of 4)"]
        M_CNT["Zone lecture / choix (1 colonne, corps >= 18px, cartes Warm White)"]
        M_ACT["Thumb-Zone basse sticky (CTA pill 58px Evergreen + Retour discret)"]
    end

    subgraph Desktop["Layout Natif Desktop (1024px+) : Structured Workspace"]
        D_NAV["Topbar 72px (Logo + Etapes / Navigation Portail B2B)"]
        D_SPLIT["Grille 12 colonnes (max-width 1280px) : Contenu principal + Panneau resume / Guide"]
        D_COMP["Matrice comparaison cote a cote (2 a 3 cliniques, prix tabular-nums)"]
        D_B2B["Portail Clinique & Guide : Sidebar fixe + Tableaux dense RLS"]
    end
```

### 5.1 Breakpoints & Règles Ergonomiques

| Palier | Plage largeur | Architecture de layout | Règles d'interaction clés |
| :--- | :--- | :--- | :--- |
| **Mobile Natif** | `360 px – 767 px` | **Thumb-Zone First** : navigation et CTA principal ancrés dans le tiers inférieur de l'écran. | Cibles tactiles ≥ `48×48 px` (CTA principaux `58 px` de haut) ; cartes de quiz pleine largeur empilées verticalement ; comparaison clinique en carrousel/cartes empilées avec action sticky *Save / Pass / Match*. |
| **Tablette (Pont)** | `768 px – 1023 px` | Grille `8 colonnes`, marge `32 px`. | Transition progressive : 2 cartes côte à côte en comparaison ; tiroir latéral pour le Patient Guide. |
| **Desktop Natif** | `1024 px+` | **Structured Split & Matrix** : conteneur max `1280 px` (patient) / fluide `1440 px` (portails B2B). | Comparaison patient en **colonnes parallèles** (prix, durée séjour, nb visites, aftercare, *"Why it fits"*) ; sur les portails B2B Clinique et Patient Guide, densité de données accrue pour la gestion des leads et dossiers. |

### 5.2 Exigences d'Accessibilité (WCAG 2.2 AA Minimum)

- **Navigation clavier & Focus :** Anneau de focus visible haute visibilité (`outline: 2px solid #1D3B2F; outline-offset: 3px`) sur tout élément interactif ; ordre de tabulation logique sans piège clavier dans les tiroirs mobiles.
- **Sémantique ARIA :** Les 4 points de progression utilisent `role="progressbar"` (`aria-valuenow`, `aria-valuemax="4"`) ; les cartes d'options du quiz utilisent de vrais `radio` / `checkbox` natifs stylés ; le badge *"Best fit for your answers"* est annoncé par les lecteurs d'écran avant le nom de la clinique.
- **Réduction de mouvement (`prefers-reduced-motion: reduce`) :** Désactivation immédiate de la lecture automatique de `Logo Animation.mp4` (remplacée par la frame poster statique) et suppression des transitions de translation sur les cartes.
- **Lisibilité multilingue :** Le support de l'anglais, du français, de l'allemand et du turc impose l'inclusion des jeux de caractères `latin-ext` dans `Figtree` et `Fraunces` (caractères `Ş, ş, Ğ, ğ, İ, ı, ü, ö, ç`).
