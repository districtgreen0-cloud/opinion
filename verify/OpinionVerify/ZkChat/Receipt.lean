import OpinionVerify.ZkChat.Keys
/-!
# ZK Chat · Proof Receipts

A Proof Receipt answers "who *can* read this message?", checked on the reader's own phone from the room record
the relay sends (members, current epoch, and for every epoch the people its key was wrapped for).

* `check` is the checker every phone runs. Its TypeScript copy (`web/src/lib/receipt.ts`) is pinned to this one
  by generated test cases (`lake exe vectors`, `web/e2e/receipt-vectors.mjs`).
* `check_good`: a passing check means the room is in the proven-safe shape (`Good`).
* `readers_final`: the reader list of a message can never grow, whatever happens to the room afterwards.
-/
namespace ZkChat

/-- The room record as the phone has it. -/
structure Snap where
  members : List Fp
  epoch   : Nat
  slots   : List (Nat × List Fp)
deriving Repr

def holdersOf (slots : List (Nat × List Fp)) (e : Nat) : List Fp :=
  match slots.find? (fun sl => sl.1 == e) with
  | some sl => sl.2
  | none => []

def toRoom (s : Snap) : Room := { members := s.members, epoch := s.epoch, holders := holdersOf s.slots }

/-- Who can read a message sent under epoch `e`. -/
def readers (s : Snap) (e : Nat) : List Fp := holdersOf s.slots e

/-- The receipt check: no key from the future exists, and the current key is held by exactly the members. -/
def check (s : Snap) : Bool :=
  s.slots.all (fun sl => decide (sl.1 ≤ s.epoch)) &&
  (holdersOf s.slots s.epoch).all (fun p => decide (p ∈ s.members)) &&
  s.members.all (fun p => decide (p ∈ holdersOf s.slots s.epoch))

theorem holdersOf_future {slots : List (Nat × List Fp)} {top e : Nat}
    (hall : ∀ sl ∈ slots, sl.1 ≤ top) (he : top < e) : holdersOf slots e = [] := by
  unfold holdersOf
  cases hf : slots.find? (fun sl => sl.1 == e) with
  | none => rfl
  | some sl =>
    have hmem := List.mem_of_find?_eq_some hf
    have hkey : sl.1 = e := by simpa using List.find?_some hf
    have := hall sl hmem
    omega

/-- **A passing receipt check means the room is in the proven-safe shape.** -/
theorem check_good {s : Snap} (h : check s = true) : Good (toRoom s) := by
  simp only [check, Bool.and_eq_true, List.all_eq_true, decide_eq_true_eq] at h
  obtain ⟨⟨hslots, hcur⟩, _⟩ := h
  exact ⟨fun e he => holdersOf_future hslots he, fun p hp => hcur p hp⟩

/-- Everyone who can read a current-epoch message is a member, and every member can. -/
theorem current_readers_are_members {s : Snap} (h : check s = true) (p : Fp) :
    p ∈ readers s s.epoch ↔ p ∈ s.members := by
  simp only [check, Bool.and_eq_true, List.all_eq_true, decide_eq_true_eq] at h
  exact ⟨h.1.2 p, h.2 p⟩

/-- Any sequence of rotations (anyone added or removed, any number of times). -/
inductive Run (strict : Bool) : Room → Room → Prop
  | refl (r : Room) : Run strict r r
  | step {r r' r'' : Room} : Rotate strict r r' → Run strict r' r'' → Run strict r r''

theorem run_keeps_past {s : Bool} : ∀ {r r' : Room}, Run s r r' → ∀ e, e ≤ r.epoch → r'.holders e = r.holders e := by
  intro r r' run
  induction run with
  | refl r => intro e _; rfl
  | @step r r1 r2 rot _ ih =>
    cases rot with
    | mk ms to _ _ =>
      intro e he
      rw [ih e (by simp; omega)]
      have hne : e ≠ r.epoch + 1 := by omega
      simp [hne]

/-- **The reader list of a message is final.** Whatever happens to the room later (people added, removed,
re-added), the people able to read a message already sent are exactly the ones on its receipt. -/
theorem readers_final {strict : Bool} {s : Snap} {r' : Room} {e : Nat}
    (he : e ≤ s.epoch) (run : Run strict (toRoom s) r') : r'.holders e = readers s e :=
  run_keeps_past run e he

/-- …so someone who joins later can never read it. -/
theorem later_joiner_cannot_read {strict : Bool} {s : Snap} {r' : Room} {e : Nat} {p : Fp}
    (he : e ≤ s.epoch) (run : Run strict (toRoom s) r') (hp : p ∉ readers s e) : p ∉ r'.holders e := by
  rw [readers_final he run]; exact hp

end ZkChat
