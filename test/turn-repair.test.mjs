import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { LedgerHub } from '../src/hub.js'

function setup(label) {
  const dir = mkdtempSync(join(tmpdir(), `ledger-${label}-`))
  const hub = new LedgerHub({ home: dir })
  return { dir, hub, store: hub.store(hub.defaultId), close() { hub.close(); rmSync(dir, { recursive: true, force: true }) } }
}

test('manual backfill cannot lower the live turn cursor; missing-turn live events stay with the live turn', () => {
  const t = setup('turn-cursor')
  try {
    const s = 's1'
    t.store.ingestEvent(s, {}, { type: 'turn/start', seq: 10, data: { turn: 28 } })
    t.store.ingestEvent(s, {}, { type: 'user/message', seq: 11, data: { turn: 28, source: { kind: 'user' }, content: [{ type: 'text', text: '新问题' }] } })
    // Backfill an old selected turn that has no data.turn on this bookkeeping event.
    t.store.ingestEvent(s, {}, { type: 'job/settled', seq: 5, data: { jobId: 'old' } }, 'manual', 1)
    assert.equal(t.store.db.prepare('SELECT turn_no FROM raw_events WHERE seq = 5').get().turn_no, 1)
    assert.equal(t.store.db.prepare('SELECT last_turn FROM sessions WHERE id = ?').get(s).last_turn, 28)
    // A live event without data.turn must inherit 28, never the backfilled turn 1.
    t.store.ingestEvent(s, {}, { type: 'job/settled', seq: 12, data: { jobId: 'live' } }, 'live')
    assert.equal(t.store.db.prepare('SELECT turn_no FROM raw_events WHERE seq = 12').get().turn_no, 28)
  } finally { t.close() }
})

test('repair restores authoritative turn numbers from raw JSON and rebuilds affected round projections', () => {
  const t = setup('turn-repair')
  try {
    const s = 's1'
    const add = (e) => t.store.ingestEvent(s, {}, e)
    add({ type: 'turn/start', seq: 1, data: { turn: 1 } })
    add({ type: 'user/message', seq: 2, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '第一轮的问题' }] } })
    add({ type: 'assistant/message', seq: 3, data: { turn: 1, message: { role: 'assistant', content: [{ type: 'text', text: '第一轮答复' }] } } })
    add({ type: 'job/settled', seq: 4, data: { jobId: 'one' } })
    add({ type: 'turn/start', seq: 8, data: { turn: 2 } })
    add({ type: 'user/message', seq: 9, data: { turn: 2, source: { kind: 'user' }, content: [{ type: 'text', text: '第二轮的问题' }] } })
    add({ type: 'assistant/message', seq: 10, data: { turn: 2, message: { role: 'assistant', content: [{ type: 'text', text: '第二轮答复' }] } } })
    add({ type: 'job/settled', seq: 11, data: { jobId: 'two' } })
    // Simulate the old writer misattributing a later no-turn event to a backfilled old turn.
    t.store.db.prepare('UPDATE raw_events SET turn_no = 1 WHERE seq = 11').run()
    t.store.db.prepare('UPDATE rounds SET end_seq = 11, raw_bytes = 999999 WHERE turn_no = 1').run()
    t.store.db.prepare('UPDATE sessions SET last_turn = 1 WHERE id = ?').run(s)
    const fixed = t.store.repairTurnAssignments()
    assert.equal(fixed.repaired_events, 1)
    assert.equal(t.store.db.prepare('SELECT turn_no FROM raw_events WHERE seq = 11').get().turn_no, 2)
    const rounds = t.store.listRounds({ sessionId: s }).sort((a, b) => a.turn_no - b.turn_no)
    assert.deepEqual(rounds.map((r) => r.turn_no), [1, 2])
    assert.equal(rounds[0].end_seq, 4); assert.equal(rounds[1].end_seq, 11)
    assert.match(t.store.readRound(rounds[0].id, ['body']).assistant_text, /第一轮答复/)
    assert.match(t.store.readRound(rounds[1].id, ['body']).assistant_text, /第二轮答复/)
    assert.equal(t.store.db.prepare('SELECT last_turn FROM sessions WHERE id = ?').get(s).last_turn, 2)
    // Idempotent: a second check does not churn projections.
    assert.equal(t.store.repairTurnAssignments().repaired_events, 0)
  } finally { t.close() }
})
