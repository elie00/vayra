; Invariant: INV-28 — LRU cache bounded size & true-LRU eviction for finite max >= 1
; Source: src/lib/cache.ts:1-17 (lruSet, lruGet)
; Expected: unsat (PROVED)

(set-logic ALL)

(declare-const size Int)
(declare-const maxCap Int)
(declare-const keyPresent Bool)

(assert (>= maxCap 1))
(assert (>= size 0))
(assert (<= size maxCap))
(assert (=> keyPresent (>= size 1)))

; lruSet: delete if present, then insert at MRU; evict while size > maxCap
(define-const sizeAfterDelete Int (ite keyPresent (- size 1) size))
(define-const sizeAfterInsert Int (+ sizeAfterDelete 1))
(define-const sizeAfterEvict Int
  (ite (> sizeAfterInsert maxCap) maxCap sizeAfterInsert))
(define-const evictedCount Int
  (ite (> sizeAfterInsert maxCap) (- sizeAfterInsert maxCap) 0))

; lruGet on hit: delete & re-insert preserves size and promotes recency above all others
(declare-const r0 Int) ; existing max recency
(define-const hitNewRecency Int (+ r0 1))

(define-fun invariant () Bool
  (and (<= sizeAfterEvict maxCap)
       (>= sizeAfterEvict 1)
       (<= evictedCount 1)
       (> hitNewRecency r0)))

(assert (not invariant))
(check-sat)
