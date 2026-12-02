; Invariant: INV-08 — Cinema window and rescueCorroboratedLeaks bounds & bucketing
; Source: vayra-core/src/trust.rs:769-776 (days > -90.0 && days < 60.0)
;         src/lib/streams/pipeline.ts:48-77 (rescueCorroboratedLeaks)
; Expected: unsat (PROVED)

(set-logic ALL)

(declare-const days Real)
(declare-const reasonCode Int)
; 0 = fresh-cinema-fake*, 1 = new-release-stub*, 2 = suspicious-extension / scam / trailer
(declare-const is1080p Bool)
(declare-const is4k Bool)
(declare-const sizeBytes Real)
(declare-const clusterCount Int)
(declare-const distinctGroups Int)

(define-const GIB Real 1073741824.0)

(define-fun in-window () Bool
  (and (> days (- 90.0)) (< days 60.0)))

(define-fun min-size () Real
  (ite is4k (* 2.5 GIB) GIB))

(define-fun eligible () Bool
  (and in-window
       (or (= reasonCode 0) (= reasonCode 1))
       (or is1080p is4k)
       (>= sizeBytes min-size)))

(define-fun rescued () Bool
  (and eligible
       (or (>= clusterCount 3) (>= distinctGroups 2))))

; Quarter-GiB bucket rounding: round((size / GIB) * 4) / 4
; Model bucket center b * 0.25 GiB for integer q: |size/GIB - q/4| <= 1/8
(declare-const q Int)
(define-fun in-bucket ((sz Real) (bucketQ Int)) Bool
  (and (>= (/ sz GIB) (- (/ (to_real bucketQ) 4.0) 0.125))
       (<= (/ sz GIB) (+ (/ (to_real bucketQ) 4.0) 0.125))))

(declare-const s2 Real)
(assert (in-bucket sizeBytes q))
(assert (in-bucket s2 q))

(define-fun invariant () Bool
  (and
    ; Never rescues outside (-90, 60) days
    (=> rescued (and (> days (- 90.0)) (< days 60.0)))
    ; Never rescues non-rescuable reasons (scam, malware ext, trailer)
    (=> (= reasonCode 2) (not rescued))
    ; Never rescues 4K below 2.5 GiB or 1080p below 1 GiB
    (=> (and rescued is4k) (>= sizeBytes (* 2.5 GIB)))
    (=> (and rescued is1080p (not is4k)) (>= sizeBytes GIB))
    ; Any two streams in the same bucket differ by at most 0.25 GiB
    (<= (- sizeBytes s2) (* 0.25 GIB))))

(assert (not invariant))
(check-sat)
