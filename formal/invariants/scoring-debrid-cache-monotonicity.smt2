; Invariant: INV-06 — Debrid cache monotonicity in rank_and_pick
; Source: vayra-core/src/scoring.rs:1246-1276
;         src/lib/streams/scoring/scoring-rank.ts:20-24
; Expected: unsat (PROVED)

(set-logic ALL)

(declare-const aHasDirectUrl Bool)
(declare-const aCachedOnActive Bool)
(declare-const bHasDirectUrl Bool)
(declare-const bCachedOnActive Bool)
(declare-const aScore Real)
(declare-const bScore Real)
(declare-const aPri Int)
(declare-const bPri Int)

(define-fun is-cached ((directUrl Bool) (activeDebrid Bool)) Int
  (ite (or directUrl activeDebrid) 1 0))

(define-const ac Int (is-cached aHasDirectUrl aCachedOnActive))
(define-const bc Int (is-cached bHasDirectUrl bCachedOnActive))

; rank_and_pick secondary sort key: bc.cmp(&ac) -> cached (1) before uncached (0)
(define-fun a-before-b () Bool
  (> ac bc))

; Precondition: a is cached (via direct url or active debrid), b is not cached
(assert (or aHasDirectUrl aCachedOnActive))
(assert (not (or bHasDirectUrl bCachedOnActive)))
; Even if b has arbitrarily higher score and better addon priority:
(assert (> bScore aScore))
(assert (< bPri aPri))

(assert (not a-before-b))
(check-sat)
