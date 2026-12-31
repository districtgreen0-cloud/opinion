// Pins web/src/lib/receipt.ts to the Lean checker: every generated room / call must give the same answer.
//   cd ~/opinion/verify && lake exe vectors > /tmp/v.json   (or let this script run it)
//   node web/e2e/receipt-vectors.mjs [vectors.json]
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { check, holdersOf, roomUpdate, leave, connect } from '../src/lib/receipt.ts'

const verify = fileURLToPath(new URL('../../verify', import.meta.url))
const raw = process.argv[2] ? readFileSync(process.argv[2], 'utf8') : execFileSync('lake', ['exe', 'vectors'], { cwd: verify, encoding: 'utf8', maxBuffer: 64 << 20 })
const { receipts, calls } = JSON.parse(raw)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
let bad = 0
for (const v of receipts) {
  const s = { members: v.members, epoch: v.epoch, slots: v.slots }
  if (check(s) !== v.check) bad++, console.log('check differs', JSON.stringify(v))
  for (const [e, want] of Object.entries(v.readers)) if (!same(holdersOf(v.slots, Number(e)), want)) bad++, console.log('readers differ', e, JSON.stringify(v))
}
for (const v of calls) {
  const c = { members: v.members, peers: v.peers }
  if (!same(roomUpdate(c, v.newMembers).peers, v.afterUpdate)) bad++, console.log('roomUpdate differs', JSON.stringify(v))
  if (!same(leave(c, v.leaver).peers, v.afterLeave)) bad++, console.log('leave differs', JSON.stringify(v))
  if (!same(connect(c, v.leaver).peers, v.afterConnect)) bad++, console.log('connect differs', JSON.stringify(v))
}
console.log(`${receipts.length} receipts (${receipts.filter((v) => v.check).length} passing), ${calls.length} calls · ${bad ? bad + ' MISMATCHES' : 'TS matches Lean'}`)
process.exit(bad ? 1 : 0)
