import { afterEach, beforeEach, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const cli = resolve(import.meta.dir, '../mods/fleet/scripts/fleet.ts')
const SUP = 'aaaaaaaa-0000-4000-8000-000000000001'
const WRK = 'bbbbbbbb-0000-4000-8000-000000000002'
let dir = ''
beforeEach(() => { dir = mkdtempSync(tmpdir() + '/fleet-cli-') })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })
const run = (args: string[], env: Record<string, string> = {}) => {
  const p = Bun.spawnSync(['bun', cli, ...args], { env: { PATH: process.env.PATH ?? '', HOME: dir, FLEET_DIR: dir, FLEET_JOIN_WAIT_MS: '50', FLEET_SELF: SUP, ...env } })
  return { code: p.exitCode, out: p.stdout.toString() + p.stderr.toString() }
}
const ack = (sid: string) => {
  const m = JSON.parse(readFileSync(dir + '/members/' + sid + '.json', 'utf8'))
  writeFileSync(dir + '/runs/r/status/' + sid + '.json', JSON.stringify({ sid, name: m.name, role: m.role, nonce: m.nonce, joinedAt: 1, state: 'idle', activeAt: 1, turnEndedAt: 0, reason: '', answer: '', tool: null, board: '', steers: [] }))
}

test('help prints the guide without a run', () => {
  const r = run(['help'])
  expect(r.code).toBe(0); expect(r.out).toContain('fleet open <run>')
})

test('open writes the run and reports a member with no mod as NOT LOADED', () => {
  const r = run(['open', 'r', '--workers', 'w-alpha=' + WRK, '--ref', '/x/repo:main'])
  expect(r.code).toBe(3); expect(r.out).toContain('NOT LOADED')
  const cfg = JSON.parse(readFileSync(dir + '/runs/r/run.json', 'utf8'))
  expect(cfg.sup).toBe(SUP); expect(cfg.probes[0].name).toBe('main'); expect(cfg.stallSec).toBe(180)
  expect(readdirSync(dir + '/members').sort()).toEqual([SUP + '.json', WRK + '.json'])
})

test('a bad name, an unknown option or a missing herdr writes nothing', () => {
  expect(run(['open', 'r', '--workers', 'w.1=' + WRK]).code).toBe(2)
  expect(run(['open', 'r', '--workers', 'all=' + WRK]).code).toBe(2)
  expect(run(['open', 'r', '--wrokers', 'x']).code).toBe(2)
  expect(run(['open', '.']).code).toBe(2)
  expect(run(['open', '..']).code).toBe(2)
  const noHerdr = run(['open', 'r', '--workers', 'w-alpha'], { PATH: resolve(process.execPath, '..') })
  expect(noHerdr.code).toBe(2); expect(noHerdr.out).toContain('<名字>=<会话 id>')
  expect(existsSync(dir + '/runs')).toBe(false); expect(existsSync(dir + '/members')).toBe(false)
  expect(run(['open', 'r'], { FLEET_SELF: '' }).code).toBe(2)
})

test('steer numbers files, refuses an unknown worker; status counts gate rules; close archives', () => {
  run(['open', 'r', '--workers', 'w-alpha=' + WRK]); ack(WRK)
  expect(run(['steer', 'r', 'w-beta', 'x']).code).toBe(2)
  expect(run(['steer', 'r', 'w-alpha', '先停下']).code).toBe(0)
  expect(run(['steer', 'r', 'all', '继续']).code).toBe(0)
  expect(readdirSync(dir + '/runs/r/steer').sort()).toEqual(['001.w-alpha.md', '002.all.md'])
  writeFileSync(dir + '/runs/r/board.md', '```gate\nmatch: sheet-write\nwhy: 冻结\n\nmatch: (bad\n```\n')
  const st = run(['status', 'r'])
  expect(st.code).toBe(3); expect(st.out).toContain('拦截规则 1 条，无效 1 条'); expect(st.out).toContain('未发出的 steer')
  const cl = run(['close', 'r'])
  expect(cl.code).toBe(0); expect(cl.out).toContain('没发出的 steer')
  expect(existsSync(dir + '/runs/r')).toBe(false); expect(readdirSync(dir + '/members')).toEqual([])
  expect(readdirSync(dir + '/closed').length).toBe(1)
  expect(run(['status', 'r']).code).toBe(2)
})

const T = 1_767_000_000_000
const rawMsg = (n: number, id: string, name: string, text: string, thread?: string) => ({ message_id: 'om_' + n, create_time: String(T + n * 60_000), msg_type: 'text', deleted: false, thread_id: thread, body: { content: JSON.stringify({ text }) }, sender: { id, sender_type: 'user', sender_name: name } })
const page = (items: unknown[]) => JSON.stringify({ code: 0, msg: 'success', data: { has_more: false, items } })
const fakeLark = (list = 'cat "$0.chat"') => {
  const bin = dir + '/lark-fake'
  writeFileSync(bin + '.chat', page([rawMsg(2, 'ou_me', '甲', '我发的'), rawMsg(1, 'ou_yi', '乙', '请看一下', 'omt_a')]))
  writeFileSync(bin + '.thread', page([rawMsg(3, 'ou_bing', '丙', '话题里补一句', 'omt_a')]))
  writeFileSync(bin, '#!/bin/sh\ncase "$*" in\n  *"auth status"*) echo \'{"identities":{"user":{"openId":"ou_me"}}}\';;\n  *"chats get"*) echo 示例群;;\n  *\'"container_id_type":"thread"\'*) cat "$0.thread";;\n  *\'"container_id_type":"chat"\'*) ' + list + ';;\nesac\n')
  chmodSync(bin, 0o755)
  return bin
}
const CHAT = 'oc_0123456789abcdef'

test('--chat adds a feed signal named after the group, and the stored command prints the feed', () => {
  const r = run(['open', 'r', '--chat', CHAT], { FLEET_LARK_CLI: fakeLark() })
  expect(r.out).not.toContain('读不到')
  const p = JSON.parse(readFileSync(dir + '/runs/r/run.json', 'utf8')).probes[0]
  expect(p.name).toBe('群「示例群」'); expect(p.feed).toBe(true); expect(p.everySec).toBe(15)
  const out = Bun.spawnSync(p.argv, { env: {} })
  expect(out.exitCode).toBe(0)
  const lines = out.stdout.toString().trim().split('\n')
  expect(lines.length).toBe(3); expect(lines[0]).toBe('0')
  expect(lines[1]).toMatch(/^\d+ om_3 \d\d:\d\d 丙（话题 omt_a）：话题里补一句$/)
  expect(lines[2]).toMatch(/^\d+ om_1 \d\d:\d\d 乙：请看一下$/)
})

test('--chat that cannot read the group, or is not a chat id, writes nothing', () => {
  const failing = run(['open', 'r', '--chat', CHAT], { FLEET_LARK_CLI: fakeLark("echo '{\"ok\":false,\"error\":{\"message\":\"token expired\"}}'; exit 1") })
  expect(failing.code).toBe(2); expect(failing.out).toContain('读不到群'); expect(failing.out).toContain('token expired')
  expect(run(['open', 'r', '--chat', 'not-a-chat'], { FLEET_LARK_CLI: fakeLark() }).code).toBe(2)
  expect(run(['open', 'r', '--chat', CHAT], { FLEET_LARK_CLI: dir + '/missing' }).code).toBe(2)
  expect(existsSync(dir + '/runs')).toBe(false); expect(existsSync(dir + '/members')).toBe(false)
})
