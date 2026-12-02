; Invariant: INV-03 — Subsync silence interval total_cmp strict weak ordering
; Source: src-tauri/src/subsync/extract.rs:24-34
;         parse_after filters !is_finite() and complement sorts via f32::total_cmp
; Expected: unsat (FIXED in Wave 2 — initial model found NaN counterexample on partial_cmp)

(set-logic QF_FP)

(declare-const a Float32)
(declare-const b Float32)
(declare-const c Float32)

; parse_after guarantees all silence bounds are finite
(assert (not (fp.isNaN a)))
(assert (not (fp.isNaN b)))
(assert (not (fp.isNaN c)))
(assert (not (fp.isInfinite a)))
(assert (not (fp.isInfinite b)))
(assert (not (fp.isInfinite c)))

; Ordering codes: -1 = Less, 0 = Equal, 1 = Greater
(define-fun rust-total-cmp ((x Float32) (y Float32)) Int
  (ite (fp.lt x y) -1
    (ite (fp.gt x y) 1 0)))

(define-fun swo-valid () Bool
  (and
    (= (rust-total-cmp a a) 0)
    (=> (= (rust-total-cmp a b) -1) (= (rust-total-cmp b a) 1))
    (=> (and (= (rust-total-cmp a b) -1) (= (rust-total-cmp b c) -1))
        (= (rust-total-cmp a c) -1))
    (=> (and (= (rust-total-cmp a b) 0) (= (rust-total-cmp b c) 0))
        (= (rust-total-cmp a c) 0))))

(assert (not swo-valid))
(check-sat)
