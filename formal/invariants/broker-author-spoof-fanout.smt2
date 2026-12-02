; Invariant: INV-13 — Host command/state fan-out excludes authenticated sender (not spoofable author field)
; Source: vara-broker/src/broker.rs:245-263 (handle_cmd), 285-300 (handle_state)
; Expected: sat (COUNTEREXAMPLE FOUND — broker checks host == client_id, but excludes
;           cmd.author() / state.updated_by instead of client_id!)

(set-logic ALL)

; Two members in room: hostId = 1, guestId = 2
(define-const hostId Int 1)
(define-const guestId Int 2)
(declare-const senderClientId Int)
(declare-const payloadAuthor Int) ; cmd.corr.member or state.updated_by

; Auth check at broker.rs:241 / 278: senderClientId == hostId
(assert (= senderClientId hostId))
; Payload author can be arbitrary client id in the wire JSON
(assert (or (= payloadAuthor 1) (= payloadAuthor 2)))

; Actual fan-out condition in broker.rs:251 / 289: mid != payloadAuthor
(define-fun delivered-to ((mid Int)) Bool
  (not (= mid payloadAuthor)))

; Invariant: authenticated host must NOT receive its own echo, and guest MUST receive it.
(define-fun invariant () Bool
  (and (not (delivered-to senderClientId))
       (delivered-to guestId)))

(assert (not invariant))
(check-sat)
(get-model)
