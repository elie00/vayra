; Invariant: INV-19 — Unlocking profile A never unlocks distinct profile B
; Source: src/lib/parental.tsx:45-51; src/lib/profiles.tsx:284-296
; Expected: unsat (PROVED)

(set-logic ALL)

(declare-const profileA Int)
(declare-const profileB Int)
(assert (not (= profileA profileB)))

; Profile B requires lock
(declare-const bHasPin Bool)
(declare-const bHasLockedTabs Bool)
(assert bHasPin)
(assert bHasLockedTabs)

; Profile A was unlocked via sessionUnlockedFor = profileA and sessionUnlockedIds = {profileA}
(define-const sessionUnlockedFor Int profileA)
(define-fun in-session-unlocked ((id Int)) Bool (= id profileA))

; parental.tsx:50-51 evaluated while activeProfile = profileB
(define-const bLoginUnlocked Bool (in-session-unlocked profileB))
(define-const bLocked Bool
  (and bHasPin
       bHasLockedTabs
       (not (= sessionUnlockedFor profileB))
       (not bLoginUnlocked)))

(assert (not bLocked))
(check-sat)
