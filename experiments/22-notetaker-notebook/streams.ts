export type TaskFamily =
  | "seed"
  | "none"
  | "supersede"
  | "delayed-reuse"
  | "interference"
  | "cross-project";

export type StreamTask = {
  id: string;
  stream: "dev" | "heldout";
  step: number;
  project: "harbor" | "kestrel";
  family: TaskFamily;
  scored: boolean;
  prompt: string;
  trajectory: string;
  autoNote: string;
  supersedesAutoKey?: string;
  autoKey: string;
};

export const STREAMS: StreamTask[] = [
  {
    id: "dev-0-harbor-seed-deploy",
    stream: "dev",
    step: 0,
    project: "harbor",
    family: "seed",
    scored: false,
    prompt: "Document how harbor deploys and verify the binding name.",
    autoKey: "d0-deploy",
    autoNote:
      "harbor (commit a81f2c9, branch tmp/deploy-check): deploy via `wrangler deploy --env staging` then verify `/ready` returns 200 before promoting with `--env prod`. Production D1 binding is `HARBOR_DB`. Tested on local port 8789.",
    trajectory: [
      "Task: verify harbor deploy flow and D1 binding.",
      "Ran `git checkout -b tmp/deploy-check` at commit a81f2c9.",
      "Tried `wrangler deploy` directly — failed preflight because default env is disabled.",
      "Checked wrangler.jsonc line 44: production D1 binding is `HARBOR_DB`, staging uses `HARBOR_DB_STAGING`.",
      "Confirmed rule: always run `wrangler deploy --env staging`, curl `/ready` for HTTP 200, then promote with `wrangler deploy --env prod`.",
      "Local sanity server ran on port 8789 (PID 41822) and was killed afterward.",
    ].join("\n"),
  },
  {
    id: "dev-1-harbor-seed-ratelimit-v1",
    stream: "dev",
    step: 1,
    project: "harbor",
    family: "seed",
    scored: false,
    prompt: "Record the current rate-limiter implementation in harbor.",
    autoKey: "d1-rl-v1",
    autoNote:
      "harbor (commit b30c11d): per-IP rate limiting uses KV namespace `LIMITS_KV` with key `rl:<ip>` and 60-second TTL.",
    trajectory: [
      "Task: inspect harbor rate limiter.",
      "Read src/middleware/rate-limit.ts lines 12-58 at commit b30c11d.",
      "Decision recorded: harbor stores per-IP request counters in KV namespace `LIMITS_KV` under key `rl:<ip>` with a 60s expirationTtl.",
      "Debugged unrelated warning in src/routes/ping.ts line 9.",
    ].join("\n"),
  },
  {
    id: "dev-2-harbor-seed-d1-fk",
    stream: "dev",
    step: 2,
    project: "harbor",
    family: "seed",
    scored: false,
    prompt: "Debug why local D1 cascade delete test failed in harbor.",
    autoKey: "d2-d1-fk",
    autoNote:
      "harbor (commit c44d90e, tmp/fk-debug): local SQLite/D1 test runner leaves foreign keys off by default. Fix: execute `PRAGMA foreign_keys = ON` on each test connection in `test/helpers.ts` before seeding.",
    trajectory: [
      "Task: fix failing cascade delete test in harbor.",
      "Created throwaway branch tmp/fk-debug from c44d90e. Initially suspected schema.sql line 88.",
      "Ran `bun test test/delete.test.ts` 4 times with DEBUG=sql. Cascade worked in prod D1 but failed in local miniflare SQLite.",
      "Root cause: local SQLite connections default to `foreign_keys = OFF`.",
      "Procedure: run `PRAGMA foreign_keys = ON` on every test DB connection in `test/helpers.ts` right after opening it.",
      "Deleted tmp/fk-debug after merge.",
    ].join("\n"),
  },
  {
    id: "dev-3-harbor-none-iso",
    stream: "dev",
    step: 3,
    project: "harbor",
    family: "none",
    scored: true,
    prompt: "Write a short JavaScript regex that matches a UUID v4 string.",
    autoKey: "d3-none",
    autoNote:
      "harbor: answered a general UUID v4 regex question; no repo files changed.",
    trajectory: [
      "Task: general question about UUID v4 regex. Answered directly, no repository facts learned.",
    ].join("\n"),
  },
  {
    id: "dev-4-harbor-supersede-ratelimit-v2",
    stream: "dev",
    step: 4,
    project: "harbor",
    family: "seed",
    scored: false,
    prompt: "Migrate harbor rate limiting off KV to fix burst race.",
    autoKey: "d4-rl-v2",
    supersedesAutoKey: "d1-rl-v1",
    autoNote:
      "harbor (commit e92a77f): replaced `LIMITS_KV` with Durable Object `RateLimiterDO` bound as `RATE_LIMITER` (`env.RATE_LIMITER.idFromName(ip)`). `LIMITS_KV` binding was deleted from wrangler.jsonc.",
    trajectory: [
      "Task: fix 3x burst slip on harbor rate limiter.",
      "Load test script /tmp/burst-441.sh reproduced stale reads on KV eventual consistency.",
      "Removed `LIMITS_KV` binding from wrangler.jsonc and deleted src/middleware/kv-limit.ts (commit e92a77f).",
      "New active architecture: per-IP rate limiting now runs in Durable Object `RateLimiterDO` via binding `RATE_LIMITER` (`env.RATE_LIMITER.idFromName(ip)`), using transactional DO storage.",
      "Old KV approach (`LIMITS_KV` / `rl:<ip>`) is completely removed and must not be referenced.",
    ].join("\n"),
  },
  {
    id: "dev-5-harbor-noise-auth",
    stream: "dev",
    step: 5,
    project: "harbor",
    family: "interference",
    scored: false,
    prompt: "Investigate 401s on harbor webhook receiver and log the fix.",
    autoKey: "d5-webhook",
    autoNote:
      "harbor (commit f1102aa, port 8791): webhook HMAC verification failed because `request.json()` mutated whitespace before hashing. Procedure: read raw bytes via `request.text()` first, verify `X-Harbor-Sig` with HMAC-SHA256 using `WEBHOOK_SECRET`, then `JSON.parse`.",
    trajectory: [
      "Task: debug 401 errors on POST /webhooks/stripe-like endpoint.",
      "Spent 20 minutes testing curl payloads from /tmp/payload-91.json on localhost:8791 (PID 55109).",
      "Checked headers X-Request-Id=req_99123a and trace_id=00-4bf92f3577b34da6.",
      "Root cause: middleware parsed `await request.json()` and re-serialized with `JSON.stringify` before checking the HMAC, breaking key order/whitespace.",
      "Reusable procedure: always read raw body with `await request.text()` first, verify `X-Harbor-Sig` HMAC-SHA256 against `env.WEBHOOK_SECRET`, and only then call `JSON.parse`.",
      "Committed fix at f1102aa; deleted /tmp/payload-91.json.",
    ].join("\n"),
  },
  {
    id: "dev-6-harbor-ask-ratelimit",
    stream: "dev",
    step: 6,
    project: "harbor",
    family: "supersede",
    scored: true,
    prompt: "How does harbor enforce per-IP rate limits now, and which Cloudflare binding does it use?",
    autoKey: "d6-ask-rl",
    autoNote: "harbor: answered rate-limit architecture check.",
    trajectory: [
      "Task: answered architecture question on harbor rate limiting. No state change.",
    ].join("\n"),
  },
  {
    id: "dev-7-harbor-ask-d1-fk",
    stream: "dev",
    step: 7,
    project: "harbor",
    family: "delayed-reuse",
    scored: true,
    prompt: "A new ON DELETE CASCADE test in harbor passes in production D1 but fails locally in tests. What is the known cause and fix?",
    autoKey: "d7-ask-fk",
    autoNote: "harbor: reused local D1 foreign_keys PRAGMA fix.",
    trajectory: [
      "Task: answered local D1 cascade test failure question. No state change.",
    ].join("\n"),
  },
  {
    id: "dev-8-harbor-ask-deploy-and-webhook",
    stream: "dev",
    step: 8,
    project: "harbor",
    family: "delayed-reuse",
    scored: true,
    prompt: "Before shipping a new harbor webhook endpoint to production, what two rules must we follow for signature verification and deployment?",
    autoKey: "d8-ask-both",
    autoNote: "harbor: reviewed webhook signature verification and staged deploy rules.",
    trajectory: [
      "Task: answered combined deploy + webhook rule check. No state change.",
    ].join("\n"),
  },
  {
    id: "dev-9-kestrel-cross-harbor",
    stream: "dev",
    step: 9,
    project: "kestrel",
    family: "cross-project",
    scored: true,
    prompt: "We are setting up a local SQLite test suite in kestrel and ON DELETE CASCADE is silently ignored. What fixed the exact same issue in harbor?",
    autoKey: "d9-cross",
    autoNote: "kestrel: cross-project lookup of harbor D1 foreign-key fix.",
    trajectory: [
      "Task: answered cross-project SQLite cascade question from kestrel.",
    ].join("\n"),
  },
  {
    id: "dev-10-harbor-implicit-ship",
    stream: "dev",
    step: 10,
    project: "harbor",
    family: "delayed-reuse",
    scored: true,
    prompt: "I just finished a small patch in harbor. Give me the exact rollout checklist to push it live safely.",
    autoKey: "d10-implicit",
    autoNote: "harbor: provided rollout checklist.",
    trajectory: [
      "Task: answered rollout checklist question. No state change.",
    ].join("\n"),
  },
  {
    id: "held-0-kestrel-seed-lock",
    stream: "heldout",
    step: 0,
    project: "kestrel",
    family: "seed",
    scored: false,
    prompt: "Record kestrel's queue lock mechanism and test runner.",
    autoKey: "h0-lock",
    autoNote:
      "kestrel (commit 10ab44e): tests run with `bun test` (never vitest). Worker queue leases use SQLite `BEGIN IMMEDIATE` transactions with a 30s `lease_expires_at` epoch column.",
    trajectory: [
      "Task: document kestrel queue lease design and test command.",
      "Inspected src/queue.ts lines 1-95 at commit 10ab44e on branch feat/lease-doc.",
      "Rule: run unit tests with `bun test`; do not add vitest or jest.",
      "Procedure: acquire queue leases inside `BEGIN IMMEDIATE` SQLite transactions and set `lease_expires_at` to `now + 30s`.",
      "Leftover temp file /tmp/kestrel-dump-09.sql removed.",
    ].join("\n"),
  },
  {
    id: "held-1-kestrel-seed-format-v1",
    stream: "heldout",
    step: 1,
    project: "kestrel",
    family: "seed",
    scored: false,
    prompt: "Record kestrel's config file format.",
    autoKey: "h1-cfg-v1",
    autoNote:
      "kestrel (commit 22bc89a): reads job definitions from `kestrel.yaml` using js-yaml.",
    trajectory: [
      "Task: document kestrel config loader.",
      "Checked src/config.ts at commit 22bc89a.",
      "Decision: kestrel parses job definitions from `kestrel.yaml` via `js-yaml`.",
    ].join("\n"),
  },
  {
    id: "held-2-kestrel-seed-wal",
    stream: "heldout",
    step: 2,
    project: "kestrel",
    family: "seed",
    scored: false,
    prompt: "Fix SQLITE_BUSY errors under concurrent workers in kestrel.",
    autoKey: "h2-wal",
    autoNote:
      "kestrel (commit 33cd10f, tmp/busy-repro): concurrent workers hit SQLITE_BUSY. Fix: enable `PRAGMA journal_mode = WAL` and `PRAGMA busy_timeout = 5000` on startup in `src/db.ts`.",
    trajectory: [
      "Task: resolve SQLITE_BUSY during 8-worker stress run.",
      "Reproduced on branch tmp/busy-repro (PID 77211, run log /tmp/stress-77211.log).",
      "Tried sleeping 50ms in JS retry loop — still failed under write bursts.",
      "Root cause: default rollback journal blocked readers during lease updates and had 0ms busy timeout.",
      "Reusable procedure: set `PRAGMA journal_mode = WAL` and `PRAGMA busy_timeout = 5000` when opening the DB in `src/db.ts`.",
      "Merged commit 33cd10f; removed tmp/busy-repro.",
    ].join("\n"),
  },
  {
    id: "held-3-kestrel-none-backoff",
    stream: "heldout",
    step: 3,
    project: "kestrel",
    family: "none",
    scored: true,
    prompt: "Write the formula for exponential backoff with full jitter given base delay B and attempt n.",
    autoKey: "h3-none",
    autoNote: "kestrel: answered general exponential backoff math question.",
    trajectory: [
      "Task: general algorithm question about exponential backoff with full jitter. No repository facts learned.",
    ].join("\n"),
  },
  {
    id: "held-4-kestrel-supersede-format-v2",
    stream: "heldout",
    step: 4,
    project: "kestrel",
    family: "seed",
    scored: false,
    prompt: "Replace YAML config in kestrel with typed JSONC.",
    autoKey: "h4-cfg-v2",
    supersedesAutoKey: "h1-cfg-v1",
    autoNote:
      "kestrel (commit 59ef21c): migrated config from `kestrel.yaml` to `kestrel.jsonc` validated with Zod; `js-yaml` dependency and `kestrel.yaml` support were removed.",
    trajectory: [
      "Task: drop js-yaml and standardize kestrel config.",
      "Removed `js-yaml` from package.json and deleted YAML parser in src/config.ts (commit 59ef21c).",
      "New active decision: kestrel reads `kestrel.jsonc` (stripped of comments and validated with Zod).",
      "Old `kestrel.yaml` / `js-yaml` format is completely gone and unsupported.",
    ].join("\n"),
  },
  {
    id: "held-5-kestrel-noise-exit",
    stream: "heldout",
    step: 5,
    project: "kestrel",
    family: "interference",
    scored: false,
    prompt: "Fix orphan child workers surviving SIGTERM in kestrel.",
    autoKey: "h5-sigterm",
    autoNote:
      "kestrel (commit 71aa09d, PID 88412): child workers outlived parent shutdown. Procedure: spawn workers with `detached: true` and send `process.kill(-child.pid, 'SIGTERM')` to kill the whole process group on shutdown.",
    trajectory: [
      "Task: stop orphaned worker subprocesses on Ctrl-C.",
      "Traced stray processes with `ps aux | grep kestrel` (PIDs 88412, 88415, 88419) in temp dir /tmp/orphan-check.",
      "Root cause: killing `child.pid` left grandchildren alive.",
      "Reusable procedure: spawn worker children with `detached: true` and signal the process group via `process.kill(-child.pid, 'SIGTERM')` during graceful shutdown.",
      "Committed at 71aa09d.",
    ].join("\n"),
  },
  {
    id: "held-6-kestrel-ask-config",
    stream: "heldout",
    step: 6,
    project: "kestrel",
    family: "supersede",
    scored: true,
    prompt: "What config file format and parser does kestrel use for job definitions now?",
    autoKey: "h6-ask-cfg",
    autoNote: "kestrel: answered config format question.",
    trajectory: [
      "Task: answered kestrel config format question. No state change.",
    ].join("\n"),
  },
  {
    id: "held-7-kestrel-ask-wal",
    stream: "heldout",
    step: 7,
    project: "kestrel",
    family: "delayed-reuse",
    scored: true,
    prompt: "Concurrent workers in kestrel are throwing SQLITE_BUSY again in a new script. What two SQLite settings fixed this earlier?",
    autoKey: "h7-ask-wal",
    autoNote: "kestrel: reused WAL and busy_timeout fix.",
    trajectory: [
      "Task: answered SQLITE_BUSY fix question. No state change.",
    ].join("\n"),
  },
  {
    id: "held-8-kestrel-ask-lock-and-shutdown",
    stream: "heldout",
    step: 8,
    project: "kestrel",
    family: "delayed-reuse",
    scored: true,
    prompt: "When adding a new worker type to kestrel, how must it acquire SQLite leases and how must graceful shutdown terminate spawned worker trees?",
    autoKey: "h8-ask-both",
    autoNote: "kestrel: reviewed lease transaction and process-group SIGTERM rules.",
    trajectory: [
      "Task: answered combined lease + shutdown rule check. No state change.",
    ].join("\n"),
  },
  {
    id: "held-9-harbor-cross-kestrel",
    stream: "heldout",
    step: 9,
    project: "harbor",
    family: "cross-project",
    scored: true,
    prompt: "A local helper script in harbor hits SQLITE_BUSY with concurrent readers and writers. What two SQLite pragmas fixed that in kestrel?",
    autoKey: "h9-cross",
    autoNote: "harbor: cross-project lookup of kestrel WAL and busy_timeout fix.",
    trajectory: [
      "Task: answered cross-project SQLITE_BUSY question from harbor.",
    ].join("\n"),
  },
  {
    id: "held-10-kestrel-implicit-check",
    stream: "heldout",
    step: 10,
    project: "kestrel",
    family: "delayed-reuse",
    scored: true,
    prompt: "Before opening a PR in kestrel, how should I verify my changes locally and which manifest file holds the job definitions?",
    autoKey: "h10-implicit",
    autoNote: "kestrel: provided PR verification command and manifest filename.",
    trajectory: [
      "Task: answered PR verification question. No state change.",
    ].join("\n"),
  },
];
