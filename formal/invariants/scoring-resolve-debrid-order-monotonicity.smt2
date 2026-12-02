; Invariant: INV-07 — Debrid resolution order monotonicity (sortDebridsForStream)
; Source: src/lib/streams/resolve.ts:287-293
; Expected: unsat (PROVED)

(set-logic ALL)

(declare-const d1Cached Bool)
(declare-const d2Cached Bool)

(define-fun rank-key ((c Bool)) Int (ite c 1 0))
; sortDebridsForStream comparator: (bCached - aCached) < 0 puts a before b
(define-fun d1-before-d2 () Bool
  (< (- (rank-key d2Cached) (rank-key d1Cached)) 0))

(assert d1Cached)
(assert (not d2Cached))
(assert (not d1-before-d2))
(check-sat)
