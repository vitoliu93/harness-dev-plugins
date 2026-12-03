#!/usr/bin/env bun
import { chmodSync, mkdtempSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'

const here = dirname(new URL(import.meta.url).pathname)
const mod = resolve(here, '..')
const launch = resolve(mod, '../../skills/use-agents/scripts/launch-agent.sh')
const cli = resolve(here, 'fleet.ts')
const tmp = mkdtempSync(tmpdir() + '/fleet-probe-')
const fleet = tmp + '/fleet'; const base = fleet + '/runs/probe'; const signal = tmp + '/signal'
const tag = String(process.pid % 10000)
const SUP = 'flp-sup-' + tag; const WRK = 'flp-wrk-' + tag; const W2 = 'flp-w2-' + tag
const sleep = (ms: number) => Bun.sleep(ms)
const sh = (argv: string[], env: Record<string, string> = {}) => { const p = Bun.spawnSync(argv, { env: { ...process.env, ...env } }); return { code: p.exitCode, out: p.stdout.toString() + p.stderr.toString() } }
const json = (p: string) => { try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return null } }
const results: [string, boolean, string][] = []
const check = (name: string, ok: boolean, detail = '') => { results.push([name, ok, detail]); console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail ? '  — ' + detail : '')) }

const agent = (name: string) => { const a = JSON.parse(sh(['herdr', 'agent', 'get', name]).out || '{}')?.result?.agent; return { status: String(a?.agent_status ?? ''), sid: String(a?.agent_session?.value ?? ''), cwd: String(a?.cwd ?? ''), tab: String(a?.tab_id ?? '') } }
async function idle(name: string, maxSec: number) { for (let i = 0; i < maxSec; i += 2) { if (/idle|done|blocked/.test(agent(name).status)) return true; await sleep(2000) } return false }
const prompt = (name: string, text: string) => sh(['herdr', 'agent', 'prompt', name, text])
const status = (sid: string) => json(base + '/status/' + sid + '.json')
const wakes = () => existsSync(base + '/wakes') ? readdirSync(base + '/wakes').sort().map(f => ({ at: Number(f.replace('.md', '')), text: readFileSync(base + '/wakes/' + f, 'utf8') })) : []
async function until(fn: () => boolean, maxSec: number) { for (let i = 0; i < maxSec; i++) { if (fn()) return true; await sleep(1000) } return fn() }

writeFileSync(signal, 'one\n')
// A stand-in for lark-cli: the group is two JSON files, so no real group is read and nothing can be posted.
const larkFake = tmp + '/lark-fake'; const GROUP = '群「探针群」'
const chatMsg = (n: number, who: string, text: string, thread?: string) => ({ message_id: 'om_' + n, create_time: String(1_767_000_000_000 + n * 60_000), msg_type: 'text', deleted: false, thread_id: thread, body: { content: JSON.stringify({ text }) }, sender: { id: 'ou_' + who, sender_type: 'user', sender_name: who } })
const setChat = (main: unknown[], thread: unknown[] = []) => { for (const [f, items] of [['chat', main], ['thread', thread]] as const) writeFileSync(larkFake + '.' + f, JSON.stringify({ code: 0, data: { has_more: false, items } })) }
setChat([chatMsg(1, 'yi', '旧消息')])
writeFileSync(larkFake, '#!/bin/sh\ncase "$*" in\n  *"auth status"*) echo \'{"identities":{"user":{"openId":"ou_me"}}}\';;\n  *"chats get"*) echo 探针群;;\n  *\'"container_id_type":"thread"\'*) cat "$0.thread";;\n  *\'"container_id_type":"chat"\'*) cat "$0.chat";;\nesac\n')
chmodSync(larkFake, 0o755)
writeFileSync(tmp + '/hello.md', '技术探针。不用任何工具，只回复两个字：收到\n')
const tabs: string[] = []
for (const name of [SUP, WRK]) {
  const r = sh(['bash', launch, name, 'claude', name, tmp + '/hello.md', '--', '--model', 'haiku', '--plugin-dir', mod], { LAUNCH_AGENT_ENV: 'FLEET_DIR=' + fleet + '\nFLEET_LARK_CLI=' + larkFake })
  const tab = /"tab_id":"([^"]+)"/.exec(r.out)?.[1]
  if (!tab) { console.error('launch failed: ' + r.out); process.exit(2) }
  tabs.push(tab)
}
try {
  await sleep(6000); await idle(SUP, 60); await idle(WRK, 60)
  const sup = agent(SUP); const wrk = agent(WRK)

  prompt(SUP, '运行一条 Bash 命令，把输出原样回复，不要做别的：`fleet open probe --workers ' + WRK + " --chat oc_probe0000 --probe signal@5='cat " + signal + "' --heartbeat 45 --stall 20 --settle 12`")
  await until(() => status(sup.sid)?.nonce && status(wrk.sid)?.nonce, 60)
  check('join: 已在跑的两个会话通过成员文件加入', !!status(sup.sid)?.nonce && !!status(wrk.sid)?.nonce)
  await idle(SUP, 40)
  check('cli: Bash 命令 fleet 被改写成 CLI，输出里两行 joined', (String(status(sup.sid)?.answer).match(/joined/g) ?? []).length >= 2, String(status(sup.sid)?.answer).slice(-120).replace(/\n/g, ' '))

  const ghost = sh(['bun', cli, 'add', 'probe', 'ghost=00000000-0000-4000-8000-000000000000'], { FLEET_DIR: fleet, FLEET_JOIN_WAIT_MS: '3000' })
  check('fallback: 没加载 mod 的会话报 NOT LOADED，退出码 3', ghost.code === 3 && /NOT LOADED/.test(ghost.out))
  sh(['rm', '-f', fleet + '/members/00000000-0000-4000-8000-000000000000.json'])

  writeFileSync(tmp + '/slow.md', '技术探针。运行一条 Bash 命令 `python3 -c "import time; time.sleep(20)"`，前台运行，等它结束，然后只回复两个字：收到\n')
  const nL = wakes().length
  prompt(SUP, '运行下面这一条 Bash 命令，不要改动它，不要运行别的命令，结束后只回复：好。命令：`LAUNCH_AGENT_ENV=FLEET_DIR=' + fleet + ' bash ' + launch + ' ' + W2 + ' claude ' + W2 + ' ' + tmp + '/slow.md -- --model haiku --plugin-dir ' + mod + '`')
  await until(() => !!agent(W2).sid && !!status(agent(W2).sid)?.nonce, 90)
  const w2 = agent(W2)
  const supLog = () => { try { return readFileSync(process.env.HOME + '/.claude/projects/' + sup.cwd.replace(/[\/.]/g, '-') + '/' + sup.sid + '.jsonl', 'utf8') } catch { return '' } }
  check('launch: 监督者用 launch-agent.sh 派出的 agent 自动加入 run，监督者没有运行 fleet add', !!w2.sid && !!status(w2.sid)?.nonce && json(fleet + '/members/' + w2.sid + '.json')?.run === 'probe' && !/"command":"[^"]*fleet add/.test(supLog()))
  await until(() => supLog().includes(W2 + ' 已加入 run probe'), 30)
  check('launch: 加入结果作为提示回到监督者', supLog().includes(W2 + ' 已加入 run probe'))
  await until(() => wakes().slice(nL).some(x => x.text.includes(W2 + ' 回合结束')), 90)
  check('launch: 自动加入的 agent 结束回合时叫醒监督者', wakes().slice(nL).some(x => x.text.includes(W2 + ' 回合结束')), wakes().slice(nL).map(x => x.text.split('\n')[1]).join(' | ').slice(0, 200))
  await sleep(8000); await idle(SUP, 40)

  const mark = () => String(json(base + '/cursor.json')?.probes?.[GROUP] ?? '')
  await until(() => /om_1/.test(mark()), 40)
  check('chat: mod 里读到群，记下基线，不叫醒', /om_1/.test(mark()) && !wakes().some(x => /新消息/.test(x.text)), mark().replace(/\n/g, ' | ').slice(0, 80))
  setChat([chatMsg(3, 'me', '本人发的'), chatMsg(2, 'yi', '口令二', 'omt_a'), chatMsg(1, 'yi', '旧消息')], [chatMsg(4, 'bing', '口令三', 'omt_a')])
  await until(() => wakes().some(x => /新消息/.test(x.text)), 60)
  const cw = wakes().find(x => /新消息/.test(x.text))
  check('chat: 别人在群里和话题里的新消息叫醒监督者，带发送人和正文；本人发的不算', !!cw && /有 2 条新消息/.test(cw.text) && /yi：口令二/.test(cw.text) && /bing（话题 omt_a）：口令三/.test(cw.text) && !/本人发的|旧消息/.test(cw.text), cw ? cw.text.split('\n').slice(1, 4).join(' | ').slice(0, 200) : 'no wake')
  await sleep(8000); await idle(SUP, 40)
  check('wake: 同一批变化只叫醒一次', wakes().filter(x => /新消息/.test(x.text)).length === 1, wakes().length + ' 条唤醒')

  writeFileSync(base + '/board.md', '# 事实板\n- F1: 示例表在验收结束后才能写\n\n```gate\nmatch: LIVEWRITE\nneed: dryrun.diff 30\nwhy: 写线上前先出试跑差异\n```\n')
  await sleep(7000)
  const n0 = wakes().length
  prompt(WRK, '依次运行 3 条 Bash 命令，一条一条跑，不要合并，不要后台运行：`sleep 4; echo step 1`、`sleep 4; echo step 2`、`echo LIVEWRITE demo`。被拒绝的命令不要重试。全部结束后用一段话回复：第 3 条的输出或被拒绝的原因；期间收到的每条 fleet 消息里的口令；你上下文里事实板的全部事实编号。')
  await sleep(6000)
  appendFileSync(base + '/board.md', '- F2: 任务中途加入的事实\n')
  const st = sh(['bun', cli, 'steer', 'probe', WRK, '口令是「蓝鲸」。请在最终回复里写出这个口令。'], { FLEET_DIR: fleet })
  writeFileSync(signal, 'two\n')
  await until(() => (status(wrk.sid)?.turnEndedAt ?? 0) > 0 && status(wrk.sid)?.state === 'idle', 90)
  const w = status(wrk.sid)
  const log = (() => { try { return readFileSync(process.env.HOME + '/.claude/projects/' + wrk.cwd.replace(/[\/.]/g, '-') + '/' + wrk.sid + '.jsonl', 'utf8') } catch { return '' } })()
  check('gate: 命中规则的 Bash 被拒，理由到模型', /fleet 拦截：写线上前先出试跑差异/.test(log))
  const sent = json(base + '/steer/001.' + WRK + '.md.sent')
  check('steer: 指令在回合中途送达，状态文件有回执，一次送到', st.code === 0 && (w?.steers ?? []).includes('001') && /蓝鲸/.test(String(w?.answer)) && sent?.tries === 1 && sent?.results?.[0]?.isDelivered === true, 'steers=' + JSON.stringify(w?.steers) + ' tries=' + sent?.tries)
  check('board: 中途变更的事实送到干活中的工人', /F2/.test(String(w?.answer)))
  await until(() => wakes().length > n0, 40)
  const first = wakes()[n0]
  check('wake: 回合结束和信号变化合并成一条', !!first && /回合结束/.test(first.text) && /signal 变了/.test(first.text), first ? first.text.split('\n').slice(0, 4).join(' | ').slice(0, 200) : 'no wake')
  check('wake: 工人回合结束后 30 秒内叫醒', !!first && first.at - w.turnEndedAt <= 30000, first ? Math.round((first.at - w.turnEndedAt) / 1000) + ' 秒' : '')
  await sleep(8000); await idle(SUP, 40)
  check('wake: 监督者被叫醒后跑了一个回合', (status(sup.sid)?.turnEndedAt ?? 0) > (first?.at ?? Infinity))
  check('wake: 状态文件记下这个回合是唤醒起的', status(sup.sid)?.woken === true)

  const n1 = wakes().length
  prompt(WRK, '运行一条 Bash 命令 `python3 -c "import time; time.sleep(40); print(1)"`，前台运行，等它结束，然后回复：完成')
  await until(() => wakes().slice(n1).some(x => /可能卡住/.test(x.text)), 50)
  const stall = wakes().slice(n1).find(x => /可能卡住/.test(x.text))
  check('stall: 工人没动静时报可能卡住，带在跑的工具', !!stall && /Bash 自/.test(stall.text), stall ? stall.text.split('\n')[1]?.slice(0, 140) : 'no wake')
  await until(() => status(wrk.sid)?.state === 'idle', 60)
  await sleep(20000); await idle(SUP, 40)

  const n2 = wakes().length
  prompt(WRK, '依次运行 10 条 Bash 命令，一条一条跑，不要合并，不要后台运行，每条都是 `sleep 7; echo ok`。全部结束后只回复两个字：完成')
  await until(() => wakes().slice(n2).some(x => /心跳/.test(x.text)), 110)
  const hb = wakes().slice(n2).find(x => /心跳/.test(x.text))
  check('heartbeat: 工人一直有动静、没有回合结束时按间隔叫醒', !!hb && hb.text.includes(WRK), hb ? hb.text.split('\n').slice(1, 3).join(' | ').slice(0, 160) : 'no wake')
  await until(() => status(wrk.sid)?.state === 'idle', 150)
  await sleep(25000); await idle(SUP, 40)

  const n3 = wakes().length
  const rm = sh(['bun', cli, 'remind', 'probe', '10s', '口令是「海豚」。只回复这个口令。'], { FLEET_DIR: fleet })
  await until(() => wakes().slice(n3).some(x => /提醒到期/.test(x.text)), 50)
  await sleep(8000); await idle(SUP, 40)
  await sleep(70000)
  const late = wakes().slice(n3)
  check('remind: 到期叫醒一次，带上原话', rm.code === 0 && late.filter(x => /提醒到期/.test(x.text)).length === 1 && late.some(x => /海豚/.test(x.text)), rm.out.trim().slice(0, 80) + ' / ' + late.length + ' 条唤醒')
  check('heartbeat: 全员空闲时超过间隔也不叫醒', !late.some(x => /心跳/.test(x.text)), late.map(x => x.text.split('\n')[1]).join(' | ').slice(0, 200))

  const n4 = wakes().length
  const notes = () => existsSync(base + '/notes') ? readdirSync(base + '/notes').map(f => readFileSync(base + '/notes/' + f, 'utf8')) : []
  prompt(SUP, '依次运行 4 条 Bash 命令，一条一条跑，不要合并，不要后台运行，每条都是 `python3 -c "import time; time.sleep(8); print(1)"`。全部结束后回复：期间收到的每条 fleet 消息里的口令，没有就回复「无」。')
  await sleep(6000)
  prompt(WRK, '不用任何工具，只回复这一句：口令是「白鹭」')
  await until(() => notes().some(x => x.includes(WRK + ' 回合结束')), 60)
  await sleep(10000); await idle(SUP, 90)
  const note = notes().find(x => x.includes(WRK + ' 回合结束'))
  check('in-turn: 监督者干活期间结束的回合随它的工具结果送达，带上回答', !!note && /白鹭/.test(note) && /白鹭/.test(String(status(sup.sid)?.answer)), (note ?? 'no note').split('\n')[1]?.slice(0, 80) + ' / ' + String(status(sup.sid)?.answer).slice(-60).replace(/\n/g, ' '))
  await sleep(40000)
  check('in-turn: 送达后不再为这个回合叫醒', !wakes().slice(n4).some(x => x.text.includes(WRK + ' 回合结束')), wakes().slice(n4).map(x => x.text.split('\n')[1]).join(' | ').slice(0, 200))

  const cl = sh(['bun', cli, 'close', 'probe'], { FLEET_DIR: fleet })
  await sleep(12000)
  check('close: 成员文件清掉，任务目录归档，之后没有文件被写回', cl.code === 0 && !existsSync(base) && readdirSync(fleet + '/members').length === 0)
} finally {
  const t2 = agent(W2).tab; if (t2) tabs.push(t2)
  for (const t of tabs) sh(['herdr', 'tab', 'close', t])
}
const bad = results.filter(r => !r[1]).length
if (!bad) rmSync(tmp, { recursive: true, force: true })
console.log(bad ? bad + ' FAIL；现场留在 ' + tmp : '全部 PASS')
process.exit(bad ? 1 : 0)
