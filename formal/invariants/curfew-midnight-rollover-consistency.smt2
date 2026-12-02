; Invariant: INV-17 — Curfew midnight / calendar-day rollover consistency & lock threshold
; Source: src/lib/curfew.ts:3-6, 18; src/components/curfew-guard.tsx:10-13, 29, 70-81
; Expected: unsat (PROVED)

(set-logic ALL)

(declare-const prevYear Int) (declare-const prevMonth Int) (declare-const prevDay Int)
(declare-const curYear Int)  (declare-const curMonth Int)  (declare-const curDay Int)
(declare-const prevSeconds Int)
(declare-const prevUnlocked Bool)
(declare-const limitMinutes Int)

(assert (>= prevSeconds 0))
(assert (> limitMinutes 0))

; Rollover predicate: date string "${year}-${month}-${day}" differs
(define-const rolledOver Bool
  (or (not (= prevYear curYear))
      (not (= prevMonth curMonth))
      (not (= prevDay curDay))))

; Tick update in curfew-guard.tsx:71-74
(define-const baseSeconds Int (ite rolledOver 0 prevSeconds))
(define-const baseUnlocked Bool (ite rolledOver false prevUnlocked))
(define-const nextSeconds Int (+ baseSeconds 1))

; Lock condition in curfew-guard.tsx:29
(define-const locked Bool
  (and (> limitMinutes 0)
       (not baseUnlocked)
       (>= nextSeconds (* limitMinutes 60))))

(define-fun invariant () Bool
  (and
    ; On day rollover, accumulated seconds reset to 1 (0 + 1) and unlocked resets to false
    (=> rolledOver (and (= nextSeconds 1) (not baseUnlocked)))
    ; Reaching limit*60 without parent unlock always triggers lockdown
    (=> (and (>= nextSeconds (* limitMinutes 60)) (not baseUnlocked)) locked)))

(assert (not invariant))
(check-sat)
