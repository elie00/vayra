; Invariant: INV-12 — Strict cross-room fan-out isolation
; Source: vara-broker/src/broker.rs:231-301, 374-402
; Expected: unsat (PROVED)
;
; Models fan-out over room.members: a client in room R2 != R1 can never be in
; room R1.members because handle_join removes from prev_room first (lines 148-152).

(set-logic ALL)

(declare-const clientRoom Int)
(declare-const targetRoom Int)
(declare-const inTargetMembers Bool)

; Precondition: single-room membership invariant holds:
; inTargetMembers <=> (clientRoom == targetRoom)
(assert (= inTargetMembers (= clientRoom targetRoom)))
(assert (not (= clientRoom targetRoom)))

; Fan-out iterates targetRoom.members
(define-const delivered Bool inTargetMembers)

(assert delivered)
(check-sat)
