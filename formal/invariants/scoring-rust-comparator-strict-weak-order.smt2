; Invariant: INV-01 — Strict weak ordering of Rust stream comparator (rank_and_pick)
; Source: vayra-core/src/scoring.rs:1259-1276 (rank_and_pick, total_cmp + priority/return_idx tuple)
; Expected: unsat (PROVED)
;
; Models IEEE-754 Float64 total_cmp (mapped injectively to an ordered total key
; over all Float64 bit-patterns: -NaN < -inf < finite < -0.0 < +0.0 < +inf < +NaN)
; lexicographically after (addon_priority: Int >= 0, addon_return_idx: Int >= 0),
; plus cached-first grouping (cached: Bool).

(set-logic ALL)

(declare-datatypes ((Stream 0))
  (((mk-stream (cached Bool) (pri Int) (ret Int) (scoreKey Int)))))

; total_cmp on IEEE-754 f64 induces a strict total order isomorphic to signed
; magnitude-ordered bit-patterns (represented here by scoreKey: Int, covering
; finite numbers, +-0, +-inf, and NaN payloads without incomparable elements).
(define-fun lt-base ((a Stream) (b Stream) (respectAddonOrder Bool)) Bool
  (if respectAddonOrder
      (or (< (pri a) (pri b))
          (and (= (pri a) (pri b))
               (or (< (ret a) (ret b))
                   (and (= (ret a) (ret b))
                        (> (scoreKey a) (scoreKey b))))))
      (> (scoreKey a) (scoreKey b))))

; Second pass in rank_and_pick: stable sort with cached = true (1) before false (0).
(define-fun lt-rank ((a Stream) (b Stream) (respectAddonOrder Bool)) Bool
  (or (and (cached a) (not (cached b)))
      (and (= (cached a) (cached b))
           (lt-base a b respectAddonOrder))))

(define-fun eq-rank ((a Stream) (b Stream) (respectAddonOrder Bool)) Bool
  (and (not (lt-rank a b respectAddonOrder))
       (not (lt-rank b a respectAddonOrder))))

(declare-const a Stream)
(declare-const b Stream)
(declare-const c Stream)
(declare-const mode Bool)

(assert (>= (pri a) 0))
(assert (>= (pri b) 0))
(assert (>= (pri c) 0))
(assert (>= (ret a) 0))
(assert (>= (ret b) 0))
(assert (>= (ret c) 0))

; Strict weak ordering axioms:
; 1. Irreflexivity: not (a < a)
; 2. Asymmetry: a < b => not (b < a)
; 3. Transitivity: a < b and b < c => a < c
; 4. Transitivity of equivalence: a ~ b and b ~ c => a ~ c
(define-fun swo-valid () Bool
  (and
    (not (lt-rank a a mode))
    (=> (lt-rank a b mode) (not (lt-rank b a mode)))
    (=> (and (lt-rank a b mode) (lt-rank b c mode)) (lt-rank a c mode))
    (=> (and (eq-rank a b mode) (eq-rank b c mode)) (eq-rank a c mode))))

(assert (not swo-valid))
(check-sat)
