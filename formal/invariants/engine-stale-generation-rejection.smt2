; Invariant: INV-26 — Async generation counter rejects stale responses across loads/queries
; Source: src/lib/player/mpv.ts:131-132, 182-183, 450-452, 492-520
;         src/lib/search-context.tsx:108, 123, 145, 170
;         src-tauri/src/discord_rp.rs:109, 168-171
; Expected: unsat (PROVED)

(set-logic ALL)

(declare-const g0 Int)
(declare-const ownGen Int)
(declare-const numNewLoads Int)
(declare-const destroyed Bool)

(assert (>= g0 0))
(assert (= ownGen (+ g0 1)))
; At least one newer load/query occurred after ownGen started
(assert (>= numNewLoads 1))

(define-const currentGen Int (+ ownGen numNewLoads))

; Guard used in mpv.ts / search-context.tsx: if (destroyed || ownGen !== currentGen) return;
(define-fun stale-callback-applies () Bool
  (and (not destroyed) (= ownGen currentGen)))

(assert stale-callback-applies)
(check-sat)
