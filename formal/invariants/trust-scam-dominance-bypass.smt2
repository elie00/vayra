; Invariant: INV-05 — Scam rejection / penalty dominates quality bonuses
; Source: vayra-core/src/trust.rs:435-437 (scam_score >= 5 && !allow_cam && !older_catalog)
;         vayra-core/src/scoring.rs:1126-1133 (score -= scam_score)
;         vayra-core/src/parser.rs:1609-1646 (compute_scam_score)
; Expected: sat (COUNTEREXAMPLE FOUND — older_catalog bypasses trust rejection and
;           scoring only subtracts -scam_score, so cached+4K+prefer_addon outscores clean 720p)

(set-logic ALL)

(declare-const scamScore Int)
(declare-const allowCam Bool)
(declare-const olderCatalog Bool)
(declare-const isCached Bool)
(declare-const is4k Bool)
(declare-const isPreferAddon Bool)

; Trust rule at trust.rs:435
(define-fun rejected-by-scam () Bool
  (and (>= scamScore 5) (not allowCam) (not olderCatalog)))

; Scoring rule at scoring.rs:848, 866, 1126, 1143
(define-fun scam-stream-score () Int
  (+ (ite isCached 60 0)
     (ite is4k 25 0)
     (ite isPreferAddon 250 0)
     (- scamScore)))

; Baseline clean cached 720p stream score (60 + 8 = 68)
(define-const clean-cached-720p-score Int 68)

; Realistic scam_score emitted by compute_scam_score (max 5 in parser.rs:1609-1646)
(assert (>= scamScore 5))
(assert (<= scamScore 10))
(assert (not allowCam))

; Invariant: a high-scam stream (scam_score >= 5) must either be rejected by trust
; OR never outscore a clean cached 720p stream.
(define-fun invariant () Bool
  (or rejected-by-scam
      (< scam-stream-score clean-cached-720p-score)))

(assert (not invariant))
(check-sat)
(get-model)
