; Invariant: INV-29 — LRU cache bounds size even on non-finite / NaN max parameter
; Source: src/lib/cache.ts:1-14 (cap = Number.isFinite(max) ? Math.max(0, Math.floor(max)) : 0)
; Expected: unsat (FIXED in Wave 2 — non-finite or <= 0 max clamps cap to 0 and clears map)

(set-logic QF_FP)

(declare-const mapSize Float64)
(declare-const maxParam Float64)

(assert (fp.eq mapSize ((_ to_fp 11 53) RNE 1000.0)))

(define-fun effective-cap () Float64
  (ite (or (fp.isNaN maxParam) (fp.isInfinite maxParam) (fp.leq maxParam (_ +zero 11 53)))
       (_ +zero 11 53)
       maxParam))

(define-const evictsOrClears Bool (fp.gt mapSize effective-cap))

(define-fun invariant () Bool
  (=> (or (fp.isNaN maxParam) (fp.leq maxParam (_ +zero 11 53)))
      evictsOrClears))

(assert (not invariant))
(check-sat)
