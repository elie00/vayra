; Invariant: INV-24 — Backup restore & mergeBackupSettings safety (post-fix model)
; Source: src/lib/backup-safety.ts:127-164 (sanitizeBackupEntry, mergeBackupSettings)
; Expected: unsat (FIXED — previously sat with patchKey = "__proto__" or non-object patch)

(set-logic QF_SLIA)

(declare-const patchIsPlainObject Bool)
(declare-const patchKey String)
(declare-const hasForbiddenProtoKey Bool)

(assert (= hasForbiddenProtoKey
           (or (= patchKey "__proto__")
               (= patchKey "constructor")
               (= patchKey "prototype"))))

; Post-fix mergeBackupSettings:
; - throws on !record(parsedIncoming)
; - skips UNSAFE_MERGE_KEYS (__proto__, constructor, prototype)
(define-const postFixAccepts Bool patchIsPlainObject)
(define-const postFixWritesKey Bool (and postFixAccepts (not hasForbiddenProtoKey)))

(define-const invariant Bool
  (and (=> (not patchIsPlainObject) (not postFixAccepts))
       (=> hasForbiddenProtoKey (not postFixWritesKey))))

(assert (not invariant))
(check-sat)
