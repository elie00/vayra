# Revue Design — Tiroir Cinéma & En-tête Lecteur (2026-12-03)

## 1. Périmètre couvert
- **Sélection de sources (Film / Série / Anime)** : [play-picker.tsx](../../src/views/play-picker.tsx), [App.tsx](../../src/App.tsx), [stremio-layout.tsx](../../src/views/play-picker/stremio-layout.tsx), [cinema-source-row.tsx](../../src/views/play-picker/cinema-source-row.tsx), [quick-filter-bar.tsx](../../src/views/play-picker/quick-filter-bar.tsx).
- **Mode Téléchargement & Préréglages** : [download-presets-strip.tsx](../../src/views/play-picker/download-presets-strip.tsx), [mobile/play-picker.tsx](../../src/mobile/play-picker.tsx).
- **Séparateur Audio / Sous-titres & Inspecteur `ffprobe`** : [parser-language.ts](../../src/lib/streams/parser/parser-language.ts), [probe-tracks.ts](../../src/lib/streams/probe-tracks.ts), [transcode.rs](../../src-tauri/src/transcode.rs).
- **Changement de source en cours de lecture** : [stream-switcher.tsx](../../src/components/player/stream-switcher.tsx), [player-overlay-layers.tsx](../../src/views/player/player-overlay-layers.tsx).
- **En-tête du lecteur (métadonnées épisode & suppression des badges résolution)** : [episode-display.ts](../../src/lib/player/episode-display.ts), [offline-playback.ts](../../src/lib/download/offline-playback.ts), [use-episode-navigation.ts](../../src/views/player/hooks/use-episode-navigation.ts), [control-renderer.tsx](../../src/components/player/transport/control-renderer.tsx), [control-renderer-stremio.tsx](../../src/components/player/transport/control-renderer-stremio.tsx), [transport-kids.tsx](../../src/components/player/transport-kids.tsx).

## 2. Vérification des gabarits et ergonomie
- **Desktop — Fenêtre minimale (`960×600`, `tauri.conf.json`) vs Standard (`1280×800+`)** :
  - `sm:w-[440px] lg:w-[500px] w-full max-w-[510px]` laisse ~520 px (54 %) d'aperçu flouté de la fiche ou de la vidéo en lecture à `960 px`, et ~780 px à `1280 px`.
  - L'en-tête (`header`) et le pied (`footer` avec compteur et raccourci `Esc`) restent fixes (`shrink-0`), seul le corps central défile.
  - Les fenêtres Windows/Linux sans barre système conservent un décalage `pt-12` pour éviter toute collision avec `WindowControls` (`top-3 end-3`).
- **Mobile / Android (`360dp` vs `412dp`)** :
  - `MobilePlayPicker` garde une feuille glissable (`vayra-sheet`), des cibles tactiles ≥ 44–48 px (`h-12`, `h-11`), et une ligne dédiée Audio (`Headphones`) + Sous-titres (`Captions`).
  - `DownloadPresetsStrip` bascule en défilement horizontal sous `sm:` (`min-w-[144px]`) pour éviter d'écraser 3 cartes côte à côte sur `360dp`, puis passe en `grid-cols-3` dès `sm:` (`640px+`).
- **Lecture séries / anime & téléchargements** :
  - `formatPlayerTitleInfo` affiche systématiquement `S{saison} · E{episode} · {titreEpisode}` sans jamais réafficher le titre brut de saison (`Black Clover Season 2`).
  - Les badges `1080P` / `4K` / `720P` / `SD` sont supprimés de tous les en-têtes du lecteur (standard, Stremio, enfants, hors ligne).
- **Performance & Bundle** :
  - `StreamSwitcher` est chargé paresseusement (`lazy` + `Suspense`) afin de garder le chunk `player` sous le budget strict (`94.5 KiB gzip / 135 KiB`).
  - `probeStreamTracks` ne déclenche aucun téléchargement P2P sans consentement (`p2p-unprobed` si ni lien HTTP direct ni cache débrideur).

## 3. Séparation des vérifications
### Validation des sources (statique)
- `pnpm lint` (`eslint . --max-warnings 0` + `check-silent-errors`): OK.
- `pnpm test:design`: 14/14 contrôles OK.
- `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`: OK.

### Tests automatisés & Budgets
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`: 200 passés, 0 échec, 2 ignorés (`ffmpeg_reads`, `real_swarm_download_makes_progress`).
- `pnpm test`: 274 fichiers passés, 1 550 tests passés (incluant `fr.coverage.test.ts`, `parser-language.test.ts`, `stream-presentation.test.ts`, `stremio-layout.test.tsx`, `episode-display.test.ts`, `offline-playback.test.ts`).
- `pnpm build:web` (`core:wasm:smoke`, `tsc -b`, `vite build`, `pnpm perf:budget`): OK — `initial 571.4 / 620 KiB`, `entry 377.6 / 420 KiB`, `player 94.5 / 135 KiB`.

### Application installée
- Reconstruction locale macOS (`/Applications/VAYRA.app`) et vérification `codesign` + lancement : exécutées à l'étape finale de déploiement local.
- Windows : binaire NSIS généré par le workflow CI `tauri-build.yml` après fusion sur `main`.
