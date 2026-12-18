/** Tells a prompt written by a dispatching agent apart from one the user wrote. */

// The last alternative is orchestrate's role card: a YAML block that opens with `role:` then `goal:` or `baseline:`.
export const CARD = /任务卡|角色卡|只回复(结果)?(文件)?路径|回复只[写给]|最后一行[^\n]{0,8}DONE|你是(独立|外部|这条|第一次)|独立(审核|审计|reviewer|复核|验收)|card\.md|BRIEF\.md|Read and execute the complete|^role: \S[^\n]*\n(goal|baseline):/m;
/** A session's opening prompt is a card from a dispatching agent. A compaction summary quotes cards without being one. */
export const isTaskCard = (firstPrompt: string) => !firstPrompt.startsWith("This session is being continued") && CARD.test(firstPrompt);
