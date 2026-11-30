import type { Register } from 'claude-code'
const DIR = '/tmp/cos-probe/fleet-run'
async function log($: any, line: string) {
    try { const t = await $.clock.now(); await $.process.run(['sh', '-c', 'printf "%s %s\\n" "$1" "$2" >> ' + DIR + '/mod.log', 'sh', String(t), line]) } catch {}
}
export const register: Register = (on) => {
  on('session.start', async ($: any, e: any, next: any) => {
    const r = await next(e)
    const role = await $.env.get('FLEET_ROLE'); const sid = await $.session.id()
    await log($, 'start role=' + role + ' sid=' + sid)
    if (role === 'worker') await $.store.set('workerSid', sid)
    if (role === 'sup') {
      await $.store.set('sup', sid)
      let seen = ''
      $.clock.every(4000, () => { void (async () => {
        try {
          const ctl = (await $.fs.exists(DIR + '/ctl')) ? String(await $.fs.read(DIR + '/ctl')).trim() : ''
          if (!ctl || ctl === seen) return
          seen = ctl
          if (ctl.startsWith('wake')) {
            const w = await $.store.get('worker'); await log($, 'sup timer store.worker=' + JSON.stringify(w))
            await $.prompt.submit({ text: '[fleet] 变化：' + ctl + '。只回复两个字：已阅' }); await log($, 'sup submit resolved')
          }
          if (ctl.startsWith('steer')) { const w = await $.store.get('workerSid'); const s = await $.session.send({ to: { sessionId: String(w) }, text: ctl.slice(6) }); await log($, 'sup steer to ' + w + ': ' + JSON.stringify(s)) }
          if (ctl.startsWith('compact')) {
            const u = await $.session.usage(); await log($, 'sup usage ' + JSON.stringify(u.context ?? u).slice(0, 160))
            const c = await $.session.compact({ instructions: '保留 board 事实' }); await log($, 'sup compact ' + JSON.stringify({ skip: c.skip, before: c.tokensBefore, after: c.tokensAfter, n: c.messages?.length }))
          }
        } catch (err) { await log($, 'sup timer err ' + String(err)) }
      })() })
    }
    return r
  })
  on('session.receive', async ($: any, e: any, next: any) => { await log($, 'receive ' + JSON.stringify(e).slice(0, 400)); return next(e) })
  on('turn.complete', async ($: any, e: any, next: any) => {
    const role = await $.env.get('FLEET_ROLE')
    if (role === 'worker' && !e.agentId) {
      const sid = await $.session.id(); await $.store.set('worker', { sid, answer: String(e.answer).slice(0, 80) })
      const sup = await $.store.get('sup')
      try { const s = await $.session.send({ to: { sessionId: String(sup) }, text: 'worker 回合结束：' + String(e.answer).slice(0, 80) }); await log($, 'worker send to ' + sup + ': ' + JSON.stringify(s)) }
      catch (err) { await log($, 'worker send err ' + String(err)) }
    }
    return next(e)
  })
  on('tool.call', { tool: 'Bash' }, async ($: any, e: any, next: any) => {
    if (/LIVEWRITE/.test(e.command) && await $.fs.exists(DIR + '/freeze')) { await log($, 'gate deny'); return { deny: 'fleet: 线上写入已冻结（验收中，到 19:15）。先出试跑差异并等负责人放行。' } }
    return next(e)
  })
}
