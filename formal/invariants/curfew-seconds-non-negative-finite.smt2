; Invariant: INV-16 — Curfew seconds are always finite and >= 0 (post-fix model)
; Source: src/lib/curfew.ts:12-38 (sanitizeCurfewSeconds, loadCurfew, saveCurfew)
; Expected: unsat (FIXED — previously sat with storedSeconds < 0 / NaN)

(set-logic QF_FP)

; IEEE-754 Float64 parsed from localStorage JSON (or passed to saveCurfew)
(declare-const storedSeconds Float64)
(declare-const storedSameDay Bool)

; sanitizeCurfewSeconds: finite && >= 0 ? value : 0
(define-fun sanitize ((x Float64)) Float64
  (ite (and (not (fp.isNaN x))
            (not (fp.isInfinite x))
            (fp.geq x (_ +zero 11 53)))
       x
       (_ +zero 11 53)))

(define-fun loaded-seconds () Float64
  (ite storedSameDay (sanitize storedSeconds) (_ +zero 11 53)))

(define-fun invariant () Bool
  (and (not (fp.isNaN loaded-seconds))
       (not (fp.isInfinite loaded-seconds))
       (fp.geq loaded-seconds (_ +zero 11 53))))

(assert (not invariant))
(check-sat)
