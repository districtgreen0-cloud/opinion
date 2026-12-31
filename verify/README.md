# opinion-verify · Lean 4 proofs

Machine-checked proofs about OPINION's logic. Nothing here runs in the app or the Worker.

```bash
cd ~/opinion/verify && lake build      # green = every proof checks
```

Toolchain: Lean 4.37.1 via elan (`brew install elan-init`). No Mathlib.

## ZK Chat (`OpinionVerify/ZkChat/`)

Crypto (ECDH P-256, HKDF, AES-GCM, ECDSA) is assumed perfect; the proofs are about the rules on top.

| Promise | Theorem | Status |
|---|---|---|
| 1/3 Non-members never hold the current key | `nonmember_lacks_current_key` | proven |
| 3 Removed members never get later keys | `removed_never_gets_later_keys` | proven |
| 2 Newcomers get no old keys | `newcomer_no_history` | proven |
| 4 Key versions only go up, bump on member change | `epoch_monotone` | proven |
| 5 Safety number is the same on both phones | `safety_symmetric` | proven |
| 6 Removed member can't read later messages | `today_removed_member_reads` (counterexample) / `strict_readers_are_members` | fails today · proven with fix |
| 7 No signed request accepted twice | `today_replay_accepted` (counterexample) / `strict_no_replay` | fails today · proven with fix |
| – Old unbound identities can't be taken over | `today_takeover` (counterexample) / `strict_first_key_needs_owner`, `sig_locked` | fails today · proven with fix |

Fixes the "with fix" proofs describe (not yet in `worker/src/zk.ts`):
1. Relay accepts messages only at the current epoch; the app re-encrypts and resends on `invalid_epoch`.
2. Signed requests carry a one-time id; the relay refuses ids it has seen within the 5-minute window.
3. Attaching the first signing key to an identity needs proof of holding the identity's ECDH key.
4. (defence in depth) a new epoch key may be wrapped for current members only.
