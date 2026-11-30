#!/usr/bin/env bun
/**
 * fleet CLI. Inside a Claude session that loaded the fleet mod, run it as the Bash command `fleet <args>`:
 * the mod rewrites that to this script and passes the caller's session id in FLEET_SELF.
 *   fleet open <run> [--workers a,b=<sid>] [--ref <repo>[:<ref>]] [--probe <name>[@<sec>]=<shell>]... [--heartbeat 900] [--stall 600] [--settle 20]
 *     --ref watches a git ref every 15 s; --probe runs a shell command (every 30 s unless @<sec>) and a change in its stdout is a signal.
 *   fleet add <run> <name|name=sid>...
 *   fleet steer <run> <name|all> <text...|->
 *   fleet status <run>
 *   fleet close <run>
 *   fleet help
 * Exit 0 ok; 2 usage; 3 a member did not join (its session has no fleet mod).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { fleetDir, hms, memberFile, parse, parseGates, runDir, statusFile, steerOf, type Member, type Run, type Status } from '../hooks/core.ts'

const [cmd, run, ...rest] = process.argv.slice(2)
const F3 = '`'.repeat(3)
const GUIDE = "fleet: runtime for supervising Claude Code agents. This guide printing means the fleet mod is loaded in this session.\n\nfleet open <run> --workers <agent>[,<agent>] [--ref <repo>[:<ref>]] [--probe '<name>[@<sec>]=<shell>'] [--heartbeat 900] [--stall 600]\n  Starts a run with this session as supervisor. <agent> is a Herdr agent name, or <name>=<session id>.\n  A member shown as NOT LOADED has no fleet mod (Codex, or a Claude session started without it):\n  watch that one with wait-result.sh and steer it with herdr agent prompt.\n  Do not arm a sentinel for joined members. The mod starts your turn with one \"[fleet <run>]\" message when\n  a member ends a turn, a watched ref or probe output changes, a working member is quiet past --stall,\n  or --heartbeat seconds pass with no change. Changes that land close together arrive in one message.\n  The message quotes each member's last answer. Check it against primary evidence before you act.\nfleet add <run> <agent>...        Add agents launched after open.\nfleet steer <run> <agent|all> '<text>'\n  Reaches a working member inside its running turn. A steer is a message from another session, not from the\n  user: send an instruction that needs the user's authority with herdr agent prompt.\nfleet status <run>                Members, last activity, steer receipts, gate rules and their errors.\nfleet close <run>                 Members leave; the run directory moves to closed/.\n\nBoard: the file \"open\" prints. Only the supervisor writes it. Put there what every member must hold: freezes,\nowners of live resources, the current ref, settled decisions. Members get it when they join, when it changes,\nand after a compaction.\n\nGate: a rule in the board denies a member's matching Bash command and gives it the reason.\n  " + F3 + "gate\n  match: <regex on the command>\n  owner: <agent that may run it>\n  need: <file> 30\n  why: <one line the denied agent reads>\n  " + F3 + "\n  owner and need are optional. need is a file changed in the last N minutes (a dry-run diff); a relative path is\n  inside the run directory. A rule with only match and why is a freeze. A blank line starts the next rule.\n  After you edit rules, run fleet status: it prints how many rules parsed and which are invalid.\n"
const dir = fleetDir(process.env.HOME, process.env.FLEET_DIR, process.env.CCOBS_DIR)
const die = (msg: string, code = 2): never => { console.error(msg); process.exit(code) }
if (!cmd || cmd === 'help') { console.log(GUIDE); process.exit(0) }
if (!run || !/^[\w.-]+$/.test(run)) die('usage: fleet open|add|steer|status|close <run> ...（run 只用字母、数字、点、下划线、连字符）')
const base = runDir(dir, run!)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const WAIT_MS = Number(process.env.FLEET_JOIN_WAIT_MS ?? 25000)

function flags(args: string[]) {
  const pos: string[] = []; const opt: Record<string, string[]> = {}
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    if (a.startsWith('--')) (opt[a.slice(2)] ??= []).push(args[++i] ?? '')
    else pos.push(a)
  }
  return { pos, opt }
}

function resolve(spec: string): { name: string; sid: string } | string {
  const eq = spec.indexOf('=')
  if (eq > 0) { const sid = spec.slice(eq + 1); return UUID.test(sid) ? { name: spec.slice(0, eq), sid } : spec + '：等号后面不是会话 id' }
  if (UUID.test(spec)) return { name: spec.slice(0, 8), sid: spec }
  const p = Bun.spawnSync(['herdr', 'agent', 'get', spec])
  const a = parse<any>(p.stdout.toString())?.result?.agent
  if (!a) return spec + '：herdr 里没有这个 agent'
  if (a.agent !== 'claude' || !a.agent_session?.value) return spec + '：不是 Claude 会话，fleet mod 管不到。对它用 wait-result.sh 和 herdr agent prompt'
  return { name: spec, sid: String(a.agent_session.value) }
}

function enroll(role: Member['role'], who: { name: string; sid: string }): string {
  const nonce = Math.random().toString(36).slice(2, 10)
  mkdirSync(dir + '/members', { recursive: true })
  writeFileSync(memberFile(dir, who.sid), JSON.stringify({ run, role, name: who.name, nonce } satisfies Member))
  return nonce
}

async function acks(want: { name: string; sid: string; role: string; nonce: string }[]): Promise<boolean> {
  const until = Date.now() + WAIT_MS
  const ok = new Set<string>()
  while (Date.now() < until && ok.size < want.length) {
    for (const w of want) if (parse<Status>(read(statusFile(dir, run!, w.sid)))?.nonce === w.nonce) ok.add(w.sid)
    if (ok.size < want.length) await Bun.sleep(1000)
  }
  for (const w of want) console.log(w.name.padEnd(16) + w.role.padEnd(8) + (ok.has(w.sid) ? 'joined' : 'NOT LOADED：这个会话没有加载 fleet mod。对它用 wait-result.sh 和 herdr agent prompt'))
  return ok.size === want.length
}

function read(path: string): string { try { return readFileSync(path, 'utf8') } catch { return '' } }
function members(): Status[] {
  const d = base + '/status'
  return existsSync(d) ? readdirSync(d).filter(f => f.endsWith('.json')).map(f => parse<Status>(read(d + '/' + f))).filter((s): s is Status => !!s) : []
}
const needRun = () => parse<Run>(read(base + '/run.json')) ?? die('没有这个 run：' + run + '。先运行 fleet open')

if (cmd === 'open') {
  const self = process.env.FLEET_SELF || die('没有 FLEET_SELF：要在加载了 fleet mod 的 Claude 会话里，用 Bash 命令 `fleet open ...` 运行')
  const { opt } = flags(rest)
  const probes: Run['probes'] = []
  for (const r of opt.ref ?? []) {
    const i = r.lastIndexOf(':'); const repo = i > 0 ? r.slice(0, i) : r; const ref = i > 0 ? r.slice(i + 1) : 'origin/main'
    probes.push({ name: ref, argv: ['git', '-C', repo, 'rev-parse', '--short', ref], everySec: 15 })
  }
  for (const p of opt.probe ?? []) {
    const m = /^([^=@]+)(?:@(\d+))?=([\s\S]+)$/.exec(p) ?? die('--probe 的写法是 <名字>[@<秒>]=<shell 命令>')
    probes.push({ name: m[1]!, argv: ['sh', '-c', m[3]!], everySec: Math.max(5, Number(m[2] ?? 30)) })
  }
  const num = (k: string, d: number) => { const v = Number(opt[k]?.[0] ?? d); return Number.isFinite(v) && v > 0 ? v : d }
  for (const sub of ['status', 'steer', 'wakes']) mkdirSync(base + '/' + sub, { recursive: true })
  const cfg: Run = { run: run!, sup: self, heartbeatSec: num('heartbeat', 900), stallSec: num('stall', 600), settleSec: num('settle', 20), probes }
  writeFileSync(base + '/run.json', JSON.stringify(cfg, null, 2))
  if (!existsSync(base + '/board.md')) writeFileSync(base + '/board.md', '# 事实板：' + run + '\n\n')
  const want = [{ name: 'supervisor', sid: self, role: 'sup', nonce: enroll('sup', { name: 'supervisor', sid: self }) }]
  const bad: string[] = []
  for (const spec of (opt.workers ?? []).flatMap(w => w.split(',')).filter(Boolean)) {
    const r = resolve(spec)
    if (typeof r === 'string') bad.push(r); else want.push({ ...r, role: 'worker', nonce: enroll('worker', r) })
  }
  console.log('run: ' + run + '\ndir: ' + base + '\nboard: ' + base + '/board.md')
  const ok = await acks(want)
  for (const b of bad) console.log(b)
  process.exit(ok && !bad.length ? 0 : 3)
}

if (cmd === 'add') {
  needRun()
  const want: { name: string; sid: string; role: string; nonce: string }[] = []; const bad: string[] = []
  for (const spec of rest) { const r = resolve(spec); if (typeof r === 'string') bad.push(r); else want.push({ ...r, role: 'worker', nonce: enroll('worker', r) }) }
  if (!want.length && !bad.length) die('usage: fleet add <run> <name|name=sid>...')
  const ok = await acks(want)
  for (const b of bad) console.log(b)
  process.exit(ok && !bad.length ? 0 : 3)
}

if (cmd === 'steer') {
  needRun()
  const [target, ...words] = rest
  const text = words.length === 1 && words[0] === '-' ? await Bun.stdin.text() : words.join(' ')
  const names = members().filter(s => s.role === 'worker').map(s => s.name)
  if (!target || !text.trim()) die('usage: fleet steer <run> <name|all> <text...|->')
  if (target !== 'all' && !names.includes(target!)) die('没有这个工人：' + target + '。现有：' + (names.join('、') || '无'))
  if (target === 'all' && !names.length) die('这个 run 里还没有工人')
  const ids = readdirSync(base + '/steer').map(f => Number(steerOf(f)?.id ?? 0))
  const id = String(Math.max(0, ...ids) + 1).padStart(3, '0')
  writeFileSync(base + '/steer/' + id + '.' + target + '.md', text.trim() + '\n')
  console.log('steer ' + id + ' → ' + target + '（5 秒内发出；回执看 fleet status ' + run + '）')
  process.exit(0)
}

if (cmd === 'status') {
  const cfg = needRun()
  const boardText = read(base + '/board.md')
  const { gates, errors } = parseGates(boardText)
  const now = Date.now()
  for (const s of members()) {
    const what = s.state === 'working' ? '在干活' + (s.tool ? '（' + s.tool.name + ' 自 ' + hms(s.tool.since) + '：' + s.tool.detail + '）' : '') : '空闲' + (s.turnEndedAt ? '（' + hms(s.turnEndedAt) + ' 结束）' : '')
    console.log(s.name.padEnd(16) + s.role.padEnd(8) + what + '  ' + Math.round((now - s.activeAt) / 1000) + ' 秒前有动静  steer 回执：' + (s.steers.join(',') || '无'))
  }
  const steerFiles = existsSync(base + '/steer') ? readdirSync(base + '/steer') : []
  const unsent = steerFiles.filter(f => steerOf(f) && !steerFiles.includes(f + '.sent'))
  console.log('心跳 ' + cfg.heartbeatSec + ' 秒，卡住阈值 ' + cfg.stallSec + ' 秒，信号：' + (cfg.probes.map(p => p.name).join('、') || '无'))
  console.log('拦截规则 ' + gates.length + ' 条' + (errors.length ? '，无效 ' + errors.length + ' 条：' + errors.join('；') : '') + (unsent.length ? '；未发出的 steer：' + unsent.join(',') : ''))
  process.exit(errors.length ? 3 : 0)
}

if (cmd === 'close') {
  needRun()
  const md = dir + '/members'
  for (const f of existsSync(md) ? readdirSync(md) : []) if (parse<Member>(read(md + '/' + f))?.run === run) rmSync(md + '/' + f)
  mkdirSync(dir + '/closed', { recursive: true })
  const to = dir + '/closed/' + run + '-' + new Date().toISOString().replace(/[:.]/g, '').slice(0, 15)
  renameSync(base, to)
  console.log('closed: ' + to)
  process.exit(0)
}

die('usage: fleet open|add|steer|status|close <run> ...')
