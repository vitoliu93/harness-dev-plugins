import type { Register } from 'claude-code'
import * as core from './core.js'

type Mem = {
  dir: string; sid: string; ticks: number; ticking: boolean
  member: core.Member | null; status: core.Status | null; dirty: boolean
  busy: boolean; flying: Map<string, core.Flying>
  pendingSince: number; submitting: boolean; news: boolean; told: Record<string, { from: number | null; to: number }>; probeOut: Record<string, string>; probing: Set<string>; compacting: boolean
  gates: { mtime: number; list: core.Gate[] }
  entering: Promise<core.Member | null> | null
}

async function readJson<T>($: any, path: string): Promise<T | null> {
  if (!(await $.fs.exists(path))) return null
  return core.parse<T>(await $.fs.read(path))
}

async function flush($: any, mem: Mem) {
  if (!mem.member || !mem.status) return
  mem.dirty = false
  await $.fs.write(core.statusFile(mem.dir, mem.member.run, mem.sid), JSON.stringify(mem.status))
}

async function join($: any, mem: Mem, m: core.Member) {
  const now = await $.clock.now()
  const old = await readJson<core.Status>($, core.statusFile(mem.dir, m.run, mem.sid))
  mem.member = m
  mem.status = old ? { ...old, name: m.name, role: m.role, nonce: m.nonce, state: mem.busy ? 'working' : old.state } : core.newStatus(mem.sid, m, now, mem.busy)
  mem.gates = { mtime: -1, list: [] }
  mem.probeOut = {}
  await flush($, mem)
}

async function board($: any, mem: Mem, force: boolean) {
  if (!mem.member || !mem.status) return
  if (mem.member.role !== 'worker' && !force) return
  if (mem.compacting && !force) return
  const file = core.runDir(mem.dir, mem.member.run) + '/board.md'
  if (!(await $.fs.exists(file))) return
  const text = String(await $.fs.read(file))
  const h = core.hash(text)
  if (!text.trim() || (!force && h === mem.status.board)) return
  await $.session.append({ message: { type: 'user', content: [{ type: 'text', text: core.boardNote(mem.member.run, file, text) }] } })
  mem.status.board = h
  await flush($, mem)
}

async function gate($: any, mem: Mem, command: string): Promise<string | null> {
  if (!mem.member) return null
  const steer = mem.member.role === 'sup' && /^\s*fleet\s+steer\s/.test(command)
  const probe = steer ? command.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "''") : command
  const base = core.runDir(mem.dir, mem.member.run)
  const file = base + '/board.md'
  if (!(await $.fs.exists(file))) return null
  const st = await $.fs.stat(file)
  if (st.mtimeMs !== mem.gates.mtime) mem.gates = { mtime: st.mtimeMs, list: core.parseGates(String(await $.fs.read(file))).gates }
  for (const g of mem.gates.list) {
    if (!g.match.test(probe)) continue
    let age: number | null = null
    if (g.need) {
      const p = g.need.path.startsWith('/') ? g.need.path : base + '/' + g.need.path
      if (await $.fs.exists(p)) age = ((await $.clock.now()) - (await $.fs.stat(p)).mtimeMs) / 60000
    }
    const why = core.gateVerdict(g, mem.member.name, age)
    if (why) return why
  }
  return null
}

async function statuses($: any, mem: Mem, run: string): Promise<core.Status[]> {
  const d = core.runDir(mem.dir, run) + '/status'
  if (!(await $.fs.exists(d))) return []
  const out: core.Status[] = []
  for (const f of await $.fs.list(d)) {
    if (!String(f.name).endsWith('.json')) continue
    const s = await readJson<core.Status>($, d + '/' + f.name)
    if (s && s.sid) out.push(s)
  }
  return out
}

// A steer that is not delivered is tried again, STEER_TRIES times in all. "<file>.try" holds the tries so far;
// "<file>.sent" is written once, when every target has it or the tries are used up.
async function steers($: any, mem: Mem, all: core.Status[]) {
  if (!mem.member || !mem.status) return
  const d = core.runDir(mem.dir, mem.member.run) + '/steer'
  if (!(await $.fs.exists(d))) return
  const names = new Set<string>((await $.fs.list(d)).map((f: any) => String(f.name)))
  const workers = all.filter(s => s.role === 'worker')
  const now = await $.clock.now()
  for (const file of [...names].sort()) {
    const st = core.steerOf(file)
    if (!st || names.has(file + '.sent')) continue
    const prev = names.has(file + '.try') ? await readJson<core.Sent>($, d + '/' + file + '.try') : null
    if (prev && now - prev.at < core.STEER_GAP_MS) continue
    const results = (prev?.results ?? []).filter(r => r.isDelivered)
    const done = new Set(results.map(r => r.name))
    const targets = (st.target === 'all' ? workers : workers.filter(s => s.name === st.target)).filter(t => !done.has(t.name))
    const text = core.steerNote(mem.member.run, st.id, String(await $.fs.read(d + '/' + file)))
    for (const t of targets) {
      try { const r = await $.session.send({ to: { sessionId: t.sid }, text }); results.push({ name: t.name, isDelivered: r?.isDelivered !== false, ...(r?.reason ? { error: String(r.reason).slice(0, 200) } : {}) }) }
      catch (err) { results.push({ name: t.name, isDelivered: false, error: String(err).slice(0, 200) }) }
    }
    const sent: core.Sent = { at: now, tries: (prev?.tries ?? 0) + 1, results }
    const ok = results.length > 0 && results.every(r => r.isDelivered)
    if (!ok && sent.tries < core.STEER_TRIES) { await $.fs.write(d + '/' + file + '.try', JSON.stringify(sent)); continue }
    await $.fs.write(d + '/' + file + '.sent', JSON.stringify(sent))
    if (ok) continue
    const bad = results.filter(r => !r.isDelivered)
    const tag = st.id + ' → ' + (bad.map(r => r.name).join('、') || st.target) + (bad[0]?.error ? '（' + core.oneLine(bad[0].error, 80) + '）' : bad.length ? '' : '（这个名字还没加入）')
    if (!mem.status.lost?.includes(tag)) { mem.status.lost = [...(mem.status.lost ?? []), tag].slice(-20); mem.dirty = true }
  }
}

async function reminders($: any, base: string): Promise<core.Remind[]> {
  const d = base + '/remind'
  if (!(await $.fs.exists(d))) return []
  const out: core.Remind[] = []
  for (const f of await $.fs.list(d)) {
    if (!String(f.name).endsWith('.json')) continue
    const r = await readJson<core.Remind>($, d + '/' + f.name)
    if (r && r.id && Number.isFinite(r.due)) out.push(r)
  }
  return out
}

// Runs beside the timer: a slow signal must not hold up steers, stall checks and wakes.
async function probe($: any, mem: Mem, p: core.Probe) {
  mem.probing.add(p.name)
  let r: any = null; let err = ''
  try { r = await $.process.run(p.argv, { timeoutMs: 8000 }) } catch (e) { err = String(e) } finally { mem.probing.delete(p.name) }
  if (r?.exitCode === 0) {
    mem.probeOut[p.name] = String(r.stdout).trim().slice(0, 4000)
    if (mem.status?.down?.[p.name]) { delete mem.status.down[p.name]; mem.dirty = true }
  } else if (mem.status) {
    const down = (mem.status.down ??= {})
    down[p.name] = { since: down[p.name]?.since ?? await $.clock.now(), err: core.oneLine(err || String(r?.stderr || r?.stdout || 'exit ' + r?.exitCode), 200) }
    mem.dirty = true
  }
}

async function watch($: any, mem: Mem, all: core.Status[]) {
  if (!mem.member) return
  const base = core.runDir(mem.dir, mem.member.run)
  const run = await readJson<core.Run>($, base + '/run.json')
  if (!run || run.sup !== mem.sid) return
  for (const p of run.probes ?? []) {
    const every = Math.max(1, Math.round((p.everySec * 1000) / core.TICK_MS))
    if (mem.probing.has(p.name)) continue
    if ((mem.probeOut[p.name] !== undefined || mem.status?.down?.[p.name]) && mem.ticks % every !== 0) continue
    void probe($, mem, p).catch(() => {})
  }
  for (const n of Object.keys(mem.status?.down ?? {})) if (!(run.probes ?? []).some(p => p.name === n)) { delete mem.status!.down![n]; mem.dirty = true }
  const now = await $.clock.now()
  const stored = await readJson<core.Cursor>($, base + '/cursor.json')
  const cursor = stored ?? core.emptyCursor(now)
  const reminds = await reminders($, base)
  const last = base + '/wakes/' + cursor.wokeAt + '.md'
  const lastWake = mem.status?.dropped && await $.fs.exists(last) ? String(await $.fs.read(last)) : ''
  const d = core.diff(run, all.map(s => s.sid === mem.sid && mem.status ? mem.status : s), mem.probeOut, cursor, now, { reminds, lastWake })
  mem.news = mem.busy && core.turnNews(all, cursor).events.length > 0
  if (!d.events.length) {
    mem.pendingSince = 0
    if (!stored || !core.sameCursor(cursor, d.next)) await $.fs.write(base + '/cursor.json', JSON.stringify(d.next))
    return
  }
  if (!mem.pendingSince) mem.pendingSince = now
  if (mem.busy || mem.submitting) return
  if (!d.heartbeat && now - mem.pendingSince < run.settleSec * 1000) return
  mem.submitting = true
  mem.pendingSince = 0
  void wake($, mem, base, core.digest(run, mem.dir, d.events, reminds.filter(r => !d.next.reminded?.includes(r.id)), now), cursor, { ...d.next, wokeAt: now })
}

async function wake($: any, mem: Mem, base: string, text: string, prev: core.Cursor, next: core.Cursor) {
  try {
    await $.fs.write(base + '/cursor.json', JSON.stringify(next))
    await $.fs.write(base + '/wakes/' + next.wokeAt + '.md', text)
    await $.prompt.submit({ text })
  } catch {
    try { await $.fs.write(base + '/cursor.json', JSON.stringify(prev)) } catch {}
  } finally { mem.submitting = false }
}

// A worker turn that ends while the supervisor's own turn runs goes behind the supervisor's next tool result.
// The turn then counts as told: no wake follows for it. With no later tool result, the wake comes as before.
async function inTurn($: any, mem: Mem): Promise<string | null> {
  if (!mem.news || !mem.member || mem.member.role !== 'sup') return null
  mem.news = false
  const base = core.runDir(mem.dir, mem.member.run)
  const run = await readJson<core.Run>($, base + '/run.json')
  if (!run || run.sup !== mem.sid) return null
  const now = await $.clock.now()
  const cursor = await readJson<core.Cursor>($, base + '/cursor.json') ?? core.emptyCursor(now)
  const n = core.turnNews(await statuses($, mem, run.run), cursor)
  if (!n.events.length) return null
  const text = core.inTurnNote(run.run, n.events)
  await $.fs.write(base + '/notes/' + now + '.md', text)
  await $.fs.write(base + '/cursor.json', JSON.stringify({ ...cursor, turns: { ...cursor.turns, ...n.turns } }))
  for (const [sid, to] of Object.entries(n.turns)) mem.told[sid] = { from: mem.told[sid]?.from ?? cursor.turns[sid] ?? null, to }
  return text
}

// A turn that an error or an interrupt ended may not have read its notes: those turns go back to not told, and wake.
async function untell($: any, mem: Mem) {
  const told = mem.told; mem.told = {}
  if (!mem.member || !Object.keys(told).length) return
  const file = core.runDir(mem.dir, mem.member.run) + '/cursor.json'
  const cursor = await readJson<core.Cursor>($, file)
  if (!cursor) return
  let changed = false
  for (const [sid, t] of Object.entries(told)) {
    if (cursor.turns[sid] !== t.to) continue
    if (t.from === null) delete cursor.turns[sid]; else cursor.turns[sid] = t.from
    changed = true
  }
  if (changed) await $.fs.write(file, JSON.stringify(cursor))
}

async function enter($: any, mem: Mem): Promise<core.Member | null> {
  if (!mem.entering) mem.entering = enterOnce($, mem).finally(() => { mem.entering = null })
  return mem.entering
}

async function enterOnce($: any, mem: Mem): Promise<core.Member | null> {
  if (!mem.dir) mem.dir = core.fleetDir(await $.env.get('HOME'), await $.env.get('FLEET_DIR'), await $.env.get('CCOBS_DIR'))
  mem.sid = await $.session.id()
  const m = await readJson<core.Member>($, core.memberFile(mem.dir, mem.sid))
  if (!m || !m.run) { mem.member = null; mem.status = null; return null }
  if (!mem.member || !mem.status || mem.member.run !== m.run) await join($, mem, m)
  else if (mem.status.nonce !== m.nonce) { mem.member = m; Object.assign(mem.status, { nonce: m.nonce, name: m.name, role: m.role }); mem.dirty = true }
  return m
}

async function tick($: any, mem: Mem) {
  if (mem.ticking) return
  mem.ticking = true
  try {
    mem.ticks++
    if (!mem.member && mem.ticks % 2 === 0) return
    const m = await enter($, mem)
    if (!m) return
    await board($, mem, false)
    if (mem.dirty) await flush($, mem)
    if (m.role === 'sup') { const all = await statuses($, mem, m.run); await steers($, mem, all); await watch($, mem, all) }
  } finally { mem.ticking = false }
}

async function onTurn($: any, mem: Mem, e: any, end: boolean) {
  if (e.agentId) return
  if (!end) mem.busy = true
  try {
    await enter($, mem)
    if (!mem.status) return
    const now = await $.clock.now()
    mem.status.activeAt = now
    if (end) {
      mem.flying.clear()
      mem.news = false
      const reason = String(e.reason ?? '')
      if (reason === 'error' || e.isAborted) await untell($, mem); else mem.told = {}
      Object.assign(mem.status, { state: 'idle', turnEndedAt: now, reason, answer: core.tail(String(e.answer ?? ''), 600), tool: null })
      if (reason === 'error' && mem.status.woken) mem.status.dropped = now
      else if (reason !== 'error') delete mem.status.dropped
      await flush($, mem)
    } else {
      mem.status.state = 'working'
      if (mem.member?.role === 'sup') mem.status.woken = String(e.text ?? '').includes('[fleet ' + mem.member.run + '] ')
      mem.dirty = true
    }
  } finally { if (end) mem.busy = false }
}

async function onTool($: any, mem: Mem, e: any, done: boolean) {
  if (!mem.status) return
  const now = await $.clock.now()
  const id = String(e.tool_use_id ?? '')
  if (done) mem.flying.delete(id)
  else mem.flying.set(id, { name: String(e.tool), since: now, detail: core.oneLine(String(e.command ?? e.description ?? e.file_path ?? ''), 120) })
  mem.status.activeAt = now
  mem.status.tool = mem.flying.values().next().value ?? null
  mem.dirty = true
}

// A launch with no enrolment leaves an agent nobody hears from: the supervisor's own launch enrols it here.
async function adopt($: any, mem: Mem, command: string, r: any): Promise<string | null> {
  if (!r || r.deny || r.isError || /(^|[;&|(\n]\s*)fleet\s+add\s/.test(command)) return null
  const out = String(r.text ?? r.result?.stdout ?? '')
  const names = core.launched(command, out)
  if (!names) return null
  const headless = core.headlessNote(core.headlessLaunched(out))
  if (!names.length && headless) return headless
  const m = await enter($, mem)
  if (!m || m.role !== 'sup' || !names.length) return [core.launchNote(names, m, null), headless].filter(Boolean).join('\n') || null
  let add: { code: number | null; out: string }
  try {
    const p = await $.process.run(['/usr/bin/env', 'FLEET_SELF=' + mem.sid, 'FLEET_DIR=' + mem.dir, 'bun', $.plugin.root + '/scripts/fleet.ts', 'add', m.run, ...names], { timeoutMs: 40000 })
    add = { code: p.exitCode, out: String(p.stdout ?? '') + String(p.stderr ?? '') }
  } catch (err) { add = { code: null, out: String(err) } }
  return [core.launchNote(names, m, add), headless].filter(Boolean).join('\n') || null
}

export const register: Register = (on) => {
  const mem: Mem = { dir: '', sid: '', ticks: 0, ticking: false, member: null, status: null, dirty: false, busy: false, flying: new Map(), pendingSince: 0, submitting: false, news: false, told: {}, probeOut: {}, probing: new Set(), compacting: false, gates: { mtime: -1, list: [] }, entering: null }

  on('session.start', async ($: any, e: any, next: any) => {
    const r = await next(e)
    $.clock.every(core.TICK_MS, () => { void tick($, mem).catch(() => {}) })
    try { await enter($, mem) } catch {}
    return r
  })

  on('turn.start', async ($: any, e: any, next: any) => {
    try { await onTurn($, mem, e, false) } catch {}
    return next(e)
  })

  on('turn.complete', async ($: any, e: any, next: any) => {
    try { await onTurn($, mem, e, true) } catch {}
    return next(e)
  })

  on('tool.call', async ($: any, e: any, next: any) => {
    let ev = e
    try {
      if (e.tool === 'Bash') {
        const command = String(e.command ?? '')
        const why = await gate($, mem, command)
        if (why) return { deny: why }
        const cli = core.rewriteCli(command, $.plugin.root, mem.sid || await $.session.id())
        if (cli) ev = { ...e, command: cli }
      }
      await onTool($, mem, e, false)
    } catch {}
    let r: any
    try { r = await next(ev) } finally { try { await onTool($, mem, e, true) } catch {} }
    try {
      const notes = [e.tool === 'Bash' ? await adopt($, mem, String(e.command ?? ''), r) : null, r && !r.deny && !r.isEnd && !e.agentId ? await inTurn($, mem) : null].filter(Boolean)
      if (notes.length) return { ...r, context: [...(r.context ?? []), ...notes] }
    } catch {}
    return r
  }).catch(($: any, e: any, next: any) => next(e))

  on('session.receive', async ($: any, e: any, next: any) => {
    try {
      const ids = mem.status ? core.steerIds(String(e.text ?? '')) : []
      if (mem.status && ids.length) { mem.status.steers = [...new Set([...mem.status.steers, ...ids])].slice(-50); await flush($, mem) }
    } catch {}
    return next(e)
  }).catch(($: any, e: any, next: any) => next(e))

  on('session.compact', async ($: any, e: any, next: any) => {
    const mine = e.trigger !== 'precompute' && !e.agentId
    if (mine) mem.compacting = true
    let r: any
    try { r = await next(e) } finally { if (mine) mem.compacting = false }
    try { if (!r?.skip && mine) await board($, mem, true) } catch {}
    return r
  }).catch(($: any, e: any, next: any) => next(e))
}
