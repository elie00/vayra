; Invariant: INV-11 — Strict frame size bound before JSON parsing/allocation
; Source: vara-broker/src/server.rs:20 (MAX_LINE_BYTES = 65536), 261-268 (.take(MAX_LINE_BYTES + 1))
; Expected: unsat (PROVED)

(set-logic ALL)

(define-const MAX_LINE_BYTES Int 65536)

(declare-const incomingLen Int)
(assert (>= incomingLen 0))

; .take(MAX_LINE_BYTES + 1).read_until(b'\n', &mut raw_line)
(define-const readBytes Int
  (ite (<= incomingLen (+ MAX_LINE_BYTES 1))
       incomingLen
       (+ MAX_LINE_BYTES 1)))

; Guard at server.rs:266-267:
; Ok(0) => break; Ok(_) if raw_line.len() > MAX_LINE_BYTES => break;
(define-const reachesParser Bool
  (and (> readBytes 0)
       (<= readBytes MAX_LINE_BYTES)))

(define-fun invariant () Bool
  (and
    (<= readBytes (+ MAX_LINE_BYTES 1))
    (=> (> incomingLen MAX_LINE_BYTES) (not reachesParser))
    (=> reachesParser (<= incomingLen MAX_LINE_BYTES))))

(assert (not invariant))
(check-sat)
