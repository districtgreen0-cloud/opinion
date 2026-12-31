import OpinionVerify.ZkChat.Keys
/-!
# ZK Chat · replaying signed requests

`checkSig` in `worker/src/zk.ts` accepts an ECDSA-signed request if the signature is valid and its timestamp
is within 5 minutes (`SIG_WINDOW_MS`). Nothing remembers which requests were already used, so a captured
request can be sent again inside the window. Signatures are assumed unforgeable: only the genuine owner
produces new requests, the attacker can only resend them.
-/
namespace ZkChat

structure Req where
  fp    : Fp
  ts    : Nat
  nonce : Nat
  body  : Nat
deriving DecidableEq, Repr

def fresh (now window : Nat) (q : Req) : Bool := decide (now ≤ q.ts + window) && decide (q.ts ≤ now + window)

/-- Today: accept every fresh, validly signed request. -/
def runToday (now window : Nat) : List Req → List Req
  | [] => []
  | q :: qs => (if fresh now window q then [q] else []) ++ runToday now window qs

/-- **Promise 7 fails today:** the same signed "post" goes through twice. -/
theorem today_replay_accepted :
    let q : Req := { fp := 1, ts := 1000, nonce := 7, body := 42 }
    runToday 1100 300000 [q, q] = [q, q] := by decide

def key (q : Req) : Fp × Nat := (q.fp, q.nonce)

/-- The fix: the signed text carries a one-time id; the relay remembers ids it has seen (for the window). -/
def runStrict (now window : Nat) : List (Fp × Nat) → List Req → List Req
  | _, [] => []
  | seen, q :: qs =>
    if fresh now window q && !decide (key q ∈ seen) then q :: runStrict now window (key q :: seen) qs
    else runStrict now window seen qs

/-- **Promise 7, with the fix.** No signed request is ever accepted twice. -/
theorem strict_no_replay (now window : Nat) :
    ∀ (qs : List Req) (seen : List (Fp × Nat)),
      ((runStrict now window seen qs).map key).Nodup ∧ ∀ k ∈ (runStrict now window seen qs).map key, k ∉ seen := by
  intro qs
  induction qs with
  | nil => intro seen; simp [runStrict]
  | cons q qs ih =>
    intro seen
    by_cases h : (fresh now window q && !decide (key q ∈ seen)) = true
    · have ⟨nd, out⟩ := ih (key q :: seen)
      simp only [runStrict, h, ite_true, List.map_cons]
      simp at h
      refine ⟨List.nodup_cons.2 ⟨fun hk => out _ hk (by simp), nd⟩, ?_⟩
      intro k hk
      simp at hk
      rcases hk with rfl | ⟨a, ha, rfl⟩
      · exact h.2
      · exact fun hs => out _ (List.mem_map_of_mem ha) (by simp [hs])
    · simp only [runStrict, Bool.not_eq_true] at h ⊢
      simp only [h]
      exact ih seen

end ZkChat
