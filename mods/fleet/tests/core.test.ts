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

describe('launch detection', () => {
  const dev = "cd '/Users/demo/work/app-wt/TK1' && HERDR_WORKSPACE_ID=w6N bash /Users/demo/agent-plugins/skills/use-agents/scripts/launch-agent.sh dev-tk1 claude TK1 '/tmp/run-1'/card-dev-TK1.md -- --model opus 2>&1 | tail -5"
  const rev = "cd '/tmp/run-1/rev-TK1' && HERDR_WORKSPACE_ID=w6N bash /Users/demo/agent-plugins/skills/use-agents/scripts/launch-agent.sh rev-tk1 claude TK1-review '/tmp/run-1'/card-review-TK1.md -- --model opus 2>&1 | tail -2"
  const line = (n: string) => '{"agent_name":"' + n + '","tab_id":"w6N:t6","pane_id":"w6N:p6","agent_status":"working"}'
  test('reads the agent name from the JSON line of a launch inside a compound command', () => {
    expect(core.launched(dev, 'branch set up\n' + line('dev-tk1') + '\n')).toEqual(['dev-tk1'])
    expect(core.launched(rev, line('rev-tk1'))).toEqual(['rev-tk1'])
    expect(core.launched("LAUNCH_AGENT_ENV='A=1 B=2' \"$DIR/scripts/launch-agent.sh\" a claude a /tmp/p.md; bash launch-agent.sh b codex b /tmp/p.md", line('a') + '\n' + line('b'))).toEqual(['a', 'b'])
    expect(core.launched('out=$(bash x/launch-agent.sh a claude a p.md)', '')).toEqual([])
    for (const c of ['for n in a b; do bash x/launch-agent.sh $n claude $n p.md; done', 'if true; then bash x/launch-agent.sh a claude a p.md; fi', '{ bash x/launch-agent.sh a claude a p.md; }', 'env X=1 bash x/launch-agent.sh a claude a p.md', 'time x/launch-agent.sh a claude a p.md', 'for n in a b\ndo\n  LAUNCH_AGENT_ENV=A=1 bash x/launch-agent.sh $n claude $n p.md\ndone'])
      expect(core.launched(c, line('a') + line('b'))).toEqual(['a', 'b'])
  })
  test('a command that only reads or names the script is not a launch', () => {
    expect(core.launched('cat skills/use-agents/scripts/launch-agent.sh', line('a'))).toBe(null)
    expect(core.launched('rg -n agent_name skills/use-agents/scripts/launch-agent.sh', line('a'))).toBe(null)
    expect(core.launched('bun test tests/launch-agent.test.ts', line('a'))).toBe(null)
    expect(core.launched('echo launch-agent.sh done', line('a'))).toBe(null)
  })
  test('one note for each outcome', () => {
    const sup: core.Member = { run: 'r', role: 'sup', name: 'supervisor', nonce: 'n' }
    expect(core.launchNote(['a'], sup, { code: 0, out: 'a worker joined' })).toContain('a 已加入 run r')
    expect(core.launchNote(['a', 'b'], sup, { code: 3, out: 'a worker joined\nb worker NOT LOADED' })).toContain('b worker NOT LOADED')
    expect(core.launchNote([], sup, null)).toContain('fleet add r <agent>')
    expect(core.launchNote(['a'], { ...sup, role: 'worker' }, null)).toContain('不是监督者')
    expect(core.launchNote(['a'], null, null)).toContain('没有加入任何 run')
    expect(core.launchNote([], null, null)).toBe(null)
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
  const G = '群「示例群」'; const T = 1_767_000_000_000
  const chat: core.Run = { ...run, probes: [{ name: G, argv: ['x'], everySec: 15, feed: true }] }
  const ms = (n: number) => T + n * 60_000
  const raw = (n: number, who: string, text: string, over: Partial<core.ChatMsg> = {}): core.ChatMsg => ({ message_id: 'om_' + n, create_time: String(ms(n)), msg_type: 'text', deleted: false, body: { content: JSON.stringify({ text }) }, sender: { id: 'ou_' + who, sender_type: 'user', sender_name: who }, ...over })
  const line = (n: number, who: string, text: string, thread = '') => ms(n) + ' om_' + n + ' ' + core.hms(ms(n)).slice(0, 5) + ' ' + who + (thread ? '（话题 ' + thread + '）' : '') + '：' + text
  const feed = (floor: number, ...lines: string[]) => [String(floor), ...lines].join('\n')
  const at = (out: string, seen?: string) => core.diff(chat, [], { [G]: out }, { ...core.emptyCursor(1000), probes: seen === undefined ? {} : { [G]: seen } }, 2000)

  test('lists what other people sent, in the chat and in its threads', () => {
    const main = [raw(7, 'me', '我发的'), raw(6, 'yi', '第二条\n换行', { thread_id: 'omt_a' }), raw(5, 'sys', '入群', { msg_type: 'system' }), raw(4, 'yi', '撤回的', { deleted: true }), raw(3, 'yi', '第一条')]
    const replies = [raw(9, 'me', '我在话题里回的', { thread_id: 'omt_a' }), raw(8, 'bing', '话题里回的', { thread_id: 'omt_a' }), raw(6, 'yi', '第二条\n换行', { thread_id: 'omt_a' })]
    expect(core.chatFeed(main, false, replies, 'ou_me')).toBe(feed(0, line(8, 'bing', '话题里回的', 'omt_a'), line(6, 'yi', '第二条 换行'), line(3, 'yi', '第一条')))
  })
  test('the floor is the oldest message read, or the last line when the feed is full', () => {
    expect(core.chatFeed([raw(5, 'yi', 'b'), raw(2, 'me', 'a')], true, [], 'ou_me')!.split('\n')[0]).toBe(String(ms(2)))
    const many = Array.from({ length: 30 }, (_, i) => raw(100 - i, 'yi', 'm' + i))
    const full = core.chatFeed(many, true, [], 'ou_me')!.split('\n')
    expect(full.length).toBe(core.FEED_MAX + 1); expect(full[0]).toBe(String(ms(100 - core.FEED_MAX + 1)))
  })
  test('an empty chat is a feed; a message without an id or a time is not', () => {
    expect(core.chatFeed([], false, [], 'ou_me')).toBe('0')
    expect(core.chatFeed([{ message_id: 'om_x' }], false, [], 'ou_me')).toBe(null)
    expect(core.chatFeed([raw(1, 'yi', 'a')], false, [{ create_time: '5' }], 'ou_me')).toBe(null)
  })
  test('renders text, rich text and other kinds in one line', () => {
    expect(core.chatText(raw(1, 'yi', '@_user_1 看一下', { mentions: [{ key: '@_user_1', name: '甲' }] }))).toBe('@甲 看一下')
    const post = { title: '标题', content: [[{ tag: 'text', text: '第一段' }, { tag: 'at', user_name: '甲' }], [{ tag: 'img' }]] }
    expect(core.chatText({ msg_type: 'post', body: { content: JSON.stringify(post) } })).toBe('标题 第一段 @甲 [图片]')
    expect(core.chatText({ msg_type: 'image', body: { content: '{}' } })).toBe('[图片]')
    expect(core.chatText({ msg_type: 'todo' })).toBe('[todo]')
  })
  test('reads the threads rooted in the newest messages, each once, up to the cap', () => {
    expect(core.chatThreads([raw(3, 'yi', 'a', { thread_id: 'omt_b' }), raw(2, 'yi', 'b'), raw(1, 'yi', 'c', { thread_id: 'omt_b' })])).toEqual(['omt_b'])
    expect(core.chatThreads(Array.from({ length: 20 }, (_, i) => raw(i, 'yi', 'x', { thread_id: 'omt_' + i }))).length).toBe(core.THREADS_MAX)
  })
  test('the first reading is the baseline', () => {
    const out = feed(0, line(6, 'yi', '旧消息'))
    const a = at(out)
    expect(a.events).toEqual([]); expect(a.next.probes[G]).toBe(out)
  })
  test('a message from someone else is reported with its text, oldest first', () => {
    const out = feed(0, line(9, 'yi', '第三'), line(8, 'yi', '第二'), line(6, 'yi', '旧消息'))
    const a = at(out, feed(0, line(6, 'yi', '旧消息')))
    expect(a.events.length).toBe(1)
    expect(a.events[0]).toContain(G + ' 有 2 条新消息')
    expect(a.events[0]!.indexOf('第二')).toBeLessThan(a.events[0]!.indexOf('第三'))
    expect(a.events[0]).not.toContain('旧消息')
    expect(a.events[0]).toContain('om_9 ' + core.hms(ms(9)).slice(0, 5) + ' yi：第三')
    expect(a.next.probes[G]).toBe(out)
  })
  test('a reply in a thread is reported, also when it is older than the newest line', () => {
    const a = at(feed(0, line(9, 'yi', '主群新消息'), line(7, 'bing', '话题里回的', 'omt_a'), line(6, 'yi', '旧消息')), feed(0, line(9, 'yi', '主群新消息'), line(6, 'yi', '旧消息')))
    expect(a.events[0]).toContain('有 1 条新消息'); expect(a.events[0]).toContain('bing（话题 omt_a）：话题里回的')
  })
  test('the same feed, or only a new floor, is not an event', () => {
    const old = feed(0, line(6, 'yi', '旧消息'))
    expect(at(old, old).events).toEqual([])
    expect(at(feed(ms(4), line(6, 'yi', '旧消息')), old).events).toEqual([])
  })
  test('an edit, or an old message that comes back into view after a recall, is not new', () => {
    const old = feed(ms(3), line(6, 'yi', '第二'), line(3, 'yi', '第一'))
    expect(at(feed(ms(3), line(6, 'yi', '改过的字'), line(3, 'yi', '第一')), old).events).toEqual([])
    const recall = at(feed(ms(1), line(3, 'yi', '第一'), line(2, 'yi', '更早的')), old)
    expect(recall.events).toEqual([])
  })
  test('a full feed of new lines says there may be more', () => {
    const out = feed(ms(31), ...Array.from({ length: core.FEED_MAX }, (_, i) => line(40 - i, 'yi', 'm' + i)))
    expect(at(out, feed(0, line(6, 'yi', '旧消息'))).events[0]).toContain(core.FEED_MAX + ' 条以上新消息')
  })
  test('output that is not a feed changes nothing', () => {
    const old = feed(0, line(6, 'yi', '旧消息'))
    const a = at('lark-cli: token expired', old)
    expect(a.events).toEqual([]); expect(a.next.probes[G]).toBe(old)
  })
})

describe('a steer that was not delivered', () => {
  const sup = (lost: string[]) => st({ sid: 'S', role: 'sup', name: 'supervisor', lost })
  test('is reported once', () => {
    const a = core.diff(run, [sup(['003 → w-alpha'])], {}, core.emptyCursor(1000), 2000)
    expect(a.events[0]).toContain('steer 003 → w-alpha 没送到')
    expect(core.diff(run, [sup(['003 → w-alpha'])], {}, a.next, 3000).events).toEqual([])
    expect(core.diff(run, [sup(['003 → w-alpha', '004 → w-beta'])], {}, a.next, 3000).events.length).toBe(1)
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
