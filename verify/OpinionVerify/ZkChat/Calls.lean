import OpinionVerify.ZkChat.Keys
/-!
# ZK Chat · the call seal

Calls are a WebRTC mesh (`web/src/lib/call.ts`): every two people have their own DTLS-SRTP connection, so the
people who can hear you are exactly your open connections (`peers`). The seal promise: everyone who can hear
you is a current member of the room, and someone who leaves or is removed stops hearing you at once.
-/
namespace ZkChat

structure Call where
  members : List Fp
  peers   : List Fp
deriving Repr

/-- Only a current member's (signed, current-key) call signal opens a connection. -/
def connect (c : Call) (p : Fp) : Call := if p ∈ c.members then { c with peers := p :: c.peers } else c

def leave (c : Call) (p : Fp) : Call := { c with peers := c.peers.filter (fun q => decide (q ≠ p)) }

/-- Today: the room changes, the call keeps every connection. -/
def roomUpdateToday (c : Call) (ms : List Fp) : Call := { c with members := ms }

/-- The fix: connections to anyone no longer in the room are closed. -/
def roomUpdate (c : Call) (ms : List Fp) : Call := { members := ms, peers := c.peers.filter (fun q => decide (q ∈ ms)) }

/-- The seal: everyone who can hear you is a member. -/
def Sealed (c : Call) : Prop := ∀ p ∈ c.peers, p ∈ c.members

theorem connect_sealed {c : Call} (h : Sealed c) (p : Fp) : Sealed (connect c p) := by
  unfold connect
  split
  · intro q hq
    simp at hq
    rcases hq with rfl | hq
    · assumption
    · exact h q hq
  · exact h

theorem leave_sealed {c : Call} (h : Sealed c) (p : Fp) : Sealed (leave c p) := by
  intro q hq
  simp [leave] at hq
  exact h q hq.1

theorem roomUpdate_sealed (c : Call) (ms : List Fp) : Sealed (roomUpdate c ms) := by
  intro q hq
  simp [roomUpdate] at hq
  exact hq.2

/-- **Leave seal.** Someone who leaves can't hear the rest of the call. -/
theorem left_cannot_hear (c : Call) (p : Fp) : p ∉ (leave c p).peers := by
  simp [leave]

/-- **Removal seal.** Someone removed from the room is cut out of the call. -/
theorem removed_cannot_hear (c : Call) {ms : List Fp} {p : Fp} (hp : p ∉ ms) : p ∉ (roomUpdate c ms).peers := by
  simp [roomUpdate, hp]

/-- **Fails today:** 3 is removed from the room mid-call and still hears everyone. -/
theorem today_removed_still_hears :
    let c := roomUpdateToday { members := [1, 2, 3], peers := [2, 3] } [1, 2]
    3 ∈ c.peers ∧ 3 ∉ c.members := by decide

end ZkChat
