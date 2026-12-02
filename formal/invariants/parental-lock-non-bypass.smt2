; Invariant: INV-18 — Parental lock cannot be bypassed without PIN verification (post-fix model)
; Source: src/lib/parental.tsx:41-101 (locked, setTabHidden, setPin, clearPin, unlock)
; Expected: unsat (FIXED — previously sat with action 0/1/2 while locked)

(set-logic ALL)

(declare-const hasPin Bool)
(declare-const hasAnyLocked Bool)
(declare-const sessionUnlocked Bool)
(declare-const loginUnlocked Bool)

(define-fun is-locked ((pin Bool) (anyTab Bool) (sess Bool) (login Bool)) Bool
  (and pin anyTab (not sess) (not login)))

(define-const locked Bool
  (is-locked hasPin hasAnyLocked sessionUnlocked loginUnlocked))

; Start in locked state
(assert locked)

; Action without PIN verification:
; 0 = setTabHidden(tab, false)
; 1 = clearPin()
; 2 = setPin(newPin)
(declare-const action Int)
(assert (or (= action 0) (= action 1) (= action 2)))

; Post-fix transitions: all 3 guard on `if (!activeProfile || locked) return;`
(define-const nextHasPin Bool
  (ite locked hasPin (ite (= action 1) false (ite (= action 2) true hasPin))))
(define-const nextHasAnyLocked Bool
  (ite locked hasAnyLocked (ite (= action 0) false hasAnyLocked)))
(define-const nextSessionUnlocked Bool
  (ite locked sessionUnlocked (ite (or (= action 1) (= action 2)) true sessionUnlocked)))

(assert (not (is-locked nextHasPin nextHasAnyLocked nextSessionUnlocked loginUnlocked)))
(check-sat)
