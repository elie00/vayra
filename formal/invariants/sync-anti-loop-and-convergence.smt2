; Invariant: INV-14 — VEYA anti-loop suppression & drift convergence after seek/pause
; Source: src/lib/together/sync/anti-loop.ts:12-22 (shouldForward)
;         src/lib/together/sync/reconcile.ts:19-45 (shouldApply, extrapolateTarget, driftAction)
;         src/views/player/hooks/use-veya-sync.ts:148-205
; Expected: unsat (PROVED)

(set-logic ALL)

(declare-const nowMs Real)
(declare-const suppressUntil Real)
(declare-const applyingRemote Bool)
(declare-const incomingRev Int)
(declare-const appliedRev Int)
(declare-const localPos Real)
(declare-const target Real)
(declare-const buffering Bool)

(define-const SOFT Real 0.75)
(define-const HARD Real 2.0)

; anti-loop.ts:12-22
(define-fun should-forward ((originRemote Bool)) Bool
  (and (not originRemote)
       (not applyingRemote)
       (>= nowMs suppressUntil)))

; reconcile.ts:19-21
(define-fun should-apply () Bool
  (> incomingRev appliedRev))

; reconcile.ts:34-45
(define-fun abs-real ((x Real)) Real (ite (>= x 0.0) x (- x)))
(define-const drift Real (abs-real (- localPos target)))

; Action codes: 0=suspend, 1=none, 2=soft, 3=hard
(define-const actionCode Int
  (ite buffering 0
    (ite (< drift SOFT) 1
      (ite (< drift HARD) 2 3))))

; Post-hard-seek position becomes target
(define-const postHardDrift Real
  (ite (= actionCode 3) (abs-real (- target target)) drift))

(define-const invariant Bool
  (and
    ; 1. Inside suppress window or remote apply, outgoing forward is always blocked
    (=> (or applyingRemote (< nowMs suppressUntil))
        (not (should-forward false)))
    ; 2. Stale/duplicate revisions are never applied
    (=> (<= incomingRev appliedRev) (not should-apply))
    ; 3. Hard seek converges drift immediately to 0 (< SOFT)
    (=> (= actionCode 3) (< postHardDrift SOFT))
    ; 4. Buffering suspends all seek/rate corrections
    (=> buffering (= actionCode 0))))

(assert (not invariant))
(check-sat)
