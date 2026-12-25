import { styleText } from "node:util";
import { parseTicker, scoreTicker } from "./mood.ts";

if (!process.env.XAI_API_KEY) {
  console.error("Set XAI_API_KEY in .env at the root of the repo, or export XAI_API_KEY.");
  process.exit(1);
}

const raw = process.argv[2];
if (!raw) {
  console.error("Pass a stock or coin ticker, for example: npm start -- AAPL");
  process.exit(1);
}

let ticker: string;
try {
  ticker = parseTicker(raw);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

const mood = await scoreTicker(ticker, {
  searching: (query, days) => console.log(styleText("bold", `Searching X for ${query}, one search per day for the last ${days.length} days`)),
  searched: (day, posts, error) => console.log(styleText("dim", `  ${day}: ${posts ? plural(posts.length, "post") : `the search failed: ${error?.message}`}`)),
  kept: (kept, found) => {
    console.log(`${plural(found.length, "post")}, ${kept.length} worth scoring`);
    for (const post of kept.slice(0, 10)) console.log(styleText("dim", `  @${post.username}: ${post.text.replace(/\s+/g, " ").slice(0, 110)}`));
    if (kept.length > 10) console.log(styleText("dim", `  and ${kept.length - 10} more`));
  },
  scoring: () => console.log(styleText("dim", "\nGrok is thinking:")),
  reasoning: (text) => process.stdout.write(styleText("dim", text)),
});

if (mood) {
  console.log(`\n\n${styleText("bold", `${ticker} mood: ${formatScore(mood.score)} (${mood.label})`)} ${bar(mood.score)}`);
  console.log(mood.reasoning);
  for (const post of mood.key_posts) console.log(styleText("dim", `  https://x.com/i/status/${post.post_id} ${post.note}`));
} else {
  console.log(`\nNo posts about ${ticker} were worth scoring.`);
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function formatScore(score: number): string {
  const rounded = Math.round(score * 10) / 10;
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(1)}`;
}

function bar(score: number): string {
  const filled = Math.round(((score + 1) / 2) * 20);
  return `[${"#".repeat(filled)}${"-".repeat(20 - filled)}]`;
}
