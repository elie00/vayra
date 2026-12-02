; Invariant: INV-09 — Broker host uniqueness and single-room membership
; Source: vara-broker/src/broker.rs:142-228 (handle_join), 321-408 (remove_from_room)
; Expected: unsat (PROVED)
;
; Models 3 clients {1, 2, 3} and 2 rooms {1, 2} (0 = no room) over inductive
; transitions: join(c, r) and leave(c). Proves that if the invariant holds
; before a transition, it holds after every transition:
;   - each non-empty room has a unique host who is a member of that room
;   - an empty room has host = 0 (None)
;   - each client is in at most one room (modeled directly by roomOf[c])

(set-logic ALL)

; State: for each room r in {1, 2}, host[r] in {0, 1, 2, 3} (0 = None)
; and for each client c in {1, 2, 3}, roomOf[c] in {0, 1, 2} (0 = None), seq[c] > 0 distinct.
(declare-const h1 Int)
(declare-const h2 Int)
(declare-const r1 Int)
(declare-const r2 Int)
(declare-const r3 Int)
(declare-const seq1 Int)
(declare-const seq2 Int)
(declare-const seq3 Int)

(define-fun valid-room ((r Int)) Bool (or (= r 0) (= r 1) (= r 2)))
(define-fun valid-client ((c Int)) Bool (or (= c 0) (= c 1) (= c 2) (= c 3)))

(define-fun in-room ((c Int) (rm Int) (c1r Int) (c2r Int) (c3r Int)) Bool
  (ite (= c 1) (= c1r rm)
    (ite (= c 2) (= c2r rm)
      (ite (= c 3) (= c3r rm) false))))

(define-fun room-nonempty ((rm Int) (c1r Int) (c2r Int) (c3r Int)) Bool
  (or (= c1r rm) (= c2r rm) (= c3r rm)))

(define-fun room-inv ((rm Int) (h Int) (c1r Int) (c2r Int) (c3r Int)) Bool
  (ite (room-nonempty rm c1r c2r c3r)
       (and (or (= h 1) (= h 2) (= h 3))
            (in-room h rm c1r c2r c3r))
       (= h 0)))

(define-fun state-inv ((ha Int) (hb Int) (c1r Int) (c2r Int) (c3r Int)) Bool
  (and (valid-room c1r) (valid-room c2r) (valid-room c3r)
       (valid-client ha) (valid-client hb)
       (room-inv 1 ha c1r c2r c3r)
       (room-inv 2 hb c1r c2r c3r)))

; Distinct positive join_seq
(assert (> seq1 0)) (assert (> seq2 0)) (assert (> seq3 0))
(assert (distinct seq1 seq2 seq3))

; Inductive hypothesis: pre-state satisfies state-inv
(assert (state-inv h1 h2 r1 r2 r3))

; Helper: min-seq member remaining in room rm
(define-fun elect-oldest ((rm Int) (c1r Int) (c2r Int) (c3r Int)) Int
  (ite (not (room-nonempty rm c1r c2r c3r)) 0
    (ite (and (= c1r rm)
              (or (not (= c2r rm)) (< seq1 seq2))
              (or (not (= c3r rm)) (< seq1 seq3))) 1
      (ite (and (= c2r rm)
                (or (not (= c3r rm)) (< seq2 seq3))) 2
        3))))

; Action: op = 0 -> join(actor, targetRoom in {1,2}); op = 1 -> leave(actor)
(declare-const op Int)
(declare-const actor Int)
(declare-const targetRoom Int)
(assert (or (= op 0) (= op 1)))
(assert (or (= actor 1) (= actor 2) (= actor 3)))
(assert (or (= targetRoom 1) (= targetRoom 2)))

; Step 1: remove actor from previous room if leaving or changing room
(define-const oldRoom Int
  (ite (= actor 1) r1 (ite (= actor 2) r2 r3)))
(define-const removing Bool
  (and (not (= oldRoom 0))
       (or (= op 1) (not (= oldRoom targetRoom)))))

(define-const mid_r1 Int (ite (and removing (= actor 1)) 0 r1))
(define-const mid_r2 Int (ite (and removing (= actor 2)) 0 r2))
(define-const mid_r3 Int (ite (and removing (= actor 3)) 0 r3))

(define-const mid_h1 Int
  (ite (and removing (= oldRoom 1) (= h1 actor))
       (elect-oldest 1 mid_r1 mid_r2 mid_r3)
       h1))
(define-const mid_h2 Int
  (ite (and removing (= oldRoom 2) (= h2 actor))
       (elect-oldest 2 mid_r1 mid_r2 mid_r3)
       h2))

; Step 2: if op == 0 (join), place actor in targetRoom and elect if host == 0
(define-const next_r1 Int (ite (and (= op 0) (= actor 1)) targetRoom mid_r1))
(define-const next_r2 Int (ite (and (= op 0) (= actor 2)) targetRoom mid_r2))
(define-const next_r3 Int (ite (and (= op 0) (= actor 3)) targetRoom mid_r3))

(define-const next_h1 Int
  (ite (and (= op 0) (= targetRoom 1) (= mid_h1 0)) actor mid_h1))
(define-const next_h2 Int
  (ite (and (= op 0) (= targetRoom 2) (= mid_h2 0)) actor mid_h2))

; Negation of post-state invariant
(assert (not (state-inv next_h1 next_h2 next_r1 next_r2 next_r3)))
(check-sat)
