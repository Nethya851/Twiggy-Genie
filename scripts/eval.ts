import 'dotenv/config';
import { runBatchEval } from '../server/eval.ts';

async function main() {
  const args = process.argv.slice(2);
  const modeArg = args.includes('--live') ? 'live_gemini' : 'policy_dry_run';
  const limitArg = args.find((a) => a.startsWith('--limit='));
  const limit = limitArg ? Number(limitArg.split('=')[1]) : 40;

  if (modeArg === 'live_gemini' && !process.env.GEMINI_API_KEY) {
    console.error('GEMINI_API_KEY is required for --live evaluation. Run without --live for deterministic dry-run policy checks.');
    process.exit(1);
  }

  console.log(`Running Twiggy Genie eval (${modeArg}) across ${limit} official intents...`);
  const summary = await runBatchEval({ limit, mode: modeArg });

  const passRate = ((summary.passedIntents / summary.executedIntents) * 100).toFixed(1);
  console.log('\n=== Evaluation Summary ===');
  console.log(`Model:                 ${summary.modelUsed}`);
  console.log(`Executed / Total:      ${summary.executedIntents} / ${summary.totalIntents}`);
  console.log(`Passed:                ${summary.passedIntents} (${passRate}%)`);
  console.log(`Constraint violations: ${summary.constraintViolations}`);
  console.log(`Total tool calls:      ${summary.totalToolCalls}`);
  console.log(`Avg latency (ms):      ${summary.avgLatencyMs}`);
  console.log(`Estimated cost (USD):  $${summary.estimatedCostUsd}`);

  const failed = summary.results.filter((r) => !r.passed);
  if (failed.length > 0) {
    console.log('\n=== Failed Intents ===');
    for (const f of failed) {
      console.log(`- Intent #${f.intentId} (${f.city}): ${f.violations.join(', ')}`);
    }
  }
}

main().catch((err) => {
  console.error('Eval failed:', err);
  process.exit(1);
});
