; Invariant: INV-25 — LAN stream_route auth blocks mutating routes on loopback without token (anti-DNS-rebinding)
; Source: src-tauri/src/torrent_engine/stream_route.rs:66-85 (is_lan_request_authorized)
; Expected: unsat (PROVED)

(set-logic QF_SLIA)

(declare-const isLoopback Bool)
(declare-const path String)
(declare-const expectedToken String)
(declare-const providedToken String)
(declare-const hasToken Bool)

(define-const hasValidToken Bool
  (and (> (str.len expectedToken) 0)
       hasToken
       (= providedToken expectedToken)))

; Exact logic of is_lan_request_authorized (stream_route.rs:73-84)
(define-fun authorized () Bool
  (ite (or (= path "/health") (= path "/settings"))
       true
       (ite (str.prefixof "/stream/" path)
            (or isLoopback hasValidToken)
            hasValidToken)))

; Test security invariants:
; 1. Non-health/settings/stream mutating routes (e.g., /{hash}/create, /{hash}/{id})
;    NEVER authorize without a valid non-empty token, even if isLoopback is true.
; 2. Non-loopback /stream/* NEVER authorizes without a valid token.
(define-fun is-mutating-route () Bool
  (and (not (= path "/health"))
       (not (= path "/settings"))
       (not (str.prefixof "/stream/" path))))

(define-fun invariant () Bool
  (and
    (=> (and is-mutating-route (not hasValidToken)) (not authorized))
    (=> (and (str.prefixof "/stream/" path) (not isLoopback) (not hasValidToken)) (not authorized))))

(assert (not invariant))
(check-sat)
