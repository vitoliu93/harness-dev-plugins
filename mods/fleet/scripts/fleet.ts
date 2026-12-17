#!/usr/bin/env bun
/**
 * fleet CLI. Inside a Claude session that loaded the fleet mod, run it as the Bash command `fleet <args>`:
 * the mod defines `fleet` as a shell function that runs this script with the caller's session id in FLEET_SELF.
 *   fleet open <run> [--workers a,b=<sid>] [--chat <chat_id>]... [--ref <repo>[:<ref>]] [--probe <name>[@<sec>]=<shell>]... [--heartbeat 900] [--stall 180] [--settle 20]
 *     --ref watches a git ref every 15 s; --probe runs a shell command (every 30 s unless @<sec>) and a change in its stdout is a signal.
 *   fleet add <run> <name|name=sid>...
 *   fleet steer <run> <name|all> <text...|->
 *   fleet remind <run> <30m|2h|HH:MM> <text...|->   one wake at that time; fleet remind <run> drop <id|all> cancels
 *   fleet status <run>
 *   fleet close <run>
 *   fleet help
 * Exit 0 ok; 2 usage or a name that cannot be resolved (nothing is written); 3 a member did not join
 * (its session has no fleet mod), or status found an invalid gate rule.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { clock, dueAt, fleetDir, hms, memberFile, parse, parseGates, runDir, statusFile, steerOf, type Cursor, type Member, type Remind, type Run, type Status } from '../hooks/core.ts'

const [cmd, run, ...rest] = process.argv.slice(2)
const F3 = '`'.repeat(3)
const GUIDE = "fleet: runtime for supervising Claude Code agents. This guide printing means the fleet mod is loaded in this session.\n\nfleet open <run> --workers <agent>[,<agent>] [--chat <chat_id>] [--ref <repo>[:<ref>]] [--probe '<name>[@<sec>]=<shell>'] [--heartbeat 900] [--stall 180]\n  Starts a run with this session as supervisor. <agent> is a Herdr agent name, or <name>=<session id>.\n  A member shown as NOT LOADED has no fleet mod (Codex, or a Claude session started without it):\n  watch that one with wait-result.sh and steer it with herdr agent prompt.\n  Do not arm a sentinel for joined members. The mod starts your turn with one \"[fleet <run>]\" message when\n  a member ends a turn, a watched group, ref or probe changes, a working member is quiet past --stall,\n  or --heartbeat seconds pass with no turn ending while a member works. Changes that land close together arrive in one message.\n  A member's turn that ends while your own turn runs comes behind your next tool result as a \"[fleet <run>]\" note,\n  with no new message for it: handle it in the turn you are in.\n  With every member idle and no signal changing, nothing wakes you. That is the normal state of a run that waits on\n  people, and it costs no tokens.\n  The message quotes each member's last answer. Check it against primary evidence before you act.\n  --chat <chat_id> watches a Lark group through lark-cli as the user: a message from someone else wakes you with\n  its sender, text and message id, also a reply in a thread rooted in the newest 50 messages. Messages sent as that\n  user, yours and the user's own, do not wake you. Read the group for the full thread before you answer. For another channel, give open a --probe whose output changes when\n  a message arrives. A signal that cannot be read for 2 minutes is reported in a wake and in fleet status.\n  On a heartbeat message, check milestone progress. Watch every other channel with a --probe: no heartbeat comes while\n  the members are idle.\n  --ref reads the ref in that local clone: it changes on a commit or fetch there, not on a push from elsewhere.\n  For a remote branch use --probe 'main@30=git -C <repo> ls-remote origin main'.\nfleet add <run> <agent>...        Add agents started some other way. An agent you start with launch-agent.sh through Herdr joins\n  your run by itself (a headless one cannot): the note after the launch says whether it joined. For one that did not, use wait-result.sh.\nfleet steer <run> <agent|all> '<text>'\n  Reaches a working member inside its running turn. A steer is a message from another session, not from the\n  user: send an instruction that needs the user's authority with herdr agent prompt.\nfleet remind <run> <30m|2h|HH:MM> '<what to do then>'\n  Wakes you once at that time with your text. Use it for what depends on time and not on a signal: a nudge when a\n  thread got no reply, a look at a group tomorrow morning, a budget on a milestone. Do not shorten --heartbeat for that.\n  When the reply comes first, cancel with fleet remind <run> drop <id|all>.\nfleet status <run>                Members, last activity, steer receipts, gate rules and their errors.\nfleet close <run>                 Members leave; the run directory moves to closed/.\n\nBoard: the file \"open\" prints. Only the supervisor writes it. Put there what every member must hold: freezes,\nowners of live resources, the current ref, settled decisions. Members get it when they join, when it changes,\nand after a compaction.\n\nGate: a rule in the board denies a member's matching Bash command and gives it the reason.\n  " + F3 + "gate\n  match: <regex on the command>\n  owner: <agent that may run it>\n  need: <file> 30\n  why: <one line the denied agent reads>\n  " + F3 + "\n  owner and need are optional. need is a file changed in the last N minutes (a dry-run diff); a relative path is\n  inside the run directory. A rule with only match and why is a freeze. A blank line starts the next rule.\n  After you edit rules, run fleet status: it prints how many rules parsed and which are invalid.\n"
const dir = fleetDir(process.env.HOME, process.env.FLEET_DIR, process.env.CCOBS_DIR)
const die = (msg: string, code = 2): never => { console.error(msg); process.exit(code) }
if (!cmd || cmd === 'help') { console.log(GUIDE); process.exit(0) }
if (!run || !/^\w[\w.-]*$/.test(run)) die('usage: fleet open|add|steer|remind|status|close <run> ...（run 以字母或数字开头，只用字母、数字、点、下划线、连字符）')
const base = runDir(dir, run!)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const WAIT_MS = Number(process.env.FLEET_JOIN_WAIT_MS ?? 25000)

function flags(args: string[], known: string[]) {
  const opt: Record<string, string[]> = {}
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    if (!a.startsWith('--') || !known.includes(a.slice(2))) die('不认识的参数：' + a + '。可用：' + known.map(k => '--' + k).join(' '))
    ;(opt[a.slice(2)] ??= []).push(args[++i] ?? '')
  }
  return opt
}

const NAME = /^[\w-]+$/
function resolve(spec: string): { name: string; sid: string } | string {
  const eq = spec.indexOf('=')
  const name = eq > 0 ? spec.slice(0, eq) : UUID.test(spec) ? spec.slice(0, 8) : spec
  if (!NAME.test(name) || name === 'all') return spec + '：成员名只用字母、数字、下划线、连字符，且不能叫 all'
  if (eq > 0) { const sid = spec.slice(eq + 1); return UUID.test(sid) ? { name, sid } : spec + '：等号后面不是会话 id' }
  if (UUID.test(spec)) return { name, sid: spec }
  let out = ''
  try { out = Bun.spawnSync(['herdr', 'agent', 'get', spec]).stdout.toString() } catch { return spec + '：这台机器上没有 herdr。改用 <名字>=<会话 id>' }
  const a = parse<any>(out)?.result?.agent
  if (!a) return spec + '：herdr 里没有这个 agent'
  if (a.agent !== 'claude' || !a.agent_session?.value) return spec + '：不是 Claude 会话，fleet mod 管不到。对它用 wait-result.sh 和 herdr agent prompt'
  return { name: spec, sid: String(a.agent_session.value) }
}

function resolveAll(specs: string[]): { name: string; sid: string }[] {
  const got = specs.map(resolve)
  const bad = got.filter((g): g is string => typeof g === 'string')
  if (bad.length) die(bad.join('\n') + '\n没有写入任何文件。')
  return got as { name: string; sid: string }[]
}

function enroll(role: Member['role'], who: { name: string; sid: string }): string {
  const nonce = Math.random().toString(36).slice(2, 10)
  mkdirSync(dir + '/members', { recursive: true })
  const was = parse<Member>(read(memberFile(dir, who.sid)))
  if (was && was.run !== run) console.log(who.name + ' 原来在 run ' + was.run + '，现在转到 ' + run)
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

function spawn(argv: string[]): { code: number | null; out: string } {
  try { const p = Bun.spawnSync(argv); return { code: p.exitCode, out: p.stdout.toString() + p.stderr.toString() } } catch (e) { return { code: 127, out: String(e) } }
}
function read(path: string): string { try { return readFileSync(path, 'utf8') } catch { return '' } }
function members(): Status[] {
  const d = base + '/status'
  return existsSync(d) ? readdirSync(d).filter(f => f.endsWith('.json')).map(f => parse<Status>(read(d + '/' + f))).filter((s): s is Status => !!s) : []
}
const needRun = () => parse<Run>(read(base + '/run.json')) ?? die('没有这个 run：' + run + '。先运行 fleet open')

if (cmd === 'open') {
  const self = process.env.FLEET_SELF || die('没有 FLEET_SELF：要在加载了 fleet mod 的 Claude 会话里，用 Bash 命令 `fleet open ...` 运行')
  const opt = flags(rest, ['workers', 'chat', 'ref', 'probe', 'heartbeat', 'stall', 'settle'])
  const workers = resolveAll((opt.workers ?? []).flatMap(w => w.split(',')).filter(Boolean))
  const probes: Run['probes'] = []
  const chats = (opt.chat ?? []).flatMap(c => c.split(',')).filter(Boolean)
  if (chats.length) {
    const lark = process.env.FLEET_LARK_CLI || 'lark-cli'
    const who = parse<{ identities?: { user?: { openId?: string } } }>(spawn([lark, 'auth', 'status']).out)?.identities?.user?.openId
      ?? die('--chat 要用 ' + lark + ' 的用户身份读群：先运行 lark-cli auth login')
    for (const c of chats) {
      if (!/^oc_\w+$/.test(c)) die('--chat 后面是飞书群 id（oc_ 开头）：' + c)
      const argv = ['/usr/bin/env', 'PATH=' + (process.env.PATH ?? ''), process.execPath, import.meta.dir + '/chat-probe.ts', c, who, lark]
      const t = spawn(argv)
      if (t.code !== 0) die('读不到群 ' + c + '：' + t.out.trim())
      const got = spawn([lark, 'im', 'chats', 'get', '--as', 'user', '--params', JSON.stringify({ chat_id: c }), '-q', '.data.name'])
      const label = got.code === 0 && /^[^\n{]+$/.test(got.out.trim()) ? got.out.trim() : c.slice(-6)
      const name = '群「' + label + '」'
      probes.push({ name: probes.some(p => p.name === name) ? name + ' ' + c.slice(-4) : name, argv, everySec: 15, feed: true })
    }
  }
  for (const r of opt.ref ?? []) {
    const i = r.lastIndexOf(':'); const repo = i > 0 ? r.slice(0, i) : r; const ref = i > 0 ? r.slice(i + 1) : 'origin/main'
    const many = (opt.ref ?? []).length > 1
    probes.push({ name: many ? repo.replace(/\/+$/, '').split('/').pop() + ' ' + ref : ref, argv: ['git', '-C', repo, 'rev-parse', '--short', ref], everySec: 15 })
  }
  for (const p of opt.probe ?? []) {
    const m = /^([^=@]+)(?:@(\d+))?=([\s\S]+)$/.exec(p) ?? die('--probe 的写法是 <名字>[@<秒>]=<shell 命令>')
    probes.push({ name: m[1]!, argv: ['sh', '-c', m[3]!], everySec: Math.max(5, Number(m[2] ?? 30)) })
  }
  const num = (k: string, d: number) => { const v = Number(opt[k]?.[0] ?? d); return Number.isFinite(v) && v > 0 ? v : d }
  for (const sub of ['status', 'steer', 'wakes', 'remind']) mkdirSync(base + '/' + sub, { recursive: true })
  const cfg: Run = { run: run!, sup: self, heartbeatSec: num('heartbeat', 900), stallSec: num('stall', 180), settleSec: num('settle', 20), probes }
  writeFileSync(base + '/run.json', JSON.stringify(cfg, null, 2))
  if (!existsSync(base + '/board.md')) writeFileSync(base + '/board.md', '# 事实板：' + run + '\n\n')
  const want = [{ name: 'supervisor', sid: self, role: 'sup', nonce: enroll('sup', { name: 'supervisor', sid: self }) }]
  for (const w of workers) want.push({ ...w, role: 'worker', nonce: enroll('worker', w) })
  console.log('run: ' + run + '\ndir: ' + base + '\nboard: ' + base + '/board.md')
  process.exit(await acks(want) ? 0 : 3)
}

if (cmd === 'add') {
  needRun()
  if (!rest.length) die('usage: fleet add <run> <name|name=sid>...')
  const want = resolveAll(rest).map(w => ({ ...w, role: 'worker', nonce: enroll('worker', w) }))
  process.exit(await acks(want) ? 0 : 3)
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

if (cmd === 'remind') {
  needRun()
  const rd = base + '/remind'
  mkdirSync(rd, { recursive: true })
  const fired = parse<Cursor>(read(base + '/cursor.json'))?.reminded ?? []
  const files = readdirSync(rd).filter(f => /^\d+\.json$/.test(f))
  const usage = 'usage: fleet remind <run> <30m|2h|HH:MM> <到点要做什么...|->  |  fleet remind <run> drop <id|all>'
  const [when, ...words] = rest
  if (when === 'drop') {
    const which = words[0] ?? die(usage)
    const hit = files.filter(f => which === 'all' ? !fired.includes(f.slice(0, -5)) : f === which + '.json')
    if (!hit.length) die(which === 'all' ? '没有待到期的提醒' : '没有这个提醒：' + which)
    for (const f of hit) rmSync(rd + '/' + f)
    console.log('已取消提醒：' + hit.map(f => f.slice(0, -5)).join(','))
    process.exit(0)
  }
  const text = words.length === 1 && words[0] === '-' ? await Bun.stdin.text() : words.join(' ')
  const now = Date.now()
  const due = when ? dueAt(when, now) : null
  if (!due || !text.trim()) die(usage)
  const id = String(Math.max(0, ...files.map(f => Number(f.slice(0, -5))), ...fired.map(Number)) + 1).padStart(3, '0')
  writeFileSync(rd + '/' + id + '.json', JSON.stringify({ id, due: due!, setAt: now, text: text.trim() } satisfies Remind))
  console.log('提醒 ' + id + '：' + clock(due!, now) + ' 叫醒监督者一次。在那之前事情办完了，运行 fleet remind ' + run + ' drop ' + id)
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
  const failed = steerFiles.filter(f => f.endsWith('.sent')).filter(f => { const r = parse<{ results: { isDelivered: boolean }[] }>(read(base + '/steer/' + f))?.results ?? []; return !r.length || r.some(x => !x.isDelivered) })
  if (failed.length) console.log('没送到的 steer：' + failed.map(f => f.replace('.md.sent', '')).join(',') + '（试了 3 次；重发一条，或改用 herdr agent prompt）')
  const down = Object.entries(members().find(s => s.sid === cfg.sup)?.down ?? {})
  if (down.length) console.log('读不到的信号：' + down.map(([n, d]) => n + '（' + hms(d.since) + ' 起：' + d.err + '）').join('；'))
  const fired = parse<Cursor>(read(base + '/cursor.json'))?.reminded ?? []
  const waiting = (existsSync(base + '/remind') ? readdirSync(base + '/remind') : []).map(f => parse<Remind>(read(base + '/remind/' + f))).filter((r): r is Remind => !!r && !fired.includes(r.id)).sort((a, b) => a.due - b.due)
  if (waiting.length) console.log('待到期提醒：' + waiting.map(r => r.id + ' ' + clock(r.due, now) + ' ' + r.text.replace(/\s+/g, ' ').slice(0, 60)).join('；'))
  console.log('心跳 ' + cfg.heartbeatSec + ' 秒（有工人在干活才发），卡住阈值 ' + cfg.stallSec + ' 秒，信号：' + (cfg.probes.map(p => p.name).join('、') || '无'))
  console.log('拦截规则 ' + gates.length + ' 条' + (errors.length ? '，无效 ' + errors.length + ' 条：' + errors.join('；') : '') + (unsent.length ? '；未发出的 steer：' + unsent.map(f => f + (steerFiles.includes(f + '.try') ? '（没送到，重试中）' : '')).join(',') : ''))
  process.exit(errors.length ? 3 : 0)
}

if (cmd === 'close') {
  needRun()
  const md = dir + '/members'
  for (const f of existsSync(md) ? readdirSync(md) : []) if (parse<Member>(read(md + '/' + f))?.run === run) rmSync(md + '/' + f)
  mkdirSync(dir + '/closed', { recursive: true })
  const steerFiles = existsSync(base + '/steer') ? readdirSync(base + '/steer') : []
  const unsent = steerFiles.filter(f => steerOf(f) && !steerFiles.includes(f + '.sent'))
  if (unsent.length) console.log('关闭时还有没发出的 steer：' + unsent.join(','))
  const to = dir + '/closed/' + run + '-' + new Date().toISOString().replace(/[:.]/g, '')
  renameSync(base, to)
  console.log('closed: ' + to)
  process.exit(0)
}

die('usage: fleet open|add|steer|remind|status|close <run> ...')
