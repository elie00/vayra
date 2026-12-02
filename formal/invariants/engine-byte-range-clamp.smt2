; Invariant: INV-27 — Torrent HTTP byte range clamping (64-bit unsigned bitvector exact)
; Source: src-tauri/src/torrent_engine/stream_route.rs:304-316 (resolve_byte_range)
; Expected: unsat (PROVED)
;
; Exact 64-bit bitvector model of resolve_byte_range(Some((s, e_opt)), len):
;   e = e_opt.map(|x| x.saturating_add(1)).unwrap_or(len)
;   if e > len || e <= s { Err(()) } else { Ok(Some((s, e))) }
; Checks: 0 <= s < e <= len, to_take = e - s >= 1 (no u64 underflow),
;         and inclusive HTTP Content-Range upper bound (e - 1) < len.

(set-logic QF_BV)

(declare-const s (_ BitVec 64))
(declare-const x (_ BitVec 64))
(declare-const hasEnd Bool)
(declare-const len (_ BitVec 64))

; saturating_add(1): if x == 0xFFFF_FFFF_FFFF_FFFF then x else x + 1
(define-const MAX_U64 (_ BitVec 64) #xffffffffffffffff)
(define-const ONE (_ BitVec 64) #x0000000000000001)
(define-const ZERO (_ BitVec 64) #x0000000000000000)

(define-const sat_x_plus_1 (_ BitVec 64)
  (ite (= x MAX_U64) MAX_U64 (bvadd x ONE)))

(define-const e (_ BitVec 64)
  (ite hasEnd sat_x_plus_1 len))

; resolve_byte_range returns Ok(Some((s, e))) iff not (e > len || e <= s)
(define-const ok Bool
  (and (bvule e len) (bvugt e s)))

(assert ok)

; Required invariants when ok:
; 1. s < len
; 2. e <= len
; 3. s <= e - 1 < len (inclusive end byte for Content-Range: bytes s-(e-1)/len)
; 4. to_take = e - s >= 1 (strictly positive, no wraparound)
(define-const e_minus_1 (_ BitVec 64) (bvsub e ONE))
(define-const to_take (_ BitVec 64) (bvsub e s))

(define-fun invariant () Bool
  (and (bvult s len)
       (bvule e len)
       (bvule s e_minus_1)
       (bvult e_minus_1 len)
       (bvuge to_take ONE)))

(assert (not invariant))
(check-sat)
