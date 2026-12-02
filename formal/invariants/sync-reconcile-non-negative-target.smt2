; Invariant: INV-15 — Extrapolated target position is non-negative under clock skew
; Source: src/lib/together/sync/reconcile.ts:25-32 (extrapolateTarget)
; Expected: unsat (FIXED in Wave 2 — clamps elapsedSec >= 0 and output >= 0)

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

(define-fun max0 ((x Real)) Real (ite (< x 0.0) 0.0 x))

; Fixed formula at reconcile.ts
(define-fun extrapolate-target () Real
  (ite (and playing (not buffering))
       (max0 (+ positionSec (* (max0 (/ (- nowMs anchorAtMs) 1000.0)) rate)))
       (max0 positionSec)))

(assert (not (>= extrapolate-target 0.0)))
(check-sat)
