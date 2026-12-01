#!/usr/bin/env bun
// chat-probe.ts <chat_id> [<own open_id>] [<lark-cli binary>]
// Prints the feed that "fleet open --chat" watches: the newest message position, then one line for each recent
// message from someone else. Exit 1 with the reason when the group cannot be read.
import { chatFeed, oneLine, parse, type ChatMsg } from '../hooks/core.ts'

const [chat, self = '', lark = 'lark-cli'] = process.argv.slice(2)
if (!chat) { console.error('usage: chat-probe.ts <chat_id> [<own open_id>] [<lark-cli binary>]'); process.exit(2) }
const fail = (why: string): never => { console.error(oneLine(why, 300)); process.exit(1) }
let out = ''; let code: number | null = 1
try {
  const p = Bun.spawnSync([lark, 'im', '+chat-messages-list', '--as', 'user', '--chat-id', chat, '--page-size', '30', '--order', 'desc', '--no-reactions', '--format', 'json'])
  out = p.stdout.toString() || p.stderr.toString(); code = p.exitCode
} catch (e) { fail('运行不了 ' + lark + '：' + String(e)) }
const j = parse<{ ok?: boolean; error?: { message?: string }; data?: { messages?: ChatMsg[] } }>(out)
if (code !== 0 || !j?.ok) fail(j?.error?.message ?? (out || lark + ' exit ' + code))
const feed = chatFeed(j!.data?.messages ?? [], self)
if (feed === null) fail('这个群的消息没有 message_position，分不出新旧')
console.log(feed)
