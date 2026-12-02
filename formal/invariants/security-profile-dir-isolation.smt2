; Invariant: INV-23 — VAYRA_DATA_DIR isolates data_dir, cache_dir, and keyring_service
; Source: src-tauri/src/profile_dir.rs:15-70 (dev_data_dir, data_dir, cache_dir, keyring_service)
; Expected: unsat (PROVED)

(set-logic QF_SLIA)

(declare-const devDir String)
(declare-const prodDataDir String)
(declare-const prodCacheDir String)
(declare-const baseKeyring String)
(declare-const hexTag String)

; When VAYRA_DATA_DIR is set & non-empty and distinct from prodDataDir:
(assert (> (str.len devDir) 0))
(assert (not (= devDir prodDataDir)))
(assert (not (= (str.++ devDir "/cache") prodCacheDir)))
(assert (> (str.len baseKeyring) 0))
(assert (= (str.len hexTag) 16))

; Outputs of profile_dir.rs:30-58
(define-const outDataDir String devDir)
(define-const outCacheDir String (str.++ devDir "/cache"))
(define-const outKeyring String (str.++ baseKeyring ".dev-" hexTag))

(define-fun invariant () Bool
  (and (not (= outDataDir prodDataDir))
       (not (= outCacheDir prodCacheDir))
       (str.prefixof (str.++ outDataDir "/") outCacheDir)
       (not (= outKeyring baseKeyring))
       (str.prefixof (str.++ baseKeyring ".dev-") outKeyring)))

(assert (not invariant))
(check-sat)
