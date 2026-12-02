; Invariant: INV-03 — Subsync silence interval partial_cmp strict weak ordering
; Source: src-tauri/src/subsync/extract.rs:31
;         silences.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(Ordering::Equal));
; Expected: sat (COUNTEREXAMPLE FOUND — NaN causes non-transitive Equal)

(set-logic QF_FP)

(declare-const a Float32)
(declare-const b Float32)
(declare-const c Float32)

; Ordering codes: -1 = Less, 0 = Equal, 1 = Greater
(define-fun rust-partial-cmp ((x Float32) (y Float32)) Int
  (ite (fp.lt x y) -1
    (ite (fp.gt x y) 1 0)))

(define-fun swo-valid () Bool
  (and
    (= (rust-partial-cmp a a) 0)
    (=> (= (rust-partial-cmp a b) -1) (= (rust-partial-cmp b a) 1))
    (=> (and (= (rust-partial-cmp a b) -1) (= (rust-partial-cmp b c) -1))
        (= (rust-partial-cmp a c) -1))
    (=> (and (= (rust-partial-cmp a b) 0) (= (rust-partial-cmp b c) 0))
        (= (rust-partial-cmp a c) 0))))

(assert (not swo-valid))
(check-sat)
(get-model)
