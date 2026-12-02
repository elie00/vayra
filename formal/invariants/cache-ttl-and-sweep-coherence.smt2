; Invariant: INV-30 — Cache TTL expiration & torrent cache_sweep retention/size-cap coherence
; Source: src/lib/stremboxd/cache.ts:17-29 (read, write)
;         src-tauri/src/torrent_engine/cache_sweep.rs:11-17, 64-71, 80-97
; Expected: unsat (PROVED)

(set-logic ALL)

; Part A: stremboxd/cache.ts TTL
(declare-const writeAt Int)
(declare-const ttl Int)
(declare-const now Int)
(assert (> ttl 0))
(define-const expiresAt Int (+ writeAt ttl))
(define-const cacheExpired Bool (> now expiresAt))
(define-const cacheReturnsHit Bool (not cacheExpired))

; Part B: cache_sweep.rs max_age and negative-age (future mtime) handling
(declare-const retentionHours Int)
(declare-const modified Int)
(assert (>= retentionHours 0))
(define-const IN_USE_GRACE Int 600)
(define-const maxAge Int
  (ite (= retentionHours 0) IN_USE_GRACE (* retentionHours 3600)))

; cache_sweep.rs:65: now.duration_since(m).map(|age| age >= max_age).unwrap_or(false)
; duration_since(m) is Err when m > now (unwrap_or(false))
(define-const sweepExpired Bool
  (and (>= now modified) (>= (- now modified) maxAge)))

; Part C: enforce_size_cap loop step
(declare-const totalBefore Int)
(declare-const cap Int)
(declare-const itemSize Int)
(assert (>= cap 0))
(assert (>= itemSize 0))
(assert (> totalBefore cap))
(define-const totalAfter Int
  (ite (>= totalBefore itemSize) (- totalBefore itemSize) 0))

(define-fun invariant () Bool
  (and
    ; Expired TTL entry is never returned
    (=> (> now (+ writeAt ttl)) (not cacheReturnsHit))
    ; retentionHours == 0 still protects active files < 600s old
    (=> (and (= retentionHours 0) (< (- now modified) 600)) (not sweepExpired))
    ; Future mtime (modified > now) never expires
    (=> (> modified now) (not sweepExpired))
    ; enforce_size_cap strictly decreases total when itemSize > 0
    (=> (> itemSize 0) (< totalAfter totalBefore))))

(assert (not invariant))
(check-sat)
