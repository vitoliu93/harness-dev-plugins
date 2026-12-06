// The one function the views take from @deepseek-ai/dsh-llm/message (packages/llm/llm/src/message.ts).
type ContentBlock = { type: string; text?: string };

export function extractTextContent(content: readonly ContentBlock[], options?: { separator?: string; trim?: boolean }): string {
  let texts = content.filter(block => block.type === 'text').map(block => block.text ?? '')
  if (options?.trim === true) texts = texts.map(text => text.trim()).filter(Boolean)
  return texts.join(options?.separator ?? '')
}
