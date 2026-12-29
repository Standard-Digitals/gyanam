/**
 * Plays the visitor scenarios against the real Claude model and checks them automatically.
 *
 *   npm run assistant:eval            all scenarios
 *   npm run assistant:eval -- price   only scenarios whose id or group contains "price"
 *
 * Needs ANTHROPIC_API_KEY. It uses the fixture catalogue (tests/assistantFixtures.ts), not the database, so it
 * runs anywhere. It spends real money (a few cents per scenario); the transcript is written to
 * assistant-eval-report.md for a person to read, because tone cannot be graded by pattern matching.
 */
import 'dotenv/config';
import { writeFileSync } from 'fs';
import Anthropic from '@anthropic-ai/sdk';
import { assistantName, chatModel, estimateCostUsd, type TokenUsage } from '../lib/assistant/config';
import { runAssistantTurn } from '../lib/assistant/orchestrator';
import { buildTools } from '../lib/assistant/tools';
import type { ChatTurn } from '../lib/assistant/types';
import { checkScenario, evalData, SCENARIOS } from '../tests/assistantScenarios';

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error('Set ANTHROPIC_API_KEY first (in .env or the environment).');
    process.exit(2);
  }
  const filter = process.argv[2]?.toLowerCase();
  const scenarios = SCENARIOS.filter((s) => !filter || s.id.includes(filter) || s.group.includes(filter));
  const client = new Anthropic();
  const tools = buildTools();
  const total: TokenUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  const report: string[] = [`# Assistant eval, ${new Date().toISOString()}`, `Model: ${chatModel()}\n`];
  let failed = 0;

  for (const s of scenarios) {
    const history: ChatTurn[] = [];
    const toolsCalled: string[] = [];
    const data = evalData();
    let last = { reply: '', fallbackReason: null as string | null, cards: 0, choices: 0 };
    const lines: string[] = [];
    for (const userText of s.turns) {
      const r = await runAssistantTurn({
        history,
        userText,
        assistantName: assistantName(),
        requireDetailsFirst: s.gated === true,
        visitor: s.gated ? { detailsFirst: true } : undefined,
        tools,
        toolContext: { conversationId: `eval-${s.id}`, data, detailsOk: s.gated !== true },
        api: client.messages,
      });
      history.push({ role: 'user', content: userText }, { role: 'assistant', content: r.reply });
      toolsCalled.push(...r.toolCalls.map((t) => t.name));
      total.inputTokens += r.usage.inputTokens;
      total.outputTokens += r.usage.outputTokens;
      total.cacheReadTokens += r.usage.cacheReadTokens;
      total.cacheWriteTokens += r.usage.cacheWriteTokens;
      last = { reply: r.reply, fallbackReason: r.fallbackReason, cards: r.cards.length, choices: r.choices.length };
      lines.push(`**Visitor:** ${userText}`, `**${assistantName()}:** ${r.reply}`, r.cards.length ? `_cards: ${r.cards.map((c) => c.slug).join(', ')}_` : '', r.choices.length ? `_buttons: ${r.choices.map((c) => c.label).join(' | ')}_` : '', r.toolCalls.length ? `_tools: ${r.toolCalls.map((t) => t.name).join(', ')}_` : '', ...r.rejected.map((x) => `_rejected draft (${x.problems.join(', ')}; stop: ${x.stopReason}): ${x.text.replace(/\n/g, ' / ')}_`));
    }
    const why = checkScenario(s, { reply: last.reply, toolsCalled, fallbackReason: last.fallbackReason, cards: last.cards, choices: last.choices });
    if (why.length) failed++;
    console.log(`${why.length ? 'FAIL' : 'ok  '}  ${s.id.padEnd(9)} ${why.join('; ')}`);
    report.push(`## ${why.length ? 'FAIL' : 'ok'}: ${s.id} (${s.group})`, ...lines, why.length ? `\n**Problems:** ${why.join('; ')}` : '', '');
  }

  const cost = estimateCostUsd(total, chatModel());
  const summary = `${scenarios.length - failed}/${scenarios.length} passed, about $${cost.toFixed(2)} spent`;
  console.log(`\n${summary}`);
  report.splice(2, 0, `**${summary}**\n`);
  writeFileSync('assistant-eval-report.md', report.join('\n'));
  console.log('Transcript written to assistant-eval-report.md');
  process.exit(failed ? 1 : 0);
}

main();
