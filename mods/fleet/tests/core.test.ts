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

describe('chat feed', () => {
  const chat: core.Run = { ...run, probes: [{ name: '群「示例群」', argv: ['x'], everySec: 15, feed: true }] }
  const msg = (pos: number, who: string, text: string, over: Partial<core.ChatMsg> = {}): core.ChatMsg => ({ message_id: 'om_' + pos, message_position: String(pos), create_time: '2026-01-05 09:0' + (pos % 10), msg_type: 'text', deleted: false, content: text, sender: { id: 'ou_' + who, name: who }, ...over })
  const at = (out: string, seen?: string) => core.diff(chat, [], { '群「示例群」': out }, { ...core.emptyCursor(1000), probes: seen === undefined ? {} : { '群「示例群」': seen } }, 2000)
  test('lists messages from others under the newest position', () => {
    const out = core.chatFeed([msg(7, 'me', '我发的'), msg(6, 'yi', '第二条\n换行'), msg(5, 'sys', '入群', { msg_type: 'system' }), msg(4, 'yi', '撤回的', { deleted: true }), msg(3, 'yi', '第一条')], 'ou_me')
    expect(out).toBe('7\n6 om_6 09:06 yi：第二条 换行\n3 om_3 09:03 yi：第一条')
  })
  test('an empty group is position 0; messages without a position cannot be ordered', () => {
    expect(core.chatFeed([], 'ou_me')).toBe('0')
    expect(core.chatFeed([{ message_id: 'om_x', content: 'x' }], 'ou_me')).toBe(null)
  })
  test('keeps at most FEED_MAX lines', () => {
    const many = Array.from({ length: 30 }, (_, i) => msg(100 - i, 'yi', 'm' + i))
    expect(core.chatFeed(many, 'ou_me')!.split('\n').length).toBe(core.FEED_MAX + 1)
  })
  test('the first reading is the baseline', () => {
    const a = at('6\n6 om_6 09:06 yi：旧消息')
    expect(a.events).toEqual([]); expect(a.next.probes['群「示例群」']).toBe('6')
  })
  test('a message from someone else is reported with its text, oldest first', () => {
    const a = at('9\n9 om_9 09:09 yi：第三\n8 om_8 09:08 yi：第二\n6 om_6 09:06 yi：旧消息', '6')
    expect(a.events.length).toBe(1)
    expect(a.events[0]).toContain('群「示例群」 有 2 条新消息')
    expect(a.events[0]!.indexOf('第二')).toBeLessThan(a.events[0]!.indexOf('第三'))
    expect(a.events[0]).not.toContain('旧消息')
    expect(a.next.probes['群「示例群」']).toBe('9')
  })
  test('the user identity posting moves the mark without an event', () => {
    const a = at('8\n6 om_6 09:06 yi：旧消息', '6')
    expect(a.events).toEqual([]); expect(a.next.probes['群「示例群」']).toBe('8')
  })
  test('a recall or an edit is not a new message, and the mark never moves back', () => {
    const recall = at('5\n5 om_5 09:05 yi：更早的', '6')
    expect(recall.events).toEqual([]); expect(recall.next.probes['群「示例群」']).toBe('6')
    expect(at('6\n6 om_6 09:06 yi：改过的字', '6').events).toEqual([])
  })
  test('a full window says there may be more', () => {
    const out = ['40', ...Array.from({ length: core.FEED_MAX }, (_, i) => (40 - i) + ' om_' + (40 - i) + ' 09:00 yi：m' + i)].join('\n')
    expect(at(out, '6').events[0]).toContain(core.FEED_MAX + ' 条以上新消息')
  })
  test('output that is not a feed changes nothing', () => {
    const a = at('not a feed', '6')
    expect(a.events).toEqual([]); expect(a.next.probes['群「示例群」']).toBe('6')
  })
})

describe('a signal that cannot be read', () => {
  const sup = (since: number) => st({ sid: 'S', role: 'sup', name: 'supervisor', down: { 'origin/main': { since, err: 'token expired' } } })
  test('is reported once after DOWN_SEC', () => {
    expect(core.diff(run, [sup(1000)], {}, core.emptyCursor(1000), 100_000).events).toEqual([])
    const a = core.diff(run, [sup(1000)], {}, core.emptyCursor(1000), 130_000)
    expect(a.events[0]).toContain('origin/main 读不到'); expect(a.events[0]).toContain('token expired')
    expect(core.diff(run, [sup(1000)], {}, a.next, 400_000).events).toEqual([])
    expect(core.diff(run, [sup(500_000)], {}, a.next, 700_000).events.length).toBe(1)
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
