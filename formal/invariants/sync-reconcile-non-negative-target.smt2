; Invariant: INV-15 — Extrapolated target position is non-negative under clock skew
; Source: src/lib/together/sync/reconcile.ts:25-30 (extrapolateTarget)
; Expected: sat (COUNTEREXAMPLE FOUND — nowMs < anchorAtMs produces negative positionSec)

(set-logic ALL)

(declare-const playing Bool)
(declare-const buffering Bool)
(declare-const positionSec Real)
(declare-const rate Real)
(declare-const anchorAtMs Real)
(declare-const nowMs Real)

(assert (>= positionSec 0.0))
(assert (> rate 0.0))
(assert (>= anchorAtMs 0.0))
(assert (>= nowMs 0.0))

; Exact formula at reconcile.ts:25-30
(define-fun extrapolate-target () Real
  (ite (and playing (not buffering))
       (+ positionSec (* (/ (- nowMs anchorAtMs) 1000.0) rate))
       positionSec))

(assert (not (>= extrapolate-target 0.0)))
(check-sat)
(get-model)
