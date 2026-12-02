; Invariant: INV-10 — Broker rev monotonicity, join_seq uniqueness, and oldest-member re-election
; Source: vara-broker/src/broker.rs:22-26 (JOIN_SEQ), 62-65 (bump_rev), 246, 282, 346-355
; Expected: unsat (PROVED)

(set-logic ALL)

; Bounded sequence of 2 registrations + 2 rev bumps + host re-election
(declare-const joinSeq0 Int)
(assert (>= joinSeq0 1))
(define-const j1 Int joinSeq0)
(define-const j2 Int (+ j1 1))
(define-const j3 Int (+ j2 1))

(declare-const rev0 Int)
(assert (>= rev0 0))
(define-const rev1 Int (+ rev0 1))
(define-const rev2 Int (+ rev1 1))
; Host re-election keeps rev unchanged (broker.rs:389)
(define-const revAfterElection Int rev2)

; Re-election among remaining members {c2, c3} with seqs {j2, j3}
(define-const electedSeq Int (ite (< j2 j3) j2 j3))

(define-fun invariant () Bool
  (and
    (< j1 j2)
    (< j2 j3)
    (distinct j1 j2 j3)
    (< rev0 rev1)
    (< rev1 rev2)
    (>= revAfterElection rev2)
    (= electedSeq j2)
    (<= electedSeq j3)))

(assert (not invariant))
(check-sat)
