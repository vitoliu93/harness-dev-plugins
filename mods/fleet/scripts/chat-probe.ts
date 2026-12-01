#!/usr/bin/env bun
// chat-probe.ts <chat_id> [<own open_id>] [<lark-cli binary>]
// Prints the feed that "fleet open --chat" watches: recent messages from other people, in the chat and in the
// threads rooted in its newest messages. Exit 1 with the reason when any part cannot be read: a partial reading
// would later report the missing part as new.
import { chatFeed, chatThreads, oneLine, parse, type ChatMsg } from '../hooks/core.ts'

const [chat, self = '', lark = 'lark-cli'] = process.argv.slice(2)
if (!chat) { console.error('usage: chat-probe.ts <chat_id> [<own open_id>] [<lark-cli binary>]'); process.exit(2) }
const fail = (why: string): never => { console.error(oneLine(why, 300)); process.exit(1) }

async function list(kind: 'chat' | 'thread', id: string, size: number): Promise<{ items: ChatMsg[]; hasMore: boolean }> {
  const params = { container_id_type: kind, container_id: id, sort_type: 'ByCreateTimeDesc', page_size: String(size), with_sender_name: 'true' }
  let out = ''; let code: number | null = 1
  try {
    const p = Bun.spawn([lark, 'api', 'GET', '/open-apis/im/v1/messages', '--as', 'user', '--params', JSON.stringify(params)], { stdout: 'pipe', stderr: 'pipe', timeout: 6000 })
    const [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()])
    code = await p.exited; out = o || e
  } catch (e) { fail('运行不了 ' + lark + '：' + String(e)) }
  const j = parse<{ error?: { message?: string }; msg?: string; data?: { items?: ChatMsg[]; has_more?: boolean } }>(out)
  if (code !== 0 || !Array.isArray(j?.data?.items)) fail(j?.error?.message ?? j?.msg ?? (out || lark + ' exit ' + code))
  return { items: j!.data!.items!, hasMore: !!j!.data!.has_more }
}

const main = await list('chat', chat, 50)
const replies = (await Promise.all(chatThreads(main.items).map(t => list('thread', t, 10)))).flatMap(r => r.items)
const feed = chatFeed(main.items, main.hasMore, replies, self)
if (feed === null) fail('读到的消息缺 message_id 或 create_time')
console.log(feed)
