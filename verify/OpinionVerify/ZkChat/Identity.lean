import OpinionVerify.ZkChat.Keys
/-!
# ZK Chat · attaching a signing key to an identity

`postKey` in `worker/src/zk.ts` lets a request attach an ECDSA signing key (`sigPub`) to a chat identity (fp).
Rule today: allowed if no signing key is set yet (or it's the same one) and, when the identity is bound to an
account, the caller is that account. Identities made before signing existed while signed out have neither,
so *anyone* can attach their own signing key and from then on act as that person on the relay.
-/
namespace ZkChat

structure Entry where
  sig     : Option Nat
  account : Option Nat

structure Caller where
  account   : Option Nat
  /-- proved they hold the identity's ECDH private key (e.g. an HMAC keyed by ECDH(identity, relay)) -/
  provesKey : Bool

def allowToday (e : Entry) (c : Caller) (sig : Nat) : Bool :=
  (match e.sig with | none => true | some s => s == sig) &&
  (match e.account with | none => true | some a => c.account == some a)

/-- The fix: the first signing key also needs proof of holding the identity key. -/
def allowStrict (e : Entry) (c : Caller) (sig : Nat) : Bool :=
  allowToday e c sig && (e.sig.isSome || c.provesKey)

/-- **Fails today:** a stranger (no account, no key) takes over an old, unbound identity. -/
theorem today_takeover :
    allowToday { sig := none, account := none } { account := none, provesKey := false } 666 = true := by decide

/-- **With the fix:** only the identity's real owner can attach its first signing key… -/
theorem strict_first_key_needs_owner {e : Entry} {c : Caller} {sig : Nat}
    (h : allowStrict e c sig = true) (fresh : e.sig = none) : c.provesKey = true := by
  simp [allowStrict, fresh] at h
  exact h.2

/-- …and once set it can never be swapped. -/
theorem sig_locked {e : Entry} {c : Caller} {sig s : Nat}
    (h : allowStrict e c sig = true) (set : e.sig = some s) : sig = s := by
  simp [allowStrict, allowToday, set] at h
  exact h.1.symm

/-- **Promise 5.** The safety number both people compare is the same on both phones, for any hash. -/
def safetyInput (a b : Nat) : Nat × Nat := (min a b, max a b)

theorem safety_symmetric {α : Type} (hash : Nat × Nat → α) (a b : Nat) :
    hash (safetyInput a b) = hash (safetyInput b a) := by
  simp [safetyInput, Nat.min_comm, Nat.max_comm]

end ZkChat
