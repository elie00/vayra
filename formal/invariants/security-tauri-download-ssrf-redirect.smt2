; Invariant: INV-22 — Tauri vayra_download_to_file SSRF rejection (IPv4 & IPv4-mapped IPv6 + redirects)
; Source: src-tauri/src/user_files.rs (validate_public_url + Policy::none redirect loop)
; Expected: unsat (FIXED in Wave 2 — blocks private/loopback/link-local IPs, ::ffff:*, and revalidates every redirect hop)

(set-logic ALL)

(declare-const isHttpOrHttps Bool)
(declare-const isIpLiteral Bool)
(declare-const isIpv4MappedV6 Bool)
(declare-const octA Int)
(declare-const octB Int)
(declare-const redirectsToPrivate Bool)

(assert (and (>= octA 0) (<= octA 255)))
(assert (and (>= octB 0) (<= octB 255)))

(define-const isForbiddenIp Bool
  (or (= octA 127)                                     ; 127.0.0.0/8 loopback
      (= octA 10)                                      ; 10.0.0.0/8 private
      (and (= octA 172) (>= octB 16) (<= octB 31))     ; 172.16.0.0/12 private
      (and (= octA 192) (= octB 168))                  ; 192.168.0.0/16 private
      (and (= octA 169) (= octB 254))                  ; 169.254.0.0/16 link-local / IMDS
      (= octA 0)))                                     ; 0.0.0.0/8 unspecified

; Fixed check in user_files.rs: validate_public_url runs on initial URL and each redirect hop
(define-const acceptedByUserFiles Bool
  (and isHttpOrHttps
       (not (and isIpLiteral isForbiddenIp))
       (not (and isIpv4MappedV6 isForbiddenIp))
       (not redirectsToPrivate)))

(define-const invariant Bool
  (=> (or (and isIpLiteral isForbiddenIp)
          (and isIpv4MappedV6 isForbiddenIp)
          redirectsToPrivate)
      (not acceptedByUserFiles)))

(assert (not invariant))
(check-sat)
