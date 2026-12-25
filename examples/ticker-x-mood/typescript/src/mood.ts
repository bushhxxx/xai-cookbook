import { Grok } from "@grok/sdk";
import { xSearch } from "@grok/sdk/tools";

let client: Grok | undefined;

// Three searches can start at once, so one now and then fails before Grok answers, for example when the API
// is busy. retryBeforeOutput tries those again, which is safe because nothing has been streamed yet.
// The client is created on first use, after the CLI has checked that XAI_API_KEY is set.
function grok(): Grok {
  client ??= new Grok({ retryBeforeOutput: true });
  return client;
}

// X Search returns at most 10 posts per search, so the app runs one search for each of the last DAYS days.
const DAYS = 3;
const DAY_MS = 86_400_000;

export type Post = { post_id: string; username: string; text: string; created_at: string };
export type Mood = {
  score: number;
  label: "bullish" | "bearish" | "neutral";
  reasoning: string;
  key_posts: Array<{ post_id: string; note: string }>;
};

export type MoodEvents = {
  searching?: (query: string, days: string[]) => void;
  searched?: (day: string, posts: Post[] | undefined, error?: Error) => void;
  found?: (posts: Post[]) => void;
  kept?: (posts: Post[], found: Post[]) => void;
  scoring?: (posts: Post[]) => void;
  reasoning?: (text: string) => void;
};

const POSTS_SCHEMA = {
  type: "object",
  properties: {
    posts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          post_id: { type: "string", description: "The numeric ID of the post, from its URL" },
          username: { type: "string", description: "The author's X handle, without the @" },
          text: { type: "string", description: "The full text of the post" },
          created_at: { type: "string", description: "When the post was published, in ISO 8601 format" },
        },
        required: ["post_id", "username", "text", "created_at"],
        additionalProperties: false,
      },
    },
  },
  required: ["posts"],
  additionalProperties: false,
};

const FILTER_SCHEMA = {
  type: "object",
  properties: { post_ids: { type: "array", items: { type: "string" } } },
  required: ["post_ids"],
  additionalProperties: false,
};

const MOOD_SCHEMA = {
  type: "object",
  properties: {
    score: { type: "number", minimum: -1, maximum: 1, description: "From -1 (bearish) to 1 (bullish), with 0 being neutral" },
    reasoning: { type: "string", description: "A brief explanation of how you arrived at the score" },
    key_posts: {
      type: "array",
      items: {
        type: "object",
        properties: { post_id: { type: "string" }, note: { type: "string" } },
        required: ["post_id", "note"],
        additionalProperties: false,
      },
    },
  },
  required: ["score", "reasoning", "key_posts"],
  additionalProperties: false,
};

const TICKER = /^[A-Z][A-Z0-9.]{0,9}$/;

export function parseTicker(raw: string): string {
  const ticker = raw.trim().replace(/^\$/, "").toUpperCase();
  if (!TICKER.test(ticker)) {
    throw new Error(`"${raw}" is not a ticker. Pass a stock or coin symbol such as AAPL, TSLA, BTC, or ETH.`);
  }
  return ticker;
}

export function searchQuery(ticker: string): string {
  // X's search operators: at least 20 likes, and no reposts or replies. Without a like threshold,
  // the latest posts on most tickers are mostly spam.
  return `($${ticker} OR ${ticker} OR #${ticker}) min_faves:20 -is:retweet -is:reply`;
}

export function moodLabel(score: number): Mood["label"] {
  if (score >= 0.2) return "bullish";
  if (score <= -0.2) return "bearish";
  return "neutral";
}

// Searches X for the ticker, filters the posts, and scores the ones worth keeping.
// Returns nothing if no post was worth scoring.
export async function scoreTicker(ticker: string, on: MoodEvents = {}, signal?: AbortSignal): Promise<Mood | undefined> {
  const query = searchQuery(ticker);
  const days = Array.from({ length: DAYS }, (_, i) => new Date(Date.now() - i * DAY_MS).toISOString().slice(0, 10));
  on.searching?.(query, days);
  const results = await Promise.all(
    days.map(async (day) => {
      try {
        const posts = await findPosts(query, day, signal);
        on.searched?.(day, posts);
        return posts;
      } catch (error) {
        if (signal?.aborted) throw error;
        on.searched?.(day, undefined, error instanceof Error ? error : new Error(String(error)));
        return [];
      }
    }),
  );
  const found = [...new Map(results.flat().map((post) => [post.post_id, post])).values()];
  on.found?.(found);
  const kept = found.length ? await filterPosts(found, ticker, signal) : [];
  on.kept?.(kept, found);
  if (!kept.length) return undefined;
  on.scoring?.(kept);
  return scoreMood(kept, ticker, on, signal);
}

async function findPosts(query: string, day: string, signal?: AbortSignal): Promise<Post[]> {
  // The search window stops at the start of to_date, so a single day runs from that day to the next.
  const next = new Date(Date.parse(day) + DAY_MS).toISOString().slice(0, 10);
  const cited = new Set<string>();
  const stream = await grok().responses.create(
    {
      model: "grok-4.7",
      reasoning: { effort: "low" },
      input: `Search X for the most popular posts matching this query: ${query}
Return up to 10 posts exactly as they appear in the search results. Don't make up or paraphrase posts.`,
      tools: [xSearch({ from_date: day, to_date: next })],
      text: { format: { type: "json_schema", name: "posts", schema: POSTS_SCHEMA } },
      stream: true,
    },
    { signal },
  );
  const response = await stream
    .on("citation", (citation) => {
      const id = citation.url.match(/\/status\/(\d+)/)?.[1];
      if (id) cited.add(id);
    })
    .done();
  const { posts } = response.toJson() as { posts: Post[] };
  // Grok cites every post it got from X Search, so keeping only cited posts rules out made-up ones.
  return posts.filter((post) => cited.has(post.post_id));
}

async function filterPosts(posts: Post[], ticker: string, signal?: AbortSignal): Promise<Post[]> {
  const response = await grok().responses.create(
    {
      model: "grok-4.7",
      reasoning: { effort: "low" },
      input: [
        {
          role: "system",
          content: `You pick out X posts that speak to the market mood for ${ticker}: opinions, reactions, or news with a clear take on that ticker. Leave out ads, spam, vague hype, and posts that are mainly about something else. Return the IDs of the posts worth keeping, or an empty list.`,
        },
        { role: "user", content: JSON.stringify(posts) },
      ],
      text: { format: { type: "json_schema", name: "filtered_posts", schema: FILTER_SCHEMA } },
    },
    { signal },
  );
  const { post_ids } = response.toJson() as { post_ids: string[] };
  return posts.filter((post) => post_ids.includes(post.post_id));
}

async function scoreMood(posts: Post[], ticker: string, on: MoodEvents, signal?: AbortSignal): Promise<Mood> {
  const stream = await grok().responses.create(
    {
      model: "grok-4.7",
      reasoning: { effort: "low" },
      input: [
        {
          role: "system",
          content: `Score the market mood toward ${ticker} in these X posts from -1 (bearish) to 1 (bullish), with 0 being neutral. Weigh each post by how clear its mood is and how prominent its author is, and base the score only on these posts. Explain the score briefly and list the posts that influenced it most.`,
        },
        { role: "user", content: JSON.stringify(posts) },
      ],
      text: { format: { type: "json_schema", name: "mood", schema: MOOD_SCHEMA } },
      stream: true,
    },
    { signal },
  );
  const response = await stream.on("reasoning", (text) => on.reasoning?.(text)).done();
  const mood = response.toJson() as Omit<Mood, "label">;
  // The schema's minimum and maximum aren't enforced, and Grok sometimes scores past -1 or 1, so the score is clamped.
  const score = Math.min(1, Math.max(-1, mood.score));
  return { ...mood, score, label: moodLabel(score) };
}
