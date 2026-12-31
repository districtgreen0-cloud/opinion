import OpinionVerify.ZkChat.Keys
/-!
# ZK Chat · which key version a message may use

`worker/src/zk.ts` (`ZkRoom.post` / `postSignal`) accepts an envelope from a member at any epoch up to the
current one (`epoch ≤ room.epoch`). Message ciphertext can be downloaded by anyone who knows the room id
(`GET /api/zk/rooms/:id/messages` is not membership-checked). So whoever holds an epoch's key can read
every envelope sent under it.
-/
namespace ZkChat

/-- Relay acceptance of a message. `strict = false` is today's rule, `strict = true` the fix (current epoch only). -/
def acceptPost (strict : Bool) (r : Room) (sender : Fp) (e : Nat) : Bool :=
  decide (sender ∈ r.members) && (if strict then e == r.epoch else decide (e ≤ r.epoch))

/-- **Promise 6, with the fix.** In a good room, everyone able to read an accepted message is a current member. -/
theorem strict_readers_are_members {r : Room} (g : Good r) {sender : Fp} {e : Nat}
    (h : acceptPost true r sender e = true) : ∀ p ∈ r.holders e, p ∈ r.members := by
  simp [acceptPost] at h
  rw [h.2]
  exact g.2

/-! ## Today: the counterexample

Members 1, 2, 3 share epoch 0. The admin removes 3, rotating to epoch 1 (strict rules, all by the book).
Member 1's app hasn't seen the rotation yet and sends under epoch 0. The relay accepts it, and 3 can read it. -/

def before : Room := { members := [1, 2, 3], epoch := 0, holders := fun e => if e = 0 then [1, 2, 3] else [] }

def afterRemoval : Room :=
  { members := [1, 2], epoch := before.epoch + 1,
    holders := fun e => if e = before.epoch + 1 then [1, 2] else before.holders e }

theorem before_good : Good before :=
  ⟨fun e he => by simp [before] at he ⊢; omega, by decide⟩

/-- The removal is a legitimate, strict rotation. -/
theorem removal_is_legit : Rotate true before afterRemoval :=
  Rotate.mk before [1, 2] [1, 2] (by decide) (fun _ => by decide)

theorem afterRemoval_good : Good afterRemoval := rotate_good removal_is_legit before_good

/-- **Promise 6 fails today:** the relay accepts the late epoch-0 message, and removed member 3 holds its key. -/
theorem today_removed_member_reads :
    acceptPost false afterRemoval 1 0 = true ∧ 3 ∉ afterRemoval.members ∧ 3 ∈ afterRemoval.holders 0 := by
  decide

/-- …and the fixed relay refuses that message (the app re-encrypts under epoch 1 and resends). -/
theorem strict_refuses_late_message : acceptPost true afterRemoval 1 0 = false := by decide

end ZkChat
