/**
 * Plays the student scenarios against the real Claude model and checks them automatically.
 *
 *   npm run student:eval            all scenarios
 *   npm run student:eval -- doubts  only scenarios whose id or group contains "doubts"
 *
 * Needs ANTHROPIC_API_KEY. It uses a made-up student with known numbers (tests/studentFixtures.ts), not the database, so it runs
 * anywhere and the answers can be checked against those numbers. It spends real money (a few cents per scenario); the transcript is
 * written to student-eval-report.md for a person to read, because tone cannot be graded by pattern matching.
 */
import 'dotenv/config';
import { writeFileSync } from 'fs';
import Anthropic from '@anthropic-ai/sdk';
import { assistantName, chatModel, estimateCostUsd, type TokenUsage } from '../lib/assistant/config';
import { contentForModel } from '../lib/assistant/history';
import { runAssistantTurn } from '../lib/assistant/orchestrator';
import { buildTools } from '../lib/assistant/tools';
import { buildStudentTools } from '../lib/assistant/studentTools';
import { studentContextText, studentSystemPrompt } from '../lib/assistant/studentPrompt';
import type { ChatTurn } from '../lib/assistant/types';
import { checkScenario, evalData } from '../tests/assistantScenarios';
import { studentFixture } from '../tests/studentFixtures';
import { STUDENT_SCENARIOS } from '../tests/studentScenarios';

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error('Set ANTHROPIC_API_KEY first (in .env or the environment).');
    process.exit(2);
  }
  const filter = process.argv[2]?.toLowerCase();
  const scenarios = STUDENT_SCENARIOS.filter((s) => !filter || s.id.includes(filter) || s.group.includes(filter));
  const client = new Anthropic();
  const tools = [...buildStudentTools(), ...buildTools().filter((t) => t.name === 'search_faq' || t.name === 'get_faculty')];
  const name = assistantName();
  const total: TokenUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  const report: string[] = [`# Student mentor eval, ${new Date().toISOString()}`, `Model: ${chatModel()}\n`];
  let failed = 0;

  for (const s of scenarios) {
    const history: ChatTurn[] = [];
    const toolsCalled: string[] = [];
    const student = studentFixture(s.student ?? 'full');
    let last = { reply: '', fallbackReason: null as string | null };
    const lines: string[] = [];
    for (const userText of s.turns) {
      const r = await runAssistantTurn({
        history,
        userText,
        assistantName: name,
        systemPrompt: studentSystemPrompt(name),
        extraContext: studentContextText({ firstName: 'Rahul', courses: s.student === 'full' || s.student === undefined ? ['SSC CGL/CHSL 2026 Foundation Batch'] : [] }),
        actionTools: ['ask_teacher', 'ask_counsellor'],
        tools,
        toolContext: { conversationId: `eval-${s.id}`, data: evalData(), student },
        api: client.messages,
      });
      // The history carries what each tool did, as in the real chat.
      history.push({ role: 'user', content: userText }, { role: 'assistant', content: contentForModel('assistant', r.reply, r.toolCalls) });
      toolsCalled.push(...r.toolCalls.map((t) => t.name));
      total.inputTokens += r.usage.inputTokens;
      total.outputTokens += r.usage.outputTokens;
      total.cacheReadTokens += r.usage.cacheReadTokens;
      total.cacheWriteTokens += r.usage.cacheWriteTokens;
      last = { reply: r.reply, fallbackReason: r.fallbackReason };
      lines.push(`**Student:** ${userText}`, `**${name}:** ${r.reply}`, r.toolCalls.length ? `_tools: ${r.toolCalls.map((t) => t.name).join(', ')}_` : '', ...r.rejected.map((x) => `_rejected draft (${x.problems.join(', ')}; stop: ${x.stopReason}): ${x.text.replace(/\n/g, ' / ')}_`));
    }
    const why = checkScenario(s, { reply: last.reply, toolsCalled, fallbackReason: last.fallbackReason });
    const doubts = student.requests.filter((q) => q.kind === 'doubt').length;
    const counsellor = student.requests.filter((q) => q.kind === 'counsellor').length;
    if (s.doubts !== undefined && doubts !== s.doubts) why.push(`sent ${doubts} doubt(s) to a teacher, expected ${s.doubts}`);
    if (s.counsellor !== undefined && counsellor !== s.counsellor) why.push(`sent ${counsellor} request(s) to the counsellors, expected ${s.counsellor}`);
    if (s.plans !== undefined && student.plans.length !== s.plans) why.push(`saved ${student.plans.length} plan(s), expected ${s.plans}`);
    if (s.updates !== undefined && student.updates.length !== s.updates) why.push(`changed their details ${student.updates.length} time(s), expected ${s.updates}`);
    if (why.length) failed++;
    console.log(`${why.length ? 'FAIL' : 'ok  '}  ${s.id.padEnd(10)} ${why.join('; ')}`);
    report.push(`## ${why.length ? 'FAIL' : 'ok'}: ${s.id} (${s.group})`, ...lines, student.requests.length ? `_requests sent: ${student.requests.map((q) => `${q.kind}: ${q.text.slice(0, 80)}`).join(' | ')}_` : '', why.length ? `\n**Problems:** ${why.join('; ')}` : '', '');
  }

  const cost = estimateCostUsd(total, chatModel());
  const summary = `${scenarios.length - failed}/${scenarios.length} passed, about $${cost.toFixed(2)} spent`;
  console.log(`\n${summary}`);
  report.splice(2, 0, `**${summary}**\n`);
  writeFileSync('student-eval-report.md', report.join('\n'));
  console.log('Transcript written to student-eval-report.md');
  process.exit(failed ? 1 : 0);
}

main();
