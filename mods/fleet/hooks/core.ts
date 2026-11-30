export type Role = 'sup' | 'worker'
export type Member = { run: string; role: Role; name: string; nonce: string }
export type Probe = { name: string; argv: string[]; everySec: number }
export type Run = { run: string; sup: string; heartbeatSec: number; stallSec: number; settleSec: number; probes: Probe[] }
export type Flying = { name: string; since: number; detail: string }
export type Status = {
  sid: string; name: string; role: Role; nonce: string; joinedAt: number
  state: 'working' | 'idle'
  activeAt: number
  turnEndedAt: number; reason: string; answer: string
  tool: Flying | null
  board: string
  steers: string[]
}
export type Cursor = { turns: Record<string, number>; stalls: Record<string, number>; probes: Record<string, string>; wokeAt: number }
export type Gate = { match: RegExp; owner: string[]; need: { path: string; maxAgeMin: number } | null; why: string }

export const TICK_MS = 5000
export const BOARD_MAX = 8000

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
function span(ms: number): string { const s = Math.max(0, Math.round(ms / 1000)); return s < 90 ? s + ' 秒' : Math.round(s / 60) + ' 分钟' }

export function newStatus(sid: string, m: Member, now: number, busy: boolean): Status {
  return { sid, name: m.name, role: m.role, nonce: m.nonce, joinedAt: now, state: busy ? 'working' : 'idle', activeAt: now, turnEndedAt: 0, reason: '', answer: '', tool: null, board: '', steers: [] }
}

export function rewriteCli(command: string, root: string, sid: string): string | null {
  const m = /^\s*fleet(?:\s+([\s\S]*))?$/.exec(command)
  if (!m) return null
  const q = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'"
  return 'FLEET_SELF=' + q(sid) + ' bun ' + q(root + '/scripts/fleet.ts') + ' ' + (m[1] ?? '')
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

export function diff(run: Run, statuses: Status[], probeOut: Record<string, string>, cursor: Cursor, now: number): { events: string[]; next: Cursor; heartbeat: boolean } {
  const next: Cursor = { turns: { ...cursor.turns }, stalls: { ...cursor.stalls }, probes: { ...cursor.probes }, wokeAt: cursor.wokeAt }
  const events: string[] = []
  const workers = statuses.filter(s => s.role === 'worker')
  for (const s of workers) {
    const seen = cursor.turns[s.sid] ?? s.joinedAt
    if (s.turnEndedAt > seen) {
      const how = s.reason && s.reason !== 'answer' ? '（' + s.reason + '）' : ''
      const again = s.state === 'working' ? '，已开始新回合' : ''
      events.push(s.name + ' 回合结束' + how + '（' + hms(s.turnEndedAt) + again + '）：' + (s.answer ? tail(s.answer, 400) : '没有文字回复'))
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
    if (old !== undefined && old !== out) events.push(p.name + ' 变了：' + oneLine(old, 80) + ' → ' + oneLine(out, 80))
    next.probes[p.name] = out
  }
  if (events.length) return { events, next, heartbeat: false }
  const supEnd = statuses.find(s => s.sid === run.sup)?.turnEndedAt ?? 0
  if (now - Math.max(cursor.wokeAt, supEnd) > run.heartbeatSec * 1000) {
    const lines = workers.map(s => s.name + '：' + (s.state === 'working' ? '在干活，' + span(now - s.activeAt) + '前有动静' : '空闲，' + (s.turnEndedAt ? hms(s.turnEndedAt) + ' 结束上一回合' : '加入后还没跑过回合')))
    return { events: ['心跳：' + span(run.heartbeatSec * 1000) + '没有变化。', ...lines], next, heartbeat: true }
  }
  return { events, next, heartbeat: false }
}

export function sameCursor(a: Cursor, b: Cursor): boolean { return JSON.stringify(a) === JSON.stringify(b) }

export function digest(run: Run, dir: string, events: string[]): string {
  return '[fleet ' + run.run + '] ' + events.map(e => '\n- ' + e).join('') + '\n状态：' + runDir(dir, run.run) + '/status/  事实板：' + runDir(dir, run.run) + '/board.md'
}
