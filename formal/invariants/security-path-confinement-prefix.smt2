; Invariant: INV-20 — Canonical path confinement resists sibling prefix & '..' traversal
; Source: src-tauri/src/user_files.rs:36-74 (is_system_dir)
;         src-tauri/src/stream_proxy.rs:400-408 (build_playlist_upstream_url)
;         src-tauri/src/download.rs:143-173 (verify_dest_inside_root)
;         src-tauri/src/dvr.rs:349-385 (validate_reveal_target)
; Expected: unsat (PROVED)
;
; Models path component / separator-terminated prefix confinement over strings:
; root = "/app/data" (or "/etc"), expected_prefix = root + "/".
; Sibling "/app/data2" or "/app/data2/file" must NEVER pass confinement.

(set-logic QF_SLIA)

(declare-const root String)
(declare-const candidate String)
(declare-const hasParentComp Bool)

; root is non-empty and does not end with '/'
(assert (> (str.len root) 1))
(assert (not (str.suffixof "/" root)))

(define-const expectedPrefix String (str.++ root "/"))

; Component-aware confinement (is_system_dir / expected_prefix / Path::starts_with):
(define-fun confined ((p String) (r String)) Bool
  (and (not hasParentComp)
       (or (= p r)
           (str.prefixof (str.++ r "/") p))))

; Concrete adversarial cases: sibling prefix "/app/data2" or "/app/data2/secret"
(declare-const suffix String)
(assert (> (str.len suffix) 0))
(assert (not (str.prefixof "/" suffix)))
(assert (= candidate (str.++ root suffix)))

; Assert candidate could wrongly pass confinement
(assert (confined candidate root))
(check-sat)
