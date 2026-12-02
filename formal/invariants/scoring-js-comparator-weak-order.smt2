; Invariant: INV-02 — JS stream comparator strict weak ordering (scoring-rank.ts)
; Source: src/lib/streams/scoring/scoring-rank.ts (cmpAsc / cmpScoreDesc)
;         src/lib/streams/scoring/scoring-addons.ts (Number.isFinite guard)
; Expected: unsat (FIXED in Wave 2 — initial model found NaN/+Inf-Inf counterexample;
;           now non-finite scores map to -Inf and cmpScoreDesc uses total branch comparison)

(set-logic QF_FP)

(declare-const a Float64)
(declare-const b Float64)
(declare-const c Float64)

; Post-fix sanitization: non-finite values map to a canonical finite floor before ordering
; (in JS: Number.isFinite(x) ? x : -Infinity, compared with < / > without subtraction)
(define-fun sanitize ((x Float64)) Float64
  (ite (or (fp.isNaN x) (fp.isInfinite x)) (_ -oo 11 53) x))

(define-fun js-cmp-lt ((x Float64) (y Float64)) Bool
  (fp.gt (sanitize x) (sanitize y)))

(define-fun js-cmp-gt ((x Float64) (y Float64)) Bool
  (fp.lt (sanitize x) (sanitize y)))

(define-fun js-cmp-eq ((x Float64) (y Float64)) Bool
  (and (not (js-cmp-lt x y)) (not (js-cmp-gt x y))))

(define-fun swo-valid () Bool
  (and
    (not (js-cmp-lt a a))
    (=> (js-cmp-lt a b) (not (js-cmp-lt b a)))
    (=> (and (js-cmp-lt a b) (js-cmp-lt b c)) (js-cmp-lt a c))
    (=> (and (js-cmp-eq a b) (js-cmp-eq b c)) (js-cmp-eq a c))))

(assert (not swo-valid))
(check-sat)
