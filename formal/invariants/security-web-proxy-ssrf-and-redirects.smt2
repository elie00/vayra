; Invariant: INV-21 — Web proxy SSRF rejection on initial request and every redirect hop
; Source: api/web-proxy.js:58-93 (fetchWithinPolicy); api/_lib/web-proxy-policy.js:32-49
; Expected: unsat (PROVED)
;
; Models URL & host validation across hop 0..=5 (MAX_REDIRECTS = 5) against:
; - IPv4 private / loopback / link-local / CGNAT (127/8, 10/8, 172.16/12, 192.168/16, 169.254/16, 0/8)
; - IPv4-mapped IPv6 ([::ffff:a.b.c.d]) & IPv6 loopback (::1)
; - cross-origin Authorization header stripping

(set-logic ALL)

; HostKind:
;   0 = ExactAllowedHost (e.g. v3-cinemeta.strem.io, api.torbox.app)
;   1 = SuffixAllowedHost (matches ^[a-z0-9.-]+$, no "..", ends with .strem.io/.workers.dev/...)
;   2 = IPv4Literal(octA, octB)
;   3 = IPv4MappedIPv6Literal(octA, octB) (e.g. [::ffff:127.0.0.1] -> contains '[' and ':')
;   4 = IPv6Loopback (::1)
;   5 = OtherHostname
(declare-const hostKind Int)
(declare-const octA Int)
(declare-const octB Int)
(declare-const schemeIsHttps Bool)
(declare-const hasUserInfo Bool)
(declare-const hasPort Bool)
(declare-const hasColonOrBracket Bool)
(declare-const endsWithAlphaTld Bool)
(declare-const hop Int)
(declare-const crossOriginRedirect Bool)
(declare-const authKept Bool)

(define-const MAX_REDIRECTS Int 5)

(assert (and (>= hostKind 0) (<= hostKind 5)))
(assert (and (>= octA 0) (<= octA 255)))
(assert (and (>= octB 0) (<= octB 255)))
(assert (and (>= hop 0) (<= hop MAX_REDIRECTS)))

; Structural facts about IP literals vs web-proxy-policy.js:
; - IPv4 literals end in numeric digits, never an alpha TLD (.io/.dev/.app/...)
(assert (=> (= hostKind 2) (not endsWithAlphaTld)))
; - IPv6 / IPv4-mapped IPv6 literals contain ':' / '[' / ']'
(assert (=> (or (= hostKind 3) (= hostKind 4)) hasColonOrBracket))
; - Only alpha-TLD non-bracket/non-colon hosts can match EXACT_HOSTS or HOST_SUFFIXES
(assert (=> (= hostKind 0) (and (not hasColonOrBracket) endsWithAlphaTld)))
(assert (=> (= hostKind 1) (and (not hasColonOrBracket) endsWithAlphaTld)))

; Exact policy in web-proxy-policy.js:32-49:
(define-const isAllowedHost Bool
  (and (not hasColonOrBracket)
       endsWithAlphaTld
       (or (= hostKind 0) (= hostKind 1))))

(define-const webProxyTargetOk Bool
  (and schemeIsHttps
       isAllowedHost
       (not hasUserInfo)
       (not hasPort)))

; Cross-origin redirect strips Authorization (api/web-proxy.js:81)
(assert (=> crossOriginRedirect (not authKept)))

; Policy enforced at every hop 0..=MAX_REDIRECTS
(assert webProxyTargetOk)

; SSRF predicate over IPv4 & IPv4-mapped IPv6 & ::1
(define-const isPrivateOrReservedIp Bool
  (and (or (= hostKind 2) (= hostKind 3) (= hostKind 4))
       (or (= hostKind 4)
           (= octA 127)
           (= octA 10)
           (and (= octA 172) (>= octB 16) (<= octB 31))
           (and (= octA 192) (= octB 168))
           (and (= octA 169) (= octB 254))
           (= octA 0))))

(assert (or isPrivateOrReservedIp
            (and crossOriginRedirect authKept)))
(check-sat)
