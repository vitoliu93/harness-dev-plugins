#!/usr/bin/env bun
/**
 * Live index of the Claude Code Mod (function hooks) docs. The API is early access and changes between
 * builds, so the repo keeps no copy of the docs: this finds what the installed build wrote on this machine.
 *   bun mods/mod-docs.ts              where the docs, examples and types of this build are; is mods/types current
 *   bun mods/mod-docs.ts <term>...    look up an event ('tool.call'), a $ method ($.session.send) or a type (SessionUsage)
 *   bun mods/mod-docs.ts --sync       rewrite mods/types/claude-code.d.ts from the newest types on this machine
 */
import { existsSync, readFileSync, writeFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { Glob } from 'bun'

const here = dirname(new URL(import.meta.url).pathname)
const committed = resolve(here, 'types/claude-code.d.ts')
const args = process.argv.slice(2)
const ver = (s: string) => /(\d+\.\d+\.\d+)/.exec(s)?.[1] ?? '0.0.0'
const cmp = (a: string, b: string) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); return (x[0]! - y[0]!) || (x[1]! - y[1]!) || (x[2]! - y[2]!) }
const scan = (root: string, pattern: string) => existsSync(root) ? [...new Glob(pattern).scanSync({ cwd: root, absolute: true, dot: true, onlyFiles: false })] : []
const head = (p: string) => { try { return readFileSync(p, 'utf8').slice(0, 200) } catch { return '' } }

const installed = (() => { try { return ver(Bun.spawnSync(['claude', '--version']).stdout.toString()) } catch { return '0.0.0' } })()
const known = installed !== '0.0.0'
const tmps = [...new Set(['/private/tmp', '/tmp', (process.env.TMPDIR ?? '').replace(/\/$/, '')].filter(Boolean))]
const skillDirs = tmps.flatMap(t => scan(t, 'claude-*/bundled-skills/*/*/plugin-authoring')).filter(d => existsSync(d + '/reference.md'))
  .map(d => ({ dir: d, v: ver(d.split('/bundled-skills/')[1] ?? ''), at: statSync(d).mtimeMs }))
  .sort((a, b) => cmp(b.v, a.v) || b.at - a.at)
const docs = skillDirs.find(d => d.v === installed) ?? skillDirs[0]
const typeFiles = [
  ...scan(here, '*/.claude-plugin/types/claude-code/index.d.ts'),
  ...skillDirs.map(d => d.dir + '/types/claude-code.d.ts'),
].filter(existsSync).map(p => ({ path: p, v: ver(head(p)) })).sort((a, b) => cmp(b.v, a.v))
const fresh = typeFiles.find(t => t.v === installed) ?? typeFiles[0]
const have = existsSync(committed) ? ver(head(committed)) : 'none'
const types = fresh && cmp(fresh.v, have === 'none' ? '0.0.0' : have) >= 0 ? fresh : { path: committed, v: have }
const HOWTO = 'Load the plugin-authoring skill in any Claude Code session (it writes the docs under /private/tmp), or start one with `claude --plugin-dir mods/<mod>` (it writes the types beside the mod), then run this again.'

if (args[0] === '--sync') {
  if (!fresh) { console.error('No engine-written types on this machine. ' + HOWTO); process.exit(1) }
  if (have !== 'none' && cmp(fresh.v, have) < 0) { console.error('The newest types here are ' + fresh.v + ', older than the committed ' + have + '. Nothing written. ' + HOWTO); process.exit(1) }
  writeFileSync(committed, readFileSync(fresh.path))
  console.log('mods/types/claude-code.d.ts: ' + have + ' → ' + fresh.v + '  (from ' + fresh.path + ')')
  process.exit(0)
}

if (!args.length) {
  const text = existsSync(types.path) ? readFileSync(types.path, 'utf8') : ''
  const events = new Set([...text.matchAll(/^      '([a-z]+\.[a-zA-Z.]+)':/gm)].map(m => m[1]))
  console.log('Claude Code installed: ' + (known ? installed : 'not found on PATH'))
  console.log('types   ' + types.path + '  (' + types.v + ', ' + events.size + ' events and calls) — every event, $ method and element, with doc comments')
  if (docs) {
    console.log('guide   ' + docs.dir + '/reference.md  (' + docs.v + ') — event list, streaming, ui.render, $.state, testing, --plugin-dir')
    console.log('look    ' + docs.dir + '/look.md — themes')
    console.log('examples ' + docs.dir + '/examples/ — ' + scan(docs.dir + '/examples', '*').map(p => p.split('/').pop()).sort().join(' '))
  } else console.log('guide   not on this machine. ' + HOWTO)
  console.log('committed mods/types/claude-code.d.ts: ' + have + (!known ? '' : have === installed ? ' (current)' : ' — STALE against ' + installed + ': run bun mods/mod-docs.ts --sync, then the tsc and test checks'))
  if (docs && known && docs.v !== installed) console.log('The guide is from ' + docs.v + ', not ' + installed + '. ' + HOWTO)
  console.log("lookup  bun mods/mod-docs.ts 'tool.call' | '$.session.send' | SessionUsage")
  process.exit(0)
}

if (!existsSync(types.path)) { console.error('No types file. ' + HOWTO); process.exit(1) }
const lines = readFileSync(types.path, 'utf8').split('\n')
const guide = docs ? readFileSync(docs.dir + '/reference.md', 'utf8').split('\n') : []
for (const raw of args) {
  const term = raw.replace(/^\$\./, '')
  const esc = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const isEvent = /^[a-z]+\.[a-zA-Z.]+$/.test(term)
  const pat = isEvent ? new RegExp("^\\s*'" + esc + "':") : new RegExp('^\\s*(export )?(type|interface|function|const) ' + esc + '\\b')
  const hits = lines.map((l, i) => pat.test(l) ? i : -1).filter(i => i >= 0)
  console.log('== ' + raw + ': ' + hits.length + ' declaration(s) in ' + types.path)
  for (const i of hits.slice(0, 4)) {
    let a = i
    if (lines[i - 1]?.trim() === '*/') { a = i - 1; while (a > 0 && !lines[a]!.trim().startsWith('/**')) a-- }
    let b = i
    if (!isEvent && /[{(]\s*$/.test(lines[i]!)) { const ind = lines[i]!.search(/\S/); b = i + 1; while (b < lines.length - 1 && b - i < 60 && !(lines[b]!.search(/\S/) === ind && /^[})]/.test(lines[b]!.trim()))) b++ }
    console.log('-- ' + types.path + ':' + (a + 1))
    console.log(lines.slice(a, b + 1).join('\n'))
  }
  const g = guide.map((l, i) => l.includes(term) ? (i + 1) + ': ' + l.slice(Math.max(0, l.indexOf(term) - 120), l.indexOf(term) + 240) : '').filter(Boolean)
  if (g.length) console.log('-- ' + docs!.dir + '/reference.md\n' + g.slice(0, 6).join('\n'))
}
