/-!
# ZK Chat · room keys and epochs

Model of the group-key rules in `web/src/zkStore.ts` + the relay check in `worker/src/zk.ts` (`validateRoom`).

* A room has members and a current key *epoch*. Every epoch has its own random AES key.
* The key of an epoch is wrapped (encrypted) separately for each recipient with their 1:1 ECDH key,
  so exactly the recipients of that epoch can unwrap it. Crypto is assumed perfect: `holders r e`
  is the set of people who can read anything encrypted under epoch `e`.
* Adding or removing a member rotates: epoch + 1, with a fresh key wrapped for the new member list.

Identities (fingerprints) are modelled as `Nat`.
-/

namespace ZkChat

abbrev Fp := Nat

structure Room where
  members : List Fp
  epoch   : Nat
  /-- who the key of each epoch was wrapped for -/
  holders : Nat → List Fp

/-- Rotation, as the relay accepts it.
`strict = false` is today's relay: every member must have a wrapped key (`members ⊆ to`).
`strict = true` adds the defence-in-depth check: the new key is wrapped for members only (`to ⊆ members`). -/
inductive Rotate (strict : Bool) : Room → Room → Prop
  | mk (r : Room) (ms to : List Fp)
      (allGetKey : ∀ m ∈ ms, m ∈ to)
      (onlyMembers : strict = true → ∀ p ∈ to, p ∈ ms) :
      Rotate strict r
        { members := ms, epoch := r.epoch + 1,
          holders := fun e => if e = r.epoch + 1 then to else r.holders e }

/-- The room invariant: no key from the future has been handed out, and the current key is held by
members only. -/
def Good (r : Room) : Prop :=
  (∀ e, r.epoch < e → r.holders e = []) ∧ (∀ p ∈ r.holders r.epoch, p ∈ r.members)

/-- Rotations (with the strict check) keep the room `Good`. -/
theorem rotate_good {r r' : Room} (h : Rotate true r r') (g : Good r) : Good r' := by
  cases h with
  | mk ms to allGetKey onlyMembers =>
    refine ⟨fun e he => ?_, fun p hp => ?_⟩
    · have hne : e ≠ r.epoch + 1 := by simp at he; omega
      simp only [hne, ite_false]
      exact g.1 e (by simp at he; omega)
    · simp at hp
      exact onlyMembers rfl p hp

/-- **Promise 3.** Someone who is not a member never holds the current key. -/
theorem nonmember_lacks_current_key {r : Room} (g : Good r) {p : Fp} (hp : p ∉ r.members) :
    p ∉ r.holders r.epoch := fun h => hp (g.2 p h)

/-- A run of rotations in which `p` is never (re-)added. -/
inductive RunWithout (strict : Bool) (p : Fp) : Room → Room → Prop
  | refl (r : Room) : RunWithout strict p r r
  | step {r r' r'' : Room} : Rotate strict r r' → p ∉ r'.members → RunWithout strict p r' r'' →
      RunWithout strict p r r''

/-- Rotations only ever write the *next* epoch, so keys of past epochs never change. -/
theorem run_past {s : Bool} {p : Fp} :
    ∀ {r r' : Room}, RunWithout s p r r' → ∀ e, e ≤ r.epoch → r'.holders e = r.holders e := by
  intro r r' run
  induction run with
  | refl r => intro e _; rfl
  | @step r r1 r2 rot _ _ ih =>
    cases rot with
    | mk ms to _ _ =>
      intro e he
      rw [ih e (by simp; omega)]
      have hne : e ≠ r.epoch + 1 := by omega
      simp [hne]

/-- **Promise 3 (forward secrecy on removal).** Once `p` is out of a good room, as long as nobody adds them
back, they never receive the key of the current or any later epoch. -/
theorem removed_never_gets_later_keys {p : Fp} :
    ∀ {r r' : Room}, RunWithout true p r r' → Good r → p ∉ r.members →
      ∀ e, r.epoch ≤ e → p ∉ r'.holders e := by
  intro r r' run
  induction run with
  | refl r =>
    intro g hp e he hk
    rcases Nat.lt_or_eq_of_le he with hlt | heq
    · rw [g.1 e hlt] at hk; simp at hk
    · subst heq; exact hp (g.2 p hk)
  | @step r r1 r2 rot hp1 tail ih =>
    intro g hp e he hk
    have g1 : Good r1 := rotate_good rot g
    by_cases hcur : e = r.epoch
    · -- the epoch p was removed in: never rewritten later, and p never held it
      subst hcur
      cases rot with
      | mk ms to _ _ =>
        rw [run_past tail r.epoch (by simp)] at hk
        have hne : r.epoch ≠ r.epoch + 1 := by omega
        simp at hk
        exact hp (g.2 p hk)
    · have : r1.epoch = r.epoch + 1 := by cases rot; rfl
      exact ih g1 hp1 e (by omega) hk

end ZkChat

namespace ZkChat

/-- **Promise 2.** Joining never hands out old keys: a rotation leaves every past epoch's recipients unchanged,
so a newcomer who held none of them still holds none. -/
theorem newcomer_no_history {s : Bool} {r r' : Room} (h : Rotate s r r') :
    ∀ e, e ≤ r.epoch → r'.holders e = r.holders e := by
  cases h with
  | mk ms to _ _ =>
    intro e he
    have hne : e ≠ r.epoch + 1 := by omega
    simp [hne]

/-- The relay's epoch rule for a room update (`zk.ts` `validateRoom`): same member set → same epoch,
changed member set → exactly one higher. -/
def epochOk (sameMembers : Bool) (prev next : Nat) : Bool :=
  if sameMembers then next == prev else next == prev + 1

/-- **Promise 4.** Key versions never go down, and every membership change bumps them. -/
theorem epoch_monotone {same : Bool} {prev next : Nat} (h : epochOk same prev next = true) :
    prev ≤ next ∧ (same = false → next = prev + 1) := by
  cases same <;> simp [epochOk] at h <;> simp [h]

end ZkChat
