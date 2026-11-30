import { describe, expect, test } from 'claude-code/testing'
import * as core from '../hooks/core.js'

const run: core.Run = { run: 'r', sup: 'S', heartbeatSec: 900, stallSec: 600, settleSec: 20, probes: [{ name: 'origin/main', argv: ['x'], everySec: 15 }] }
const st = (over: Partial<core.Status>): core.Status => ({ ...core.newStatus('w1', { run: 'r', role: 'worker', name: 'w-alpha', nonce: 'n' }, 1000, false), ...over })

describe('gate rules', () => {
  const board = '# 事实板\n- F1: x\n\n```gate\nmatch: sheet-write .*--live\nowner: w-alpha\nneed: dryrun.diff 30\nwhy: 写线上前先出试跑差异\n\nmatch: replay-cache\nwhy: 禁止用缓存回放\n\nmatch: (unclosed\n```\n'
  test('parses rules and reports the invalid one', () => {
    const { gates, errors } = core.parseGates(board)
    expect(gates.length).toBe(2)
    expect(gates[0]!.owner).toEqual(['w-alpha'])
    expect(gates[0]!.need).toEqual({ path: 'dryrun.diff', maxAgeMin: 30 })
    expect(errors.length).toBe(1)
  })
  test('owner, fresh file and plain freeze', () => {
    const [live, replay] = core.parseGates(board).gates
    expect(core.gateVerdict(live!, 'w-beta', 1)).toContain('只有 w-alpha')
    expect(core.gateVerdict(live!, 'w-alpha', null)).toContain('先生成 dryrun.diff')
    expect(core.gateVerdict(live!, 'w-alpha', 31)).toContain('先生成 dryrun.diff')
    expect(core.gateVerdict(live!, 'w-alpha', 5)).toBe(null)
    expect(core.gateVerdict(replay!, 'w-alpha', null)).toContain('禁止用缓存回放')
  })
  test('an indented block still parses', () => {
    expect(core.parseGates('  ```gate\n  match: x\n  why: y\n  ```\n').gates.length).toBe(1)
  })
  test('text outside a gate block is never a rule', () => {
    expect(core.parseGates('match: rm\nwhy: no').gates).toEqual([])
  })
})

describe('cli rewrite', () => {
  test('defines fleet for a command that calls it, anywhere in a compound command', () => {
    const def = "fleet() { FLEET_SELF='S' bun '/m/scripts/fleet.ts' \"$@\"; }; "
    expect(core.rewriteCli('fleet open r --workers a', '/m', 'S')).toBe(def + 'fleet open r --workers a')
    expect(core.rewriteCli('cd /x && fleet status r; echo done', '/m', 'S')).toBe(def + 'cd /x && fleet status r; echo done')
    expect(core.rewriteCli('echo fleet open', '/m', 'S')).toBe(null)
    expect(core.rewriteCli('fleetctl x', '/m', 'S')).toBe(null)
    expect(core.rewriteCli('ls mods/fleet', '/m', 'S')).toBe(null)
  })
})

describe('diff', () => {
  test('a finished turn is reported once', () => {
    const s = st({ turnEndedAt: 5000, answer: '做完了' })
    const a = core.diff(run, [s], {}, core.emptyCursor(1000), 6000)
    expect(a.events.length).toBe(1)
    expect(a.events[0]).toContain('w-alpha 回合结束')
    expect(core.diff(run, [s], {}, a.next, 7000).events).toEqual([])
  })
  test('a turn that ended before the member joined is not news', () => {
    expect(core.diff(run, [st({ joinedAt: 9000, turnEndedAt: 5000 })], {}, core.emptyCursor(1000), 9500).events).toEqual([])
  })
  test('a quiet working member is reported as possibly stuck, once per quiet spell', () => {
    const s = st({ state: 'working', activeAt: 1000, tool: { name: 'Bash', since: 1000, detail: 'make all' } })
    const a = core.diff(run, [s], {}, core.emptyCursor(1000), 1000 + 601_000)
    expect(a.events[0]).toContain('可能卡住')
    expect(a.events[0]).toContain('make all')
    expect(core.diff(run, [s], {}, a.next, 1000 + 700_000).events).toEqual([])
    expect(core.diff(run, [st({ state: 'working', activeAt: 1000 })], {}, core.emptyCursor(1000), 1000 + 599_000).events).toEqual([])
  })
  test('the first probe reading is a baseline, a change is news', () => {
    const a = core.diff(run, [], { 'origin/main': 'abc1234' }, core.emptyCursor(1000), 2000)
    expect(a.events).toEqual([])
    const b = core.diff(run, [], { 'origin/main': 'def5678' }, a.next, 3000)
    expect(b.events).toEqual(['origin/main 变了：abc1234 → def5678'])
  })
  test('several changes come back together', () => {
    const c = { ...core.emptyCursor(1000), probes: { 'origin/main': 'abc1234' } }
    expect(core.diff(run, [st({ turnEndedAt: 5000 })], { 'origin/main': 'def5678' }, c, 6000).events.length).toBe(2)
  })
  test('heartbeat counts from the last wake or the supervisor turn, whichever is later', () => {
    const sup = { ...st({ sid: 'S', role: 'sup', name: 'supervisor', turnEndedAt: 500_000 }) }
    expect(core.diff(run, [sup], {}, core.emptyCursor(1000), 902_000).heartbeat).toBe(false)
    const h = core.diff(run, [sup, st({})], {}, core.emptyCursor(1000), 1_401_000)
    expect(h.heartbeat).toBe(true)
    expect(h.events[1]).toContain('w-alpha')
  })
})

describe('notes', () => {
  test('steer file names and ids', () => {
    expect(core.steerOf('003.w-alpha.md')).toEqual({ id: '003', target: 'w-alpha' })
    expect(core.steerOf('003.w-alpha.md.sent')).toBe(null)
    expect(core.steerIds('x ' + core.steerNote('r', '003', 'go') + ' y')).toEqual(['003'])
  })
  test('a long board is cut and says so', () => {
    const note = core.boardNote('r', '/b.md', 'x'.repeat(core.BOARD_MAX + 10))
    expect(note).toContain('读原文件')
  })
})
