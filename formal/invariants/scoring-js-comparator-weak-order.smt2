; Invariant: INV-02 — JS stream comparator strict weak ordering (scoring-rank.ts)
; Source: src/lib/streams/scoring/scoring-rank.ts:17-19 (b.score - a.score)
;         src/lib/streams/scoring/scoring-addons.ts:19 (12 - p * 4 can yield +Infinity)
; Expected: sat (COUNTEREXAMPLE FOUND — NaN / +Inf - +Inf breaks transitivity)
;
; In JS Array.prototype.sort, cmp(a, b) = b.score - a.score returns NaN when
; either operand is NaN or both are +Inf/-Inf, which JS coerces to 0 (equal).

(set-logic QF_FP)

(declare-const a Float64)
(declare-const b Float64)
(declare-const c Float64)

; JS subtraction comparator: cmp(x, y) = y - x
(define-fun js-cmp-lt ((x Float64) (y Float64)) Bool
  (fp.lt (fp.sub RNE y x) (_ +zero 11 53)))

(define-fun js-cmp-gt ((x Float64) (y Float64)) Bool
  (fp.gt (fp.sub RNE y x) (_ +zero 11 53)))

(define-fun js-cmp-eq ((x Float64) (y Float64)) Bool
  (and (not (js-cmp-lt x y)) (not (js-cmp-gt x y))))

; Strict weak ordering requires transitivity of equivalence:
; (a ~ b) and (b ~ c) => (a ~ c)
(define-fun swo-valid () Bool
  (and
    (not (js-cmp-lt a a))
    (=> (js-cmp-lt a b) (not (js-cmp-lt b a)))
    (=> (and (js-cmp-lt a b) (js-cmp-lt b c)) (js-cmp-lt a c))
    (=> (and (js-cmp-eq a b) (js-cmp-eq b c)) (js-cmp-eq a c))))

(assert (not swo-valid))
(check-sat)
(get-model)
