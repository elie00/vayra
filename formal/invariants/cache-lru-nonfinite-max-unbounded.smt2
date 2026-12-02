; Invariant: INV-29 — LRU cache bounds size even on non-finite / NaN max parameter
; Source: src/lib/cache.ts:4 (while (map.size > max))
; Expected: sat (COUNTEREXAMPLE FOUND — max = NaN makes (map.size > max) false,
;           disabling eviction completely)

(set-logic QF_FP)

(declare-const mapSize Float64)
(declare-const maxParam Float64)

; Map size starts at 1000.0 (valid finite non-negative integer count)
(assert (fp.eq mapSize ((_ to_fp 11 53) RNE 1000.0)))

; Actual loop guard in cache.ts:4: (mapSize > maxParam)
(define-const loopCondition Bool (fp.gt mapSize maxParam))

; Invariant: if maxParam is invalid (NaN or <= 0), eviction must NOT be skipped
; when mapSize > 0 (i.e., loopCondition should hold or size should be bounded).
(define-fun invariant () Bool
  (=> (or (fp.isNaN maxParam) (fp.leq maxParam (_ +zero 11 53)))
      loopCondition))

(assert (not invariant))
(check-sat)
(get-model)
