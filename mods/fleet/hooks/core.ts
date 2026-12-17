export type Role = 'sup' | 'worker'
export type Member = { run: string; role: Role; name: string; nonce: string }
export type Probe = { name: string; argv: string[]; everySec: number; feed?: boolean }
export type Down = { since: number; err: string }
export type Run = { run: string; sup: string; heartbeatSec: number; stallSec: number; settleSec: number; probes: Probe[] }
export type Flying = { name: string; since: number; detail: string }
export type Remind = { id: string; due: number; setAt: number; text: string }
export type Status = {
  sid: string; name: string; role: Role; nonce: string; joinedAt: number
  state: 'working' | 'idle'
  activeAt: number
  turnEndedAt: number; reason: string; answer: string
  tool: Flying | null
  board: string
  steers: string[]
  down?: Record<string, Down>
  lost?: string[]
  woken?: boolean
  dropped?: number
}
export type Sent = { at: number; tries: number; results: { name: string; isDelivered: boolean; error?: string }[] }
export type Cursor = { turns: Record<string, number>; stalls: Record<string, number>; probes: Record<string, string>; wokeAt: number; down?: Record<string, number>; lost?: string[]; reminded?: string[]; redo?: number }
export type Gate = { match: RegExp; owner: string[]; need: { path: string; maxAgeMin: number } | null; why: string }

export const TICK_MS = 5000
export const BOARD_MAX = 8000
export const FEED_MAX = 10
export const DOWN_SEC = 120
export const STEER_TRIES = 3
export const STEER_GAP_MS = 15_000
export const REDO_GAPS_SEC = [300, 900, 1800]
const REDO = '上次唤醒的回合在 '

export function fleetDir(home: string | undefined, override: string | undefined, ccobs?: string): string {
  if (override) return override
  return (ccobs || (home ?? '') + '/.claude/observability') + '/fleet'
}
export const memberFile = (dir: string, sid: string) => dir + '/members/' + sid + '.json'
export const runDir = (dir: string, run: string) => dir + '/runs/' + run
export const statusFile = (dir: string, run: string, sid: string) => runDir(dir, run) + '/status/' + sid + '.json'

export function parse<T>(text: unknown): T | null {
  try { const v = JSON.parse(String(text)); return v && typeof v === 'object' ? v as T : null } catch { return null }
}
export function hash(s: string): string {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}
export const tail = (s: string, n: number) => s.length > n ? '…' + s.slice(-n) : s
export const oneLine = (s: string, n: number) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t }
export function hms(ms: number): string { return new Date(ms).toTimeString().slice(0, 8) }
export function clock(ms: number, now: number): string { const d = new Date(ms); return (d.toDateString() === new Date(now).toDateString() ? '' : (d.getMonth() + 1) + '-' + d.getDate() + ' ') + hms(ms).slice(0, 5) }
function span(ms: number): string { const s = Math.max(0, Math.round(ms / 1000)); return s < 90 ? s + ' 秒' : Math.round(s / 60) + ' 分钟' }

export function newStatus(sid: string, m: Member, now: number, busy: boolean): Status {
  return { sid, name: m.name, role: m.role, nonce: m.nonce, joinedAt: now, state: busy ? 'working' : 'idle', activeAt: now, turnEndedAt: 0, reason: '', answer: '', tool: null, board: '', steers: [] }
}

export function rewriteCli(command: string, root: string, sid: string): string | null {
  if (!/(^|[;&|(\n]\s*)fleet(\s|$)/.test(command)) return null
  const q = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'"
  return 'fleet() { FLEET_SELF=' + q(sid) + ' bun ' + q(root + '/scripts/fleet.ts') + ' "$@"; }; ' + command
}

const LAUNCH = /(^|[;&|({\n]\s*)(?:(?:do|then|else|time|exec|env|command)\s+)*(?:\w+=(?:'[^']*'|"[^"]*"|\S*)\s+)*(?:(?:ba|z)?sh\s+)?\S*launch-agent\.sh["']?\s/
// The agents a Bash command started with launch-agent.sh, read from the JSON line the script prints.
// null: the command did not run the script. []: it ran, and its JSON line is not in the output.
export function launched(command: string, output: string): string[] | null {
  if (!LAUNCH.test(command)) return null
  return [...new Set([...output.matchAll(/\{"agent_name":"([a-z][a-z0-9_-]{0,31})","tab_id"/g)].map(m => m[1]!))]
}
// Agents the script started headless (no Herdr): they are not Claude Code sessions with this Mod, so they cannot join a run.
export function headlessLaunched(output: string): string[] {
  return [...new Set([...output.matchAll(/\{"agent_name":"([a-z][a-z0-9_-]{0,31})","transport":"headless"/g)].map(m => m[1]!))]
}
export function headlessNote(names: string[]): string | null {
  return names.length ? 'fleet：' + names.join('、') + ' 以无界面模式启动（没走 Herdr），不能加入 run，结束时不会叫醒你。对它挂 wait-result.sh。' : null
}
export function launchNote(names: string[], m: Member | null, add: { code: number | null; out: string } | null): string | null {
  const who = names.join('、')
  if (!m) return names.length ? 'fleet：' + who + ' 没有加入任何 run，它结束时不会通知你。用 fleet open <run> --workers ' + names.join(',') + ' 开一个 run，或者对它挂 wait-result.sh。' : null
  if (m.role !== 'sup') return names.length ? 'fleet：你是 run ' + m.run + ' 的工人，不是监督者。' + who + ' 结束时不会通知你，对它挂 wait-result.sh。' : null
  if (!names.length) return 'fleet：这条命令运行了 launch-agent.sh，但输出里没有它打印的那行 JSON，没有 agent 自动加入 run ' + m.run + '。先看输出：派发可能失败了。派出去了就运行 fleet add ' + m.run + ' <agent>，否则它结束时不会通知你。'
  if (add?.code === 0) return 'fleet：' + who + ' 已加入 run ' + m.run + '，它结束回合时会叫醒你。不用再运行 fleet add，也不用挂 wait-result.sh。'
  return 'fleet：' + who + ' 没有全部加入 run ' + m.run + '，没加入的结束时不会通知你。fleet add 的输出：\n' + tail((add?.out ?? '').trim() || '没有输出，退出码 ' + add?.code, 600) + '\n对没加入的 agent 挂 wait-result.sh。'
}

export function parseGates(board: string): { gates: Gate[]; errors: string[] } {
  const gates: Gate[] = []; const errors: string[] = []
  const blocks = board.matchAll(/^[ \t]*```gate[ \t]*\n([\s\S]*?)^[ \t]*```[ \t]*$/gm)
  for (const b of blocks) {
    for (const chunk of (b[1] ?? '').split(/\n[ \t]*\n/)) {
      const kv: Record<string, string> = {}
      for (const line of chunk.split('\n')) { const m = /^\s*(match|owner|need|why)\s*:\s*(.+?)\s*$/.exec(line); if (m) kv[m[1]!] = m[2]! }
      if (!Object.keys(kv).length) continue
      if (!kv.match) { errors.push('规则缺少 match：' + oneLine(chunk, 60)); continue }
      let match: RegExp
      try { match = new RegExp(kv.match) } catch { errors.push('match 不是有效的正则：' + kv.match); continue }
      let need: Gate['need'] = null
      if (kv.need) { const m = /^(.+?)(?:\s+(\d+))?$/.exec(kv.need); need = { path: m![1]!, maxAgeMin: Number(m![2] ?? 30) } }
      gates.push({ match, owner: kv.owner ? kv.owner.split(/[,，\s]+/).filter(Boolean) : [], need, why: kv.why ?? '事实板规则' })
    }
  }
  return { gates, errors }
}

export function gateVerdict(g: Gate, name: string, ageMin: number | null): string | null {
  if (g.owner.length && !g.owner.includes(name)) return 'fleet 拦截：' + g.why + '。只有 ' + g.owner.join('、') + ' 可以运行这条命令。'
  if (g.need && (ageMin === null || ageMin > g.need.maxAgeMin)) return 'fleet 拦截：' + g.why + '。先生成 ' + g.need.path + '（' + g.need.maxAgeMin + ' 分钟内），再运行。'
  if (!g.owner.length && !g.need) return 'fleet 拦截：' + g.why + '。'
  return null
}

export function boardNote(run: string, file: string, text: string): string {
  const body = text.length > BOARD_MAX ? text.slice(0, BOARD_MAX) + '\n（事实板超过 ' + BOARD_MAX + ' 字，后面的没有送达，读原文件。）' : text
  return '<fleet-board run="' + run + '" file="' + file + '">\n' + body.trimEnd() + '\n</fleet-board>\n这是本次任务所有成员共用的事实。和你手上的旧信息冲突时，以这里为准。'
}

export function steerOf(file: string): { id: string; target: string } | null {
  const m = /^(\d+)\.([^.]+)\.md$/.exec(file)
  return m ? { id: m[1]!, target: m[2]! } : null
}
export function steerNote(run: string, id: string, text: string): string {
  return '<fleet-steer run="' + run + '" id="' + id + '">\n' + text.trim() + '\n</fleet-steer>'
}
export function steerIds(text: string): string[] {
  return [...text.matchAll(/<fleet-steer run="[^"]*" id="(\d+)">/g)].map(m => m[1]!)
}

export function emptyCursor(now: number): Cursor { return { turns: {}, stalls: {}, probes: {}, wokeAt: now } }

// A "30m", "2h", "45s" or bare-minutes delay, or the next "HH:MM" on the local clock.
export function dueAt(spec: string, now: number): number | null {
  const d = /^(\d+)\s*(s|m|h)?$/i.exec(spec.trim())
  if (d) { const sec = Number(d[1]) * ({ s: 1, m: 60, h: 3600 }[(d[2] ?? 'm').toLowerCase()] ?? 60); return sec > 0 ? now + sec * 1000 : null }
  const c = /^(\d{1,2}):(\d{2})$/.exec(spec.trim())
  if (!c || Number(c[1]) > 23 || Number(c[2]) > 59) return null
  const t = new Date(now); t.setHours(Number(c[1]), Number(c[2]), 0, 0)
  if (t.getTime() <= now) t.setDate(t.getDate() + 1)
  return t.getTime()
}

// The events of a wake as it was sent, without a resend note.
export function wakeEvents(text: string): string[] {
  const end = text.lastIndexOf('\n状态：')
  return (end < 0 ? text : text.slice(0, end)).split('\n- ').slice(1).map(e => e.trimEnd()).filter(e => e && !e.startsWith(REDO))
}

function turnLine(s: Status): string {
  const how = s.reason && s.reason !== 'answer' ? '（' + s.reason + '）' : ''
  const again = s.state === 'working' ? '，已开始新回合' : ''
  return s.name + ' 回合结束' + how + '（' + hms(s.turnEndedAt) + again + '）：' + (s.answer ? tail(s.answer, 400) : '没有文字回复')
}
// The worker turns that ended and the supervisor was not told of.
export function turnNews(statuses: Status[], cursor: Cursor): { events: string[]; turns: Record<string, number> } {
  const events: string[] = []; const turns: Record<string, number> = {}
  for (const s of statuses) {
    if (s.role !== 'worker' || s.turnEndedAt <= (cursor.turns[s.sid] ?? s.joinedAt)) continue
    events.push(turnLine(s)); turns[s.sid] = s.turnEndedAt
  }
  return { events, turns }
}
// What the supervisor reads behind a tool result of its own running turn, in place of a wake.
export function inTurnNote(run: string, events: string[]): string {
  return '[fleet ' + run + '] 你这个回合进行期间：' + events.map(e => '\n- ' + e).join('') + '\n不会再为这几条另外叫醒你。'
}

export function diff(run: Run, statuses: Status[], probeOut: Record<string, string>, cursor: Cursor, now: number, more: { reminds?: Remind[]; lastWake?: string } = {}): { events: string[]; next: Cursor; heartbeat: boolean } {
  const next: Cursor = { turns: { ...cursor.turns }, stalls: { ...cursor.stalls }, probes: { ...cursor.probes }, wokeAt: cursor.wokeAt, ...(cursor.down ? { down: { ...cursor.down } } : {}), ...(cursor.lost ? { lost: [...cursor.lost] } : {}), ...(cursor.reminded ? { reminded: [...cursor.reminded] } : {}), ...(cursor.redo ? { redo: cursor.redo } : {}) }
  const events: string[] = []
  const workers = statuses.filter(s => s.role === 'worker')
  for (const s of workers) {
    const seen = cursor.turns[s.sid] ?? s.joinedAt
    if (s.turnEndedAt > seen) {
      events.push(turnLine(s))
      next.turns[s.sid] = s.turnEndedAt
    }
    if (s.state === 'working' && now - s.activeAt > run.stallSec * 1000 && cursor.stalls[s.sid] !== s.activeAt) {
      const fly = s.tool ? '，' + s.tool.name + ' 自 ' + hms(s.tool.since) + ' 起在跑：' + s.tool.detail : '，没有工具在跑'
      events.push(s.name + ' 可能卡住：' + span(now - s.activeAt) + '没有动静' + fly)
      next.stalls[s.sid] = s.activeAt
    }
  }
  for (const p of run.probes) {
    const out = probeOut[p.name]
    if (out === undefined) continue
    const old = cursor.probes[p.name]
    if (p.feed) {
      const cur = feedParse(out)
      if (!cur) continue
      const prev = old === undefined ? null : feedParse(old)
      if (prev) {
        const seen = new Set(prev.rows.map(r => r.id))
        const fresh = cur.rows.filter(r => !seen.has(r.id) && r.key >= prev.floor).sort((a, b) => a.key - b.key)
        if (fresh.length) events.push(p.name + ' 有 ' + fresh.length + (fresh.length >= FEED_MAX ? ' 条以上' : ' 条') + '新消息：' + fresh.map(r => '\n  ' + r.text).join(''))
      }
      next.probes[p.name] = out
      continue
    }
    if (old !== undefined && old !== out) events.push(p.name + ' 变了：' + oneLine(old, 80) + ' → ' + oneLine(out, 80))
    next.probes[p.name] = out
  }
  const down = statuses.find(s => s.sid === run.sup)?.down ?? {}
  for (const p of run.probes) {
    const d = down[p.name]
    if (!d || now - d.since <= DOWN_SEC * 1000 || cursor.down?.[p.name] === d.since) continue
    events.push(p.name + ' 读不到，已 ' + span(now - d.since) + '：' + oneLine(d.err, 160))
    ;(next.down ??= {})[p.name] = d.since
  }
  for (const tag of statuses.find(s => s.sid === run.sup)?.lost ?? []) {
    if (cursor.lost?.includes(tag)) continue
    events.push('steer ' + tag + ' 没送到，试了 ' + STEER_TRIES + ' 次：重发一条，或改用 herdr agent prompt')
    next.lost = [...(next.lost ?? []), tag].slice(-40)
  }
  for (const r of more.reminds ?? []) {
    if (r.due > now || cursor.reminded?.includes(r.id)) continue
    events.push('提醒到期（' + clock(r.setAt, now) + ' 设的）：' + oneLine(r.text, 300))
    ;(next.reminded ??= []).push(r.id)
  }
  // A wake whose turn an API error ended was not handled: it is sent again after a gap, or with the next event.
  const sup = statuses.find(s => s.sid === run.sup)
  if (!sup?.dropped) delete next.redo
  else {
    const n = cursor.redo ?? 0
    if (events.length || (n < REDO_GAPS_SEC.length && now - Math.max(sup.dropped, cursor.wokeAt) > REDO_GAPS_SEC[n]! * 1000)) {
      events.unshift(REDO + hms(sup.dropped) + ' 因接口报错中断，没有处理。它的内容一并重发。', ...wakeEvents(more.lastWake ?? ''))
      next.redo = n + 1
    }
  }
  if (events.length) return { events, next, heartbeat: false }
  // A heartbeat is for work in progress: with no member active since the supervisor last looked, there is nothing to check.
  const seen = Math.max(cursor.wokeAt, sup?.turnEndedAt ?? 0)
  const live = workers.filter(s => s.state === 'working' && s.activeAt > seen)
  if (live.length && now - seen > run.heartbeatSec * 1000) {
    const lines = live.map(s => s.name + '：' + span(now - s.activeAt) + '前有动静' + (s.tool ? '，' + s.tool.name + ' 自 ' + hms(s.tool.since) + ' 起在跑' : ''))
    return { events: ['心跳：' + span(run.heartbeatSec * 1000) + '没有回合结束，' + live.length + ' 个工人还在干活。', ...lines], next, heartbeat: true }
  }
  return { events, next, heartbeat: false }
}

// A feed is "<floor>" then lines "<time> <id> <text>". A line is new when its id was not in the last feed and its
// time is not below that feed's floor: an old message that slides back into view after a recall stays below it.
function feedParse(out: string): { floor: number; rows: { key: number; id: string; text: string }[] } | null {
  const [head = '', ...rest] = out.split('\n')
  if (!/^\d+$/.test(head.trim())) return null
  const rows = rest.map(l => /^(\d+) (\S+) (.*)$/.exec(l)).filter((m): m is RegExpExecArray => !!m).map(m => ({ key: Number(m[1]), id: m[2]!, text: m[2] + ' ' + m[3] }))
  return { floor: Number(head), rows }
}

export type ChatMsg = {
  message_id?: string; create_time?: string; msg_type?: string; deleted?: boolean; thread_id?: string
  body?: { content?: string }; mentions?: { key?: string; name?: string }[]
  sender?: { id?: string; sender_type?: string; sender_name?: string }
}
const KINDS: Record<string, string> = { image: '图片', file: '文件', audio: '语音', media: '视频', sticker: '表情', interactive: '卡片', share_chat: '群名片', share_user: '名片', merge_forward: '合并转发' }
export function chatText(m: ChatMsg): string {
  const c = parse<{ text?: string; title?: string; content?: { text?: string; user_name?: string; tag?: string }[][] }>(m.body?.content)
  let t = '[' + (KINDS[m.msg_type ?? ''] ?? m.msg_type ?? '消息') + ']'
  if (m.msg_type === 'text') t = String(c?.text ?? '')
  if (m.msg_type === 'post') t = [c?.title, ...(Array.isArray(c?.content) ? c.content.flat() : []).map(n => n?.text ?? (n?.user_name ? '@' + n.user_name : n?.tag === 'img' ? '[图片]' : ''))].filter(Boolean).join(' ')
  for (const at of m.mentions ?? []) if (at.key) t = t.split(at.key).join('@' + (at.name ?? ''))
  return oneLine(t, 160)
}

// main: the newest messages of the chat, newest first. replies: the newest replies of the threads rooted in main.
export function chatFeed(main: ChatMsg[], hasMore: boolean, replies: ChatMsg[], self: string): string | null {
  const at = (m: ChatMsg) => Number(m.create_time)
  if ([...main, ...replies].some(m => !m.message_id || !Number.isInteger(at(m)))) return null
  const mine = new Set(main.map(m => m.message_id))
  const rows = [...main.map(m => ({ m, reply: false })), ...replies.filter(m => !mine.has(m.message_id)).map(m => ({ m, reply: true }))]
    .filter(r => !r.m.deleted && r.m.msg_type !== 'system' && r.m.sender?.id !== self)
    .sort((a, b) => at(b.m) - at(a.m))
  const kept = rows.slice(0, FEED_MAX)
  const floor = rows.length > FEED_MAX ? at(kept[kept.length - 1]!.m) : hasMore && main.length ? Math.min(...main.map(at)) : 0
  const lines = kept.map(({ m, reply }) => at(m) + ' ' + m.message_id + ' ' + hms(at(m)).slice(0, 5) + ' ' + (m.sender?.sender_name || (m.sender?.sender_type === 'app' ? '机器人' : '未知')) + (reply ? '（话题 ' + m.thread_id + '）' : '') + '：' + chatText(m))
  return [String(floor), ...lines].join('\n')
}
export const THREADS_MAX = 8
export function chatThreads(main: ChatMsg[]): string[] {
  return [...new Set(main.map(m => m.thread_id).filter((t): t is string => !!t))].slice(0, THREADS_MAX)
}

export function sameCursor(a: Cursor, b: Cursor): boolean { return JSON.stringify(a) === JSON.stringify(b) }

export function digest(run: Run, dir: string, events: string[], pending: Remind[] = [], now = 0): string {
  const wait = pending.length ? '\n待到期提醒：' + pending.map(r => r.id + ' ' + clock(r.due, now) + ' ' + oneLine(r.text, 40)).join('；') + '。用不上的运行 fleet remind ' + run.run + ' drop <id> 取消。' : ''
  return '[fleet ' + run.run + '] ' + events.map(e => '\n- ' + e).join('') + '\n状态：' + runDir(dir, run.run) + '/status/  事实板：' + runDir(dir, run.run) + '/board.md' + wait
}
