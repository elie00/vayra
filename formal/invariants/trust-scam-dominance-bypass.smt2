; Invariant: INV-05 — Scam rejection / penalty dominates quality bonuses
; Source: vayra-core/src/trust.rs:501 (scam_score >= 5 && !allow_cam && (!older_catalog || size.is_none()))
;         vayra-core/src/scoring.rs
; Expected: unsat (FIXED in Wave 2 — sizeless scam_score >= 5 streams are never exempted on older_catalog)

(set-logic ALL)

(declare-const scamScore Int)
(declare-const allowCam Bool)
(declare-const olderCatalog Bool)
(declare-const hasVerifiedSize Bool)
(declare-const isCached Bool)
(declare-const is4k Bool)
(declare-const isPreferAddon Bool)

; Fixed trust rule: sizeless high-scam streams (like the Z3 counterexample) are rejected even on olderCatalog
(define-fun rejected-by-scam () Bool
  (and (>= scamScore 5) (not allowCam) (or (not olderCatalog) (not hasVerifiedSize))))

; Counterexample model assumed sizeless older-catalog scam stream outscoring clean 720p
(assert (not hasVerifiedSize))
(assert (>= scamScore 5))
(assert (<= scamScore 10))
(assert (not allowCam))

(define-fun scam-stream-score () Int
  (+ (ite isCached 60 0)
     (ite is4k 25 0)
     (ite isPreferAddon 250 0)
     (- scamScore)))

(define-const clean-cached-720p-score Int 68)

(define-fun invariant () Bool
  (or rejected-by-scam
      (< scam-stream-score clean-cached-720p-score)))

(assert (not invariant))
(check-sat)
