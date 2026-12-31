import OpinionVerify
/-! `lake exe vectors` → JSON test cases from the Lean checker, for the TypeScript copy to match. -/
open ZkChat

def lcg (s : Nat) : Nat := (s * 1103515245 + 12345) % 2147483648

/-- `n` pseudo-random numbers below `m`, threaded through the seed. -/
def draws (s : Nat) (m : Nat) : Nat → Nat × List Nat
  | 0 => (s, [])
  | k + 1 => let s' := lcg s; let (s'', xs) := draws s' m k; (s'', (s' / 65536) % m :: xs)

def pick (s : Nat) (people : List Nat) : Nat × List Nat :=
  let (s', bits) := draws s 3 people.length
  (s', (people.zip bits).filterMap fun (p, b) => if b == 0 then none else some p)

def jsonList (xs : List Nat) : String := "[" ++ ",".intercalate (xs.map toString) ++ "]"

def snapCase (seed : Nat) : Nat × String :=
  let people := [1, 2, 3, 4, 5, 6]
  let (s1, ms) := pick seed people
  let (s2, ep) := draws s1 4 1
  let epoch := ep.headD 0
  -- epochs 0..4 (4 may be "from the future"), each present or not, each with some holders
  let rec slots (s : Nat) : Nat → Nat × List (Nat × List Nat)
    | 0 => (s, [])
    | k + 1 =>
      let (s', rest) := slots s k
      let (s'', on) := draws s' 4 1
      -- a slot from the future is rare (1 in 8); past / current slots are usually there
      if on.headD 0 == 0 || (k > epoch && (s'' / 65536) % 2 == 0) then (s'', rest)
      else
        let (s3, who) := pick s'' people
        -- bias towards well-formed: half the time the current slot is exactly the members
        let (s4, fix) := draws s3 2 1
        (s4, rest ++ [(k, if k == epoch && fix.headD 0 == 0 then ms else who)])
  let (s3, sl) := slots s2 5
  let snap : Snap := { members := ms, epoch, slots := sl }
  let readersJson := ",".intercalate ((List.range 5).map fun e => "\"" ++ toString e ++ "\":" ++ jsonList (readers snap e))
  (s3, "{\"members\":" ++ jsonList ms ++ ",\"epoch\":" ++ toString epoch ++ ",\"slots\":[" ++
    ",".intercalate (sl.map fun (e, w) => "[" ++ toString e ++ "," ++ jsonList w ++ "]") ++
    "],\"check\":" ++ toString (check snap) ++ ",\"readers\":{" ++ readersJson ++ "}}")

def callCase (seed : Nat) : Nat × String :=
  let people := [1, 2, 3, 4, 5]
  let (s1, ms) := pick seed people
  let (s2, ps) := pick s1 people
  let (s3, ms2) := pick s2 people
  let (s4, who) := draws s3 5 1
  let c : Call := { members := ms, peers := ps.filter (· ∈ ms) }
  let p := who.headD 0 + 1
  (s4, "{\"members\":" ++ jsonList c.members ++ ",\"peers\":" ++ jsonList c.peers ++ ",\"newMembers\":" ++ jsonList ms2 ++
    ",\"leaver\":" ++ toString p ++ ",\"afterUpdate\":" ++ jsonList (roomUpdate c ms2).peers ++
    ",\"afterLeave\":" ++ jsonList (leave c p).peers ++ ",\"afterConnect\":" ++ jsonList (connect c p).peers ++ "}")

def gen (f : Nat → Nat × String) : Nat → Nat → List String
  | _, 0 => []
  | s, k + 1 => let (s', j) := f s; j :: gen f s' k

def main : IO Unit := do
  IO.println ("{\"receipts\":[" ++ ",\n".intercalate (gen snapCase 2027 3000) ++ "],\n\"calls\":[" ++
    ",\n".intercalate (gen callCase 101 1000) ++ "]}")
