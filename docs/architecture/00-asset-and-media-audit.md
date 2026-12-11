# 00 — Audit des Assets & Architecture de Livraison Média

**Source auditée :** répertoire source brand (`SYC-Essentials/` + fichiers MP4 racine)  
**Outils utilisés :** `ffprobe` / `ffmpeg` (`/opt/homebrew/bin/`), `sips`, `shasum -a 256`, inspection binaire des atomes MP4 (`ftyp`/`moov`/`mdat`).

---

## 1. Inventaire Complet des Assets Existants

### 1.1 Logos (`SYC-Essentials/01 Logos/`)

Tous les PNG ont un canal alpha transparent. Les SVG sont vectoriels et exploitent la géométrie pure (sans dépendance police au runtime).

| Famille | Variantes présentes | Format SVG (poids) | Format PNG (dimensions, poids) | Usage cible |
| :--- | :--- | :--- | :--- | :--- |
| **Main Logo** (Horizontal) | `For Light Background`, `For Dark Background`, `Black`, `White` | 4 fichiers (`17 167` – `17 237` B, `viewBox 3.80 -72.10 718.38 99.76`, `1200×167`) | 4 fichiers (`2400×334 px`, `45 840` – `70 646` B) | Header desktop & mobile compact (`min-width: 120 px`) |
| **Stacked Logo** (Empilé) | `For Light Background`, `For Dark Background`, `Black`, `White` | 4 fichiers (`15 694` – `15 762` B) | 4 fichiers (`2400×1098 px`, `83 305` – `122 474` B) | Écrans étroits / documents PDF / splash (`min-width: 80 px`) |
| **Y Symbol** (Monogramme) | `For Light Background`, `For Dark Background`, `Black`, `White` | 4 fichiers (`8 667` – `8 706` B) | 4 fichiers (`1200×1496 px`, `41 268` – `57 303` B) | Avatars, badges, app icon (`min-width: 16 px`) |
| **Signature Dot** | `Terracotta`, `Light Terracotta` | 2 fichiers (`302` B, `600×600`) | 2 fichiers (`1200×1200 px`, `35 134` – `35 364` B) | Marqueur fonctionnel & ponctuation |
| **Planche récapitulative** | `Logo Overview.png` | — | `2148×840 px` (`185 563` B) | Référence visuelle interne |

### 1.2 Icônes & Manifestes (`SYC-Essentials/02 Icons/`)

| Plateforme | Fichiers audités | Spécifications exactes |
| :--- | :--- | :--- |
| **Website** | `favicon.ico` (`3 508` B), `favicon.svg` (`8 883` B), `favicon-16.png` (`16×16`, `533` B), `favicon-32.png` (`32×32`, `1 160` B), `apple-touch-icon-180.png` (`180×180`, `5 878` B), `head-snippet.html` (`225` B) | Balisage complet prêt pour Next.js Metadata API (`48x48`, `svg+xml`, `apple-touch-icon`). |
| **Web App (PWA)** | `manifest.webmanifest` (`448` B), `icon-192.png` (`192×192`, `6 315` B), `icon-512.png` (`512×512`, `19 272` B), `icon-maskable-512.png` (`512×512`, `9 184` B) | `background_color: #F3ECE1`, `theme_color: #1D3B2F`, `display: standalone`. |
| **iOS** | `AppIcon-1024.png` (`25 129` B), `AppIcon-dark-1024.png` (`25 220` B), `AppIcon-tinted-1024.png` (`22 576` B) | `1024×1024 px` (Light, Dark, Tinted iOS 18+). |
| **Android** | `ic_launcher.xml` (`335` B), `ic_launcher_background.svg` (`140` B, `#1D3B2F`), `ic_launcher_foreground.svg` (`8 708` B), `ic_launcher_monochrome.svg` (`8 669` B), `play-store-512.png` (`512×512`, `19 272` B) | Adaptive icon complet (`432×432` viewport). |
| **Social Media** | `social-avatar-1080.png` (`1080×1080`, `23 374` B), `whatsapp-profile-640.png` (`640×640`, `12 615` B) | Avatar WhatsApp Business prêt (`640×640`). |

### 1.3 Charte & Documents (`SYC-Essentials/03 Brand Guide/` + `START HERE.txt`)

| Fichier | Taille | Contenu audité |
| :--- | :--- | :--- |
| `START HERE.txt` | `1 230` B | Règles d'usage rapide, licences polices (`Figtree` & `Fraunces Italic`, SIL OFL 1.1), note légale : *"Trademark clearance is not established."* |
| `Color Palette.txt` | `1 732` B | 8 tokens HEX/RGB/CMYK + matrice de contraste WCAG 2.2 calculée. |
| `Website Colors.css` | `240` B | Variables CSS canoniques `--syc-*`. |
| `Brand Guidelines.pdf` | `1 723 104` B | 6 pages extraites (numérotées pp. 13, 14, 15, 16, 26, 27) couvrant logo responsive, couleurs/contrastes, typographie, langage du point terracotta, tests pixel (`16`–`512 px`) et zones d'exclusion. |

---

## 2. Audit Technique Détaillé des Vidéos (`ffprobe` & `ffmpeg`)

Quatre fichiers MP4 sont présents dans le dossier. L'analyse des empreintes SHA-256 et de la structure des atomes MP4 révèle que les deux fichiers à la racine sont des copies remuxées (ajout d'un atome `beam` de `24` octets et `major_brand: mp42`) des masters situés dans `SYC-Essentials/04 Videos/`.

### 2.1 Tableau Comparatif `ffprobe`

| Fichier | Taille (octets) | SHA-256 | Conteneur & Atomes | Codec & Profil | Résolution & Ratio | Durée / FPS | Bitrate vidéo / total | Audio | Nature exacte (vérifiée par extraction `ffmpeg`) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `SYC-Essentials/04 Videos/Logo Animation.mp4` | `138 996` | `...` (Lavf60.16.100) | MP4 `isom` (`ftyp` → `moov` `2 836` B → `free` → `mdat` `136 120` B) | H.264 High L4.0 (`avc1.640028`), `yuv420p`, progressive | `1080×1080` (1:1) | `6.00 s` (`180` frames @ `30 fps`) | `181.5 kbps` / `185.3 kbps` | **Aucun** (`nb_streams: 1`) | Animation de marque : wordmark `select your clinic` sur `#F3ECE1` → transition vers monogramme `Y` crème/terracotta sur fond `#1D3B2F` → retour wordmark + baseline `Choice, made clear.` |
| `selectyourclinic1.mp4` | `138 875` | `f081b118...4043ee` | MP4 `mp42` (`ftyp` → `beam` → `moov` `2 707` B → `mdat` `136 120` B) | Identique (`mdat` binaire identique) | `1080×1080` (1:1) | `6.00 s` (`30 fps`) | `181.5 kbps` / `185.2 kbps` | **Aucun** | Copie remuxée de `Logo Animation.mp4` (doublon à exclure du build). |
| `SYC-Essentials/04 Videos/Marketing Video.mp4` | `1 705 692` | `eae981b6...84cbc70` | MP4 `isom` (`ftyp` → `moov` `7 972` B → `free` → `mdat` `1 697 680` B) | H.264 High L5.0 (`avc1.640032`), `yuv420p`, progressive | `1080×1920` (9:16 portrait) | `22.00 s` (`660` frames @ `30 fps`) | `617.3 kbps` / `620.3 kbps` | **Aucun** (`nb_streams: 1`) | Démo produit mobile 9:16 : 1) Intro logo, 2) Quiz Step 1/4 (*Dental implants / Veneers / Full new smile*), 3) *Get your personal match* (Clinic Alder €5,400, Birch €4,900, Cedar €4,300 + bandeau démo fictive), 4) Comparaison côte à côte, 5) *Patient Guide* (*Elif · English · Deutsch*, appel & WhatsApp), 6) CTA *Get my free matches*. |
| `selectyourclinic2.mp4` | `1 705 571` | `a4b74942...fe4feb6` | MP4 `mp42` (`ftyp` → `beam` → `moov` `7 843` B → `mdat` `1 697 680` B) | Identique (`mdat` binaire identique) | `1080×1920` (9:16 portrait) | `22.00 s` (`30 fps`) | `617.3 kbps` / `620.2 kbps` | **Aucun** | Copie remuxée de `Marketing Video.mp4` (doublon à exclure du build). |

### 2.2 Constats Techniques Critiques & Lacunes Détectées

1. **Absence de flux audio (`nb_streams: 1`) :** Excellent point pour le web — `muted autoplay playsinline` fonctionne sans coût de bande passante audio ni blocage iOS Safari/Chrome.
2. **Placement `moov` déjà optimisé (`faststart`) :** Sur les 4 fichiers, l'atome `moov` précède `mdat`, permettant le démarrage progressif immédiat.
3. **Absence de format WebM (VP9/AV1) et de profils adaptatifs :** En production, `1080×1920` (`Marketing Video.mp4`) est surdimensionné pour un viewport mobile `375px` (`720×1280` ou `540×960` réduit le poids de ~40–55 % en VP9/AV1).
4. **Absence de vidéo desktop 16:9 :** `Marketing Video.mp4` est exclusivement `9:16` (`1080×1920`). Sur desktop (`1024px+`), elle devra être intégrée dans un cadre téléphone/carte verticale dédiée (jamais étirée en hero plein écran).
5. **Absence de fichiers de polices locaux (`.woff2`) :** `SYC-Essentials/` ne contient pas les binaires `Figtree` et `Fraunces`. Charger Google Fonts au runtime transmet l'IP des patients européens à Google (non conforme RGPD / jurisprudence Schrems II). **Action requise Phase 4 :** télécharger et auto-héberger les `.woff2` subsettés (Latin + Latin-ext pour le turc `Ş, ğ, ı` et l'allemand/français).
6. **Doublons racine :** `selectyourclinic1.mp4` et `selectyourclinic2.mp4` doivent être archivés ou ignorés par le pipeline CI/CD pour éviter toute duplication sur le CDN.

---

## 3. Architecture Recommandée de Livraison Média

La plateforme impose une **séparation stricte** entre les médias marketing publics (logos, vidéos de marque, photos vérifiées des cliniques) et les documents médicaux privés des patients (radios panoramiques, photos dentaires).

```mermaid
flowchart LR
    subgraph Sources["Sources Media (Admin / Cliniques)"]
        SRC_VID["Videos brutes MP4 / MOV"]
        SRC_IMG["Images Cliniques PNG / JPEG"]
    end

    subgraph Pipeline["Pipeline de Transcodage & Optimisation"]
        FF["Worker FFmpeg / MediaConvert"]
        SHARP["Worker Sharp / libvips (Strip EXIF)"]
    end

    subgraph Storage["Stockage Objet Public Marketing"]
        R2["Cloudflare R2 (Bucket Public Marketing)"]
    end

    subgraph Edge["Distribution Edge CDN"]
        CF["Cloudflare CDN (HTTP/3, Brotli, Range Requests)"]
        CACHE["Cache-Control: public, max-age=31536000, immutable"]
    end

    subgraph Clients["Navigateurs Mobile & Desktop"]
        MOB["Mobile 360-767px (VP9/AV1 540p + Poster WebP)"]
        DESK["Desktop 1024px+ (H.264/VP9 1080p + SVG Logos)"]
    end

    SRC_VID --> FF
    SRC_IMG --> SHARP
    FF -->|"MP4 faststart + WebM VP9/AV1 + Poster WebP + HLS >30s"| R2
    SHARP -->|"AVIF / WebP 1x-2x sans EXIF"| R2
    R2 --> CF
    CF --> CACHE
    CACHE --> MOB
    CACHE --> DESK
```

### 3.1 Stratégie de Transcodage & Formats

| Type d'asset | Cible de livraison | Paramètres techniques | Budget poids cible |
| :--- | :--- | :--- | :--- |
| **Micro-animations (`Logo Animation.mp4`, `< 10s`)** | `<video autoplay loop muted playsinline>` | Progressive MP4 H.264 Main (`avc1.4D401F`, `-movflags +faststart`, `720×720`) + **WebM VP9/AV1** en `<source>` prioritaire + image **poster WebP** (`1ère frame`) + respect strict de `prefers-reduced-motion: reduce` (affiche uniquement le poster ou SVG statique). | `< 90 KB` (WebM) / `< 140 KB` (MP4) |
| **Vidéo produit / Démo (`Marketing Video.mp4`, `22s`)** | Conteneur vertical `9:16` (`aspect-[9/16]`) | Ladder 2 rendus : `540×960` (mobile 3G/4G) + `1080×1920` (desktop/Wi-Fi), encodage **2-pass CRF** VP9 (`-crf 32 -b:v 0`) + fallback H.264 High (`-crf 23 -movflags +faststart`), `preload="metadata"`, poster WebP `< 25 KB`. | `~650 KB` (`540p` VP9) / `~1.3 MB` (`1080p`) |
| **Visites vidéo de cliniques futures (`> 30s` ou `> 5 MB`)** | Streaming adaptatif **HLS (fMP4)** | Transcodage asynchrone HLS (segments `4s` fMP4, paliers `480p` / `720p` / `1080p`) via Cloudflare Stream ou pipeline FFmpeg → R2, jamais de téléchargement progressif monolithique. | Adaptatif selon bande passante |
| **Logos & Icônes** | Inline SVG / `/public` hashés | **SVG minifiés (SVGO)** pour tous les logos vectoriels (`Main Logo`, `Stacked`, `Y Symbol`, `Signature Dot`). PNG `2400px` conservés uniquement pour export email/PDF/OG tags (`1200×630` à générer). | `< 6 KB` par SVG minifié |
| **Photos de cliniques (B2B)** | Next.js Image / Cloudflare Images | Conversion **AVIF + WebP**, responsive `srcset` (`400w`, `800w`, `1200w`), **suppression systématique des métadonnées EXIF/GPS** à l'upload, ratio fixe (`4:3` ou `16:9`) pour zéro CLS (`Cumulative Layout Shift = 0`). | `< 80 KB` par photo carte |

### 3.2 Stockage, CDN & Politique de Cache

- **Bucket Public Marketing (`Cloudflare R2` — Zéro frais d'egress) :** Contient uniquement les assets de marque et photos/vidéos publiques validées des cliniques. Clés immuables content-hashées (`/media/v1/brand/marketing-demo.<sha256>.webm`) servies via un sous-domaine dédié (`media.selectyourclinic.com`) sans cookies (`cookieless domain`).
- **Headers HTTP CDN :**
  - Assets hashés (`.webm`, `.mp4`, `.webp`, `.avif`, `.woff2`, `.svg`) : `Cache-Control: public, max-age=31536000, immutable` + `Accept-Ranges: bytes` (obligatoire pour le seeking/streaming vidéo Safari iOS).
  - Manifestes HLS (`.m3u8`) : `Cache-Control: public, max-age=60, stale-while-revalidate=300`.
- **Séparation absolue avec le coffre médical :** Aucun fichier patient (radiographie, photo intrabuccale, devis nominatif) ne transite jamais par R2 public ni par le CDN Cloudflare Cache. Ces pièces résident exclusivement dans le **Bucket Médical Privé S3 (`eu-central-1`)** détaillé dans les documents `01` et `02`.
