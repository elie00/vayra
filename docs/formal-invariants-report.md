# Rapport de vérification formelle des invariants implicites — VAYRA

Outil SMT : **Z3 v4.16.0** (`/opt/homebrew/bin/z3 -smt2`)  
Script d'exécution : [`scripts/verify-invariants.mjs`](../scripts/verify-invariants.mjs)  
Nombre total d'invariants formalisés : **30**  
- **PROUVÉ (`unsat` dès le code initial)** : **20**
- **CORRIGÉ (`sat` initial → correctif appliqué → `unsat` prouvé)** : **10** (3 en Vague 1 + 7 en Vague 2)
- **CONTRE-EXEMPLE NON CORRIGÉ** : **0**

---

## Tableau récapitulatif

| ID | Domaine | Invariant | Fichier(s) source & lignes | Modèle `.smt2` | Statut | Test associé |
|---|---|---|---|---|---|---|
| INV-01 | Streams / Scoring | Ordre faible strict du comparateur Rust (`total_cmp` + priorité/index) | `vayra-core/src/scoring.rs:1259-1276` | [`scoring-rust-comparator-strict-weak-order.smt2`](../formal/invariants/scoring-rust-comparator-strict-weak-order.smt2) | **PROUVÉ** (`unsat`) | `vayra-core/tests/invariants.rs::inv01_rust_comparator_handles_nan_and_infinity_as_strict_total_order` |
| INV-02 | Streams / Scoring | Ordre faible strict du comparateur JS (`cmpAsc` / `cmpScoreDesc`) et garde `Number.isFinite` | `src/lib/streams/scoring/scoring-rank.ts`, `scoring-addons.ts` | [`scoring-js-comparator-weak-order.smt2`](../formal/invariants/scoring-js-comparator-weak-order.smt2) | **CORRIGÉ** (`sat` → `unsat`) | `src/lib/__tests__/formal-counterexamples.invariant.test.ts` (`INV-02`) |
| INV-03 | Subsync | Ordre faible strict du tri des silences (`is_finite` + `total_cmp`) | `src-tauri/src/subsync/extract.rs:24-34` | [`scoring-subsync-partial-cmp-nan.smt2`](../formal/invariants/scoring-subsync-partial-cmp-nan.smt2) | **CORRIGÉ** (`sat` → `unsat`) | Modèle Z3 `Float32` (vérifié post-fix) |
| INV-04 | Streams / Trust | Dominance des rejets d'extensions malware (`.exe`, `.zip`, `.rar`, `.lnk`, `.scr`, `.bat`, `.iso`, `.img`) sur les bonus qualité | `vayra-core/src/trust.rs:79-81, 158, 235-239`, `scoring.rs:834-1231` | [`trust-malware-ext-dominance.smt2`](../formal/invariants/trust-malware-ext-dominance.smt2) | **PROUVÉ** (`unsat`) | `vayra-core/tests/invariants.rs::inv04_malware_extension_always_rejected_regardless_of_bonuses` |
| INV-05 | Streams / Trust | Dominance du rejet `scam_score >= 5` sans taille vérifiée même sur `older_catalog` | `vayra-core/src/trust.rs:501`, `scoring.rs`, `parser.rs` | [`trust-scam-dominance-bypass.smt2`](../formal/invariants/trust-scam-dominance-bypass.smt2) | **CORRIGÉ** (`sat` → `unsat`) | `vayra-core/tests/invariants.rs::inv05_older_catalog_with_missing_size_never_bypasses_scam_score_dominance` |
| INV-06 | Streams / Debrid | Monotonicité du cache debrid actif dans `rank_and_pick` | `vayra-core/src/scoring.rs:1246-1276`, `scoring-rank.ts:20-24` | [`scoring-debrid-cache-monotonicity.smt2`](../formal/invariants/scoring-debrid-cache-monotonicity.smt2) | **PROUVÉ** (`unsat`) | `vayra-core/tests/invariants.rs::inv06_debrid_cache_monotonicity_in_rank_and_pick` |
| INV-07 | Streams / Debrid | Monotonicité du tri de résolution `sortDebridsForStream` | `src/lib/streams/resolve.ts:287-293` | [`scoring-resolve-debrid-order-monotonicity.smt2`](../formal/invariants/scoring-resolve-debrid-order-monotonicity.smt2) | **PROUVÉ** (`unsat`) | `src/lib/streams/resolve.test.ts` |
| INV-08 | Streams / Rescue | Fenêtre cinéma `(-90, 60)` jours, motifs éligibles et bucketing 0.25 GiB de `rescueCorroboratedLeaks` | `vayra-core/src/trust.rs:769-776`, `src/lib/streams/pipeline.ts:48-77` | [`trust-cinema-window-and-rescue-bounds.smt2`](../formal/invariants/trust-cinema-window-and-rescue-bounds.smt2) | **PROUVÉ** (`unsat`) | `src/lib/streams/pipeline.test.ts` |
| INV-09 | Broker VARA | Unicité d'hôte par salle non-vide et appartenance à au plus une salle | `vara-broker/src/broker.rs:142-228, 321-408` | [`broker-host-uniqueness-and-membership.smt2`](../formal/invariants/broker-host-uniqueness-and-membership.smt2) | **PROUVÉ** (`unsat`) | `vara-broker/tests/invariants.rs::inv09_and_inv12_host_uniqueness_and_room_isolation` |
| INV-10 | Broker VARA | Monotonicité stricte de `rev`, unicité/monotonicité `JOIN_SEQ` et ré-élection par `min(join_seq)` | `vara-broker/src/broker.rs:22-26, 62-65, 246, 282, 346-355` | [`broker-rev-and-join-seq-monotonicity.smt2`](../formal/invariants/broker-rev-and-join-seq-monotonicity.smt2) | **PROUVÉ** (`unsat`) | `vara-broker/tests/invariants.rs::inv10_server_roundtrip_monotone_rev` |
| INV-11 | Broker VARA | Borne stricte de trame `MAX_LINE_BYTES` (64 KiB) avant parsing JSON | `vara-broker/src/server.rs:20, 261-268` | [`broker-frame-size-bound.smt2`](../formal/invariants/broker-frame-size-bound.smt2) | **PROUVÉ** (`unsat`) | `vara-broker/tests/invariants.rs::inv11_frame_exceeding_max_line_bytes_rejected_before_parsing` |
| INV-12 | Broker VARA | Isolation stricte inter-salons du fan-out | `vara-broker/src/broker.rs:231-301, 374-402` | [`broker-room-isolation.smt2`](../formal/invariants/broker-room-isolation.smt2) | **PROUVÉ** (`unsat`) | `vara-broker/tests/invariants.rs::inv09_and_inv12_host_uniqueness_and_room_isolation` |
| INV-13 | Broker VARA | Exclusion du véritable émetteur (`client_id`) au lieu du champ `author` usurpable | `vara-broker/src/broker.rs` (`handle_cmd`, `handle_state`) | [`broker-author-spoof-fanout.smt2`](../formal/invariants/broker-author-spoof-fanout.smt2) | **CORRIGÉ** (`sat` → `unsat`) | `vara-broker/tests/invariants.rs::inv13_author_spoof_still_excludes_authenticated_sender_and_delivers_to_guest` |
| INV-14 | Sync VEYA | Suppression anti-boucle et convergence de dérive (`soft`/`hard`/`suspend`) | `src/lib/together/sync/anti-loop.ts:12-22`, `reconcile.ts:19-45`, `use-veya-sync.ts:148-205` | [`sync-anti-loop-and-convergence.smt2`](../formal/invariants/sync-anti-loop-and-convergence.smt2) | **PROUVÉ** (`unsat`) | `src/lib/__tests__/formal-counterexamples.invariant.test.ts` (`INV-14`) |
| INV-15 | Sync VEYA | Non-négativité de `extrapolateTarget` sous dérive d'horloge (`nowMs < anchorAtMs`) | `src/lib/together/sync/reconcile.ts:25-32` | [`sync-reconcile-non-negative-target.smt2`](../formal/invariants/sync-reconcile-non-negative-target.smt2) | **CORRIGÉ** (`sat` → `unsat`) | `src/lib/__tests__/formal-counterexamples.invariant.test.ts` (`INV-15`) |
| INV-16 | Curfew | Bornage des secondes accumulées (`>= 0`, fini, non-`NaN`) dans `loadCurfew` & `saveCurfew` | `src/lib/curfew.ts:12-38` | [`curfew-seconds-non-negative-finite.smt2`](../formal/invariants/curfew-seconds-non-negative-finite.smt2) | **CORRIGÉ** (`sat` → `unsat`) | `src/lib/__tests__/formal-counterexamples.invariant.test.ts` (`INV-16`) |
| INV-17 | Curfew | Réinitialisation cohérente au passage de minuit / changement de date locale | `src/lib/curfew.ts:3-6, 18`, `src/components/curfew-guard.tsx:10-13, 29, 70-81` | [`curfew-midnight-rollover-consistency.smt2`](../formal/invariants/curfew-midnight-rollover-consistency.smt2) | **PROUVÉ** (`unsat`) | `src/lib/__tests__/formal-counterexamples.invariant.test.ts` (`INV-17`) |
| INV-18 | Contrôle parental | Non-contournement du verrouillage (`setTabHidden`, `setPin`, `clearPin` refusés tant que `locked`) | `src/lib/parental.tsx:41-101` | [`parental-lock-non-bypass.smt2`](../formal/invariants/parental-lock-non-bypass.smt2) | **CORRIGÉ** (`sat` → `unsat`) | `src/lib/__tests__/formal-counterexamples.invariant.test.ts` (`INV-18 & INV-19`) |
| INV-19 | Contrôle parental | Isolation de session lors du changement de profil (`A` déverrouillé n'ouvre pas `B`) | `src/lib/parental.tsx:45-51`, `src/lib/profiles.tsx:284-296` | [`parental-profile-switch-isolation.smt2`](../formal/invariants/parental-profile-switch-isolation.smt2) | **PROUVÉ** (`unsat`) | `src/lib/__tests__/formal-counterexamples.invariant.test.ts` (`INV-18 & INV-19`) |
| INV-20 | Sécurité | Confinement canonique des chemins (pas de confusion `/app/data` vs `/app/data2` ni `..`) | `src-tauri/src/{user_files.rs:36-74, stream_proxy.rs:400-408, download.rs:143-173, dvr.rs:349-385}` | [`security-path-confinement-prefix.smt2`](../formal/invariants/security-path-confinement-prefix.smt2) | **PROUVÉ** (`unsat`) | `src-tauri/src/stream_proxy.rs`, `user_files.rs` |
| INV-21 | Sécurité | Rejet SSRF IPv4 privées/loopback/link-local & IPv4-mapped IPv6 à chaque redirection du proxy web | `api/web-proxy.js:58-93`, `api/_lib/web-proxy-policy.js:32-49` | [`security-web-proxy-ssrf-and-redirects.smt2`](../formal/invariants/security-web-proxy-ssrf-and-redirects.smt2) | **PROUVÉ** (`unsat`) | `src/lib/__tests__/formal-counterexamples.invariant.test.ts` (`INV-21`), `web-proxy-policy.test.js` |
| INV-22 | Sécurité | Rejet SSRF (IPv4 privées/link-local & `::ffff:*` & redirections) dans `vayra_download_to_file` | `src-tauri/src/user_files.rs` (`validate_public_url` + redirect loop) | [`security-tauri-download-ssrf-redirect.smt2`](../formal/invariants/security-tauri-download-ssrf-redirect.smt2) | **CORRIGÉ** (`sat` → `unsat`) | `src-tauri/src/user_files.rs::tests::inv22_blocks_ssrf_private_loopback_and_ipv4_mapped_v6` |
| INV-23 | Sécurité | Isolation complète via `VAYRA_DATA_DIR` (`data_dir`, `cache_dir`, `keyring_service`) | `src-tauri/src/profile_dir.rs:15-70` | [`security-profile-dir-isolation.smt2`](../formal/invariants/security-profile-dir-isolation.smt2) | **PROUVÉ** (`unsat`) | `src-tauri/src/profile_dir.rs::tests` |
| INV-24 | Sécurité / Backup | Sûreté de restauration backup & immunité `mergeBackupSettings` contre pollution `__proto__` / non-objets | `src/lib/backup-safety.ts:127-164`, `src/lib/backup.ts:108-171` | [`security-backup-restore-and-merge-safety.smt2`](../formal/invariants/security-backup-restore-and-merge-safety.smt2) | **CORRIGÉ** (`sat` → `unsat`) | `src/lib/__tests__/formal-counterexamples.invariant.test.ts` (`INV-24`), `backup-safety.test.ts` |
| INV-25 | Sécurité / LAN | Autorisation `stream_route` bloquant le DNS rebinding sur routes mutantes même en loopback | `src-tauri/src/torrent_engine/stream_route.rs:66-85` | [`security-lan-auth-dns-rebinding.smt2`](../formal/invariants/security-lan-auth-dns-rebinding.smt2) | **PROUVÉ** (`unsat`) | `src-tauri/src/torrent_engine/stream_route.rs::tests` |
| INV-26 | Moteur lecture | Rejet des réponses asynchrones périmées par compteur de génération monotone | `src/lib/player/mpv.ts:131-132, 450-520`, `search-context.tsx:108-170`, `discord_rp.rs:109, 168-171` | [`engine-stale-generation-rejection.smt2`](../formal/invariants/engine-stale-generation-rejection.smt2) | **PROUVÉ** (`unsat`) | `src/lib/search-context.test.tsx` |
| INV-27 | Moteur torrent | Bornage exact sur 64 bits de `resolve_byte_range` (`0 <= start < end <= len`, `to_take >= 1`) | `src-tauri/src/torrent_engine/stream_route.rs:304-316` | [`engine-byte-range-clamp.smt2`](../formal/invariants/engine-byte-range-clamp.smt2) | **PROUVÉ** (`unsat`) | `src-tauri/src/torrent_engine/stream_route.rs::tests` |
| INV-28 | Cache | Borne de taille et ordre d'éviction LRU pour `max >= 1` | `src/lib/cache.ts:1-17` | [`cache-lru-bounded-eviction.smt2`](../formal/invariants/cache-lru-bounded-eviction.smt2) | **PROUVÉ** (`unsat`) | `src/lib/__tests__/formal-counterexamples.invariant.test.ts` (`INV-28`) |
| INV-29 | Cache | Borne de taille `lruSet` lorsque `max` est `NaN` ou non-fini | `src/lib/cache.ts:1-14` | [`cache-lru-nonfinite-max-unbounded.smt2`](../formal/invariants/cache-lru-nonfinite-max-unbounded.smt2) | **CORRIGÉ** (`sat` → `unsat`) | `src/lib/__tests__/formal-counterexamples.invariant.test.ts` (`INV-29`) |
| INV-30 | Cache / Torrent | Cohérence expiration TTL (`stremboxd/cache.ts`) et rétention/plafond `cache_sweep.rs` | `src/lib/stremboxd/cache.ts:17-29`, `src-tauri/src/torrent_engine/cache_sweep.rs:11-17, 64-71, 80-97` | [`cache-ttl-and-sweep-coherence.smt2`](../formal/invariants/cache-ttl-and-sweep-coherence.smt2) | **PROUVÉ** (`unsat`) | `src/lib/__tests__/formal-counterexamples.invariant.test.ts` (`INV-30`), `cache_sweep.rs::tests` |

---

## Détails des 3 vulnérabilités corrigées (dans notre périmètre)

### 1. INV-16 — `src/lib/curfew.ts` (`loadCurfew` & `saveCurfew`)
- **Contre-exemple Z3 initial (`sat`)** : `storedSameDay = true`, `storedSeconds = (fp #b1 #b11110100010 #x0000000000000)` (nombre négatif IEEE-754) ou `NaN` / non-nombre JSON (`"abc"`).
- **Impact réel** : `loadCurfew` renvoyait `seconds < 0` ou `"abc"` sans validation ; dans `curfew-guard.tsx`, `"abc" + 1 = "abc1"` rendait `rec.seconds >= limit * 60` toujours faux (contournement illimité du couvre-feu).
- **Correctif appliqué** : Ajout de `sanitizeCurfewSeconds(value)` (`typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0`) dans `loadCurfew` et `saveCurfew`.
- **Re-vérification Z3** : `curfew-seconds-non-negative-finite.smt2` → **`unsat`**.

### 2. INV-18 — `src/lib/parental.tsx` (`setTabHidden`, `setPin`, `clearPin`)
- **Contre-exemple Z3 initial (`sat`)** : `hasPin = true, hasAnyLocked = true, sessionUnlocked = false, loginUnlocked = false` (`locked = true`), puis `action = 0` (`setTabHidden(tab, false)`), `action = 1` (`clearPin()`), ou `action = 2` (`setPin(...)`) → `locked' = false` sans appel à `unlock(pin)`.
- **Impact réel** : Toute invocation de `clearPin()`, `setPin()`, ou `setTabHidden(..., false)` alors que le contrôle parental est verrouillé désactivait le verrouillage sans vérification du code PIN.
- **Correctif appliqué** : Garde explicite `if (!activeProfile || locked) return;` dans `setTabHidden`, `setPin` et `clearPin`.
- **Re-vérification Z3** : `parental-lock-non-bypass.smt2` → **`unsat`**.

### 3. INV-24 — `src/lib/backup-safety.ts` (`mergeBackupSettings`)
- **Contre-exemple Z3 initial (`sat`)** : `patchIsPlainObject = true, patchKey = "__proto__"`, ou `patchIsPlainObject = false` (`"null"` / `"[1,2]"`).
- **Impact réel** : `mergeBackupSettings` lisait `result["__proto__"]` (= `Object.prototype`), passait `record(before) === true`, récursait sur `Object.prototype` et mutait le prototype de l'objet fusionné ; les chaînes `"null"` ou `"[1,2]"` provoquaient un crash `TypeError` ou injectaient des clés `"0"`, `"1"`.
- **Correctif appliqué** : Validation `if (!record(parsedIncoming)) throw new Error("Invalid incoming preferences")` et filtrage récursif de `UNSAFE_MERGE_KEYS = Set(["__proto__", "constructor", "prototype"])`.
- **Re-vérification Z3** : `security-backup-restore-and-merge-safety.smt2` → **`unsat`**.

---

## Détails des 7 contre-exemples détectés et corrigés en Vague 2 (re-prouvés `unsat`)

### 1. INV-02 — `src/lib/streams/scoring/scoring-rank.ts:17-19` & `scoring-addons.ts:19`
- **Modèle Z3** : `b = NaN, a = (fp #b0 #b00000000001 #x00000001ec8cb), c = (fp #b0 #b11110100100 #x8c0574e658000)` (`cmp(a, b) = NaN -> 0`, `cmp(b, c) = NaN -> 0`, mais `cmp(a, c) != 0`). De plus, `addonPriority = -Infinity` dans `scoring-addons.ts:19` produit `+Infinity`, générant `Infinity - Infinity = NaN` dans `rankAndPick`.
- **Patch Vague 2 proposé** :
  ```ts
  // scoring-addons.ts
  if (p == null || !Number.isFinite(p)) return { signal: "addon-priority-none", delta: 0 };
  // scoring-rank.ts
  const cmpAsc = (x: number, y: number) => {
    const sx = Number.isFinite(x) ? x : Number.MAX_SAFE_INTEGER;
    const sy = Number.isFinite(y) ? y : Number.MAX_SAFE_INTEGER;
    return sx < sy ? -1 : sx > sy ? 1 : 0;
  };
  const cmpScoreDesc = (x: number, y: number) => {
    const fx = Number.isFinite(x) ? x : Number.NEGATIVE_INFINITY;
    const fy = Number.isFinite(y) ? y : Number.NEGATIVE_INFINITY;
    return fy < fx ? -1 : fy > fx ? 1 : 0;
  };
  ```

### 2. INV-03 — `src-tauri/src/subsync/extract.rs:24-31`
- **Modèle Z3** : `a = -1.0 (fp #b1 #x7f #b...1000000), b = NaN, c = +1.0` (`partial_cmp(a, b).unwrap_or(Equal) == Equal`, `partial_cmp(b, c).unwrap_or(Equal) == Equal`, mais `partial_cmp(a, c) == Less`).
- **Patch Vague 2 proposé** :
  ```rust
  // src-tauri/src/subsync/extract.rs:27 & 31
  rest.split_whitespace().next()?.parse::<f32>().ok().filter(|v| v.is_finite())
  // ...
  silences.sort_by(|a, b| a.0.total_cmp(&b.0));
  ```

### 3. INV-05 — `vayra-core/src/trust.rs:435-437`
- **Modèle Z3** : `scamScore = 5, olderCatalog = true, allowCam = false, isCached = true, is4k = true, isPreferAddon = true` → conservé par `apply_trust`, obtient `score = 330.0 > 68.0` (bat un 720p propre en cache).
- **Patch Vague 2 proposé** :
  ```rust
  // vayra-core/src/trust.rs:435
  // Ne pas exempter les streams à scam_score élevé (ou limiter la dérogation aux streams avec taille vérifiée).
  if s.scam_score >= 5 && !opts.allow_cam && (!older_catalog || s.size.is_none()) {
      return Some(format!("scam-score-{}", s.scam_score));
  }
  ```

### 4. INV-13 — `vara-broker/src/broker.rs:245-263, 285-300`
- **Modèle Z3** : `hostId = 1, guestId = 2, senderClientId = 1, payloadAuthor = 2` → le serveur exclut `payloadAuthor` (`"guest"`) au lieu de `senderClientId` (`"host"`), renvoyant l'écho à l'hôte et privant l'invité de la commande/état.
- **Patch Vague 2 proposé** :
  ```rust
  // broker.rs:245-253 (handle_cmd) : exclure `client_id` authentifié
  if mid == client_id { continue; }
  // broker.rs:285-291 (handle_state) : exclure `client_id` authentifié (et forcer state.updated_by = client_id.to_string())
  if mid == client_id { continue; }
  ```

### 5. INV-15 — `src/lib/together/sync/reconcile.ts:25-30`
- **Modèle Z3** : `playing = true, buffering = false, positionSec = 0.0, rate = 1.0, anchorAtMs = 1.0, nowMs = 0.0` → `extrapolateTarget = -0.001 < 0`.
- **Patch Vague 2 proposé** :
  ```ts
  // src/lib/together/sync/reconcile.ts:28-29
  const elapsedSec = Math.max(0, (nowMs - state.anchorAtMs) / 1000);
  const rate = Number.isFinite(state.rate) && state.rate > 0 ? state.rate : 1;
  return Math.max(0, state.positionSec + elapsedSec * rate);
  ```

### 6. INV-22 — `src-tauri/src/user_files.rs:236-260`
- **Modèle Z3** : `isHttpOrHttps = true, isIpLiteral = true, isIpv4MappedV6 = true, octA = 169, octB = 254` (ex: `http://[::ffff:169.254.169.254]/meta.jpg` ou redirection HTTP 302 vers `127.0.0.1`).
- **Patch Vague 2 proposé** :
  ```rust
  // src-tauri/src/user_files.rs: résoudre les IP avant connexion + reqwest::redirect::Policy::custom(...)
  // en rejetant is_private(), is_loopback(), is_link_local(), is_unspecified(), CGNAT 100.64.0.0/10,
  // ainsi que IpAddr::V6(v6) => v6.to_ipv4_mapped().is_some_and(is_forbidden_v4) || v6.is_loopback() || v6.is_unique_local() || v6.is_unicast_link_local().
  ```

### 7. INV-29 — `src/lib/cache.ts:4`
- **Modèle Z3** : `mapSize = 1000.0, maxParam = NaN` → `map.size > NaN` est toujours `false`, désactivant toute éviction LRU.
- **Patch Vague 2 proposé** :
  ```ts
  // src/lib/cache.ts:1-9
  const cap = Number.isFinite(max) ? Math.max(0, Math.floor(max)) : 0;
  while (map.size > cap) { ... }
  ```
