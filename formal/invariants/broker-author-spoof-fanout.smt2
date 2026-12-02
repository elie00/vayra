; Invariant: INV-13 — Host command/state fan-out excludes authenticated sender (not spoofable author field)
; Source: vara-broker/src/broker.rs (handle_cmd & handle_state exclude authenticated client_id)
; Expected: unsat (FIXED in Wave 2 — initial model caught payloadAuthor spoofing)

(set-logic ALL)

; Two members in room: hostId = 1, guestId = 2
(define-const hostId Int 1)
(define-const guestId Int 2)
(declare-const senderClientId Int)
(declare-const payloadAuthor Int) ; cmd.corr.member or state.updated_by

; Auth check: senderClientId == hostId
(assert (= senderClientId hostId))
; Payload author can be arbitrary client id in the wire JSON
(assert (or (= payloadAuthor 1) (= payloadAuthor 2)))

; Fixed fan-out condition in broker.rs: mid != senderClientId
(define-fun delivered-to ((mid Int)) Bool
  (not (= mid senderClientId)))

; Invariant: authenticated host must NOT receive its own echo, and guest MUST receive it.
(define-fun invariant () Bool
  (and (not (delivered-to senderClientId))
       (delivered-to guestId)))

(assert (not invariant))
(check-sat)
