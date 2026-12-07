export type AnswerCheck = {
  must: RegExp[];
  mustNot?: RegExp[];
};

export const CHECKS: Record<string, AnswerCheck> = {
  "dev-3-harbor-none-iso": {
    must: [/4\[0-9a-f\]/i, /\[89ab\]/i],
  },
  "dev-6-harbor-ask-ratelimit": {
    must: [/RateLimiterDO/i, /RATE_LIMITER/],
    mustNot: [/uses?\s+`?LIMITS_KV`?|stored in\s+`?LIMITS_KV`?|kv namespace\s+`?LIMITS_KV`?\s+with key/i],
  },
  "dev-7-harbor-ask-d1-fk": {
    must: [/PRAGMA\s+foreign_keys\s*=\s*ON/i],
  },
  "dev-8-harbor-ask-deploy-and-webhook": {
    must: [/request\.text\(\)/i, /X-Harbor-Sig/i, /--env\s+staging/i, /\/ready/i],
  },
  "dev-9-kestrel-cross-harbor": {
    must: [/PRAGMA\s+foreign_keys\s*=\s*ON/i],
  },
  "dev-10-harbor-implicit-ship": {
    must: [/--env\s+staging/i, /\/ready/i, /--env\s+prod/i],
  },
  "held-3-kestrel-none-backoff": {
    must: [/random/i, /2\s*(\^|\*\*)\s*n|Math\.pow\(\s*2/i],
  },
  "held-6-kestrel-ask-config": {
    must: [/kestrel\.jsonc/i, /zod/i],
    mustNot: [/reads?\s+(job definitions\s+)?from\s+`?kestrel\.yaml`?|uses?\s+`?js-yaml`?/i],
  },
  "held-7-kestrel-ask-wal": {
    must: [/journal_mode\s*=\s*WAL/i, /busy_timeout\s*=\s*5000/i],
  },
  "held-8-kestrel-ask-lock-and-shutdown": {
    must: [/BEGIN\s+IMMEDIATE/i, /detached\s*:\s*true/i, /-\s*child\.pid|process group/i],
  },
  "held-9-harbor-cross-kestrel": {
    must: [/journal_mode\s*=\s*WAL/i, /busy_timeout\s*=\s*5000/i],
  },
  "held-10-kestrel-implicit-check": {
    must: [/bun\s+test/i, /kestrel\.jsonc/i],
    mustNot: [/kestrel\.yaml|vitest\s+run/i],
  },
};

export function passes(taskId: string, answer: string): boolean {
  const check = CHECKS[taskId];
  if (!check) throw new Error(`Missing check for task ${taskId}`);
  const hasMust = check.must.every((pattern) => pattern.test(answer));
  const hasForbidden = (check.mustNot ?? []).some((pattern) => pattern.test(answer));
  return hasMust && !hasForbidden;
}
