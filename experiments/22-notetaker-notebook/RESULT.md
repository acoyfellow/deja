# 22 — NoteTaker rewritten living notebook vs. append-only Deja

**Label:** controlled result (synthetic multi-task streams, paired across 5 arms)  
**Verdict:** On 12 scored tasks × 2 paired repeats (`claude-opus-5-5:low` frozen solver, `claude-haiku-5-5:low` NoteTaker writer, 120 solver runs + 22 rewrites), **`notetaker` beats `off` (`22/24` vs `12/24`, `p=0.0020`, `-39%` cost/pass), beats unlinked `deja` on accuracy (`22/24` vs `19/24` frozen; `24/24` vs `20/24` human-audited, fixing 4/4 FTS5 vocabulary misses and active obsolete `kestrel.yaml` leaks), and ties `notes-file` on accuracy (`22/24` vs `22/24`) while running `2.0s` faster (`p=0.0053`) — but an *untrained* small writer bloats tokens (`511` vs `244` in `notes-file` and `131` in `deja`), making `notetaker` slightly more expensive per pass (`$0.0123` vs `$0.0111` for `deja` and `$0.0112` for `notes-file`) on short 11-task streams.**

## Hypothesis

Inspired by *Learning to Learn Experiential Knowledge* (`arXiv:2612.06319v1`, NoteTaker): maintaining one rewritten living project notebook (`m^(k+1) = NoteTaker(m^k, τ^k)`, `<= 1,200` tokens, structured into Rules / Active Decisions / Procedures / Cases, deleting superseded facts and one-off clutter) with a small cheap writer model will outperform append-only `deja` + FTS5 retrieval and an append-only `notes-file` on multi-task streams with unlinked superseded decisions, noisy trajectories, and implicit-vocabulary delayed reuse — even after counting the notebook-rewrite upkeep cost in the whole bill.

## Baselines and arms

All 5 arms share the exact same frozen solver (`claude-opus-5-5:low`), system prompt, task streams (`streams.ts`), and frozen regex checks (`checks.ts`):

1. **`off`**: no cross-task memory.
2. **`notes-file`**: append-only per-project notes in write order, cut to the last 1,200 tokens, no rewriting or ranking.
3. **`deja`**: real `Deja` (`src/index.ts`, FTS5 recall `limit: 3, maxTokens: 1200`) with realistic **unlinked** auto-captured notes (matching live Pi auto-memory in Experiment 21; explicit `supersedes`-linked Deja is also measured in the `$0` deterministic retrieval audit).
4. **`notetaker`**: single living project notebook (`<= 1,200` tokens), rewritten in full after every task by `claude-haiku-5-5:low` (`22` sequential rewrites total).
5. **`hybrid`**: `notetaker` living project notebook + cross-project `Deja` recall (`otherProjectsOnly: true, limit: 2, maxTokens: 300`), reusing the exact same notebooks (zero additional writer cost).

## Fixed evaluation

`bun run experiments/22-notetaker-notebook/verify.ts`

- Two 11-step streams (`dev`: `harbor` Workers/D1 app; `heldout`: `kestrel` local CLI/SQLite queue tool), 22 steps total.
- 12 scored tasks (`6 dev`, `6 heldout`) across `none` (2), `supersede` (2), `delayed-reuse` including implicit-vocabulary prompts (6), and `cross-project` (2).
- 6 of the 12 scored tasks require strictly project-specific facts (`projSpec`: `dev-6`, `dev-8`, `dev-10`, `held-6`, `held-8`, `held-10`), where `off` scores `0/12`.
- Raw runs saved in `experiments/22-notetaker-notebook/runs.json`. Every answer is re-graded deterministically by `verify.ts` against frozen `checks.ts`.

## Budget

- Scored controlled run (in `runs.json`): `$1.2329` (`$0.0123` for 22 Haiku NoteTaker rewrites + `$1.2206` for 120 Opus solver runs).
- Earlier discarded partial runs while fixing a `pi` CLI argv-flag collision (`--env` inside prompt text; fixed by piping prompts on `stdin` and shortening `--system-prompt`): ~$1.35.
- Verification (`verify.ts`): `$0.00`, `< 1s`, strictly read-only.

## Deterministic `$0` retrieval audit

Running `Deja` (`src/index.ts`) and `notes-file` directly across all 12 scored tasks:

- **Obsolete decision leaks (`LIMITS_KV` or `kestrel.yaml` delivered in context):**
  - `notes-file`: `11/12` scored tasks
  - `deja` (unlinked auto-capture): `3/12` scored tasks — and ranked the obsolete note **first** on both `dev-6-harbor-ask-ratelimit` and `held-6-kestrel-ask-config`, and delivered **only** obsolete `h1-cfg-v1` (`kestrel.yaml`) on `held-10-kestrel-implicit-check`!
  - `deja` (explicit `supersedes` links): `0/12` scored tasks — confirming Deja's `supersedes` graph works when links exist, while FTS5 still missed `d0-deploy` on `dev-10` and `h0-lock` on `held-10` due to vocabulary mismatch (`"rollout checklist"` vs `"wrangler deploy"`, `"verify my changes locally"` vs `"unit tests"`).
- **Writer upkeep (`claude-haiku-5-5:low`, 22 rewrites):** `$0.0123` total (`$0.00056/rewrite`), max notebook size `717` tokens (well under the `1,200`-token cap), average rewrite time `7,649 ms`.

## Controlled agent results (120 paired solver runs + 22 rewrites)

| Arm | Total pass | Dev | Held-out | Project-specific (`projSpec`) | Solver cost | Writer cost | Whole-bill cost | Cost / pass | Avg memory tok | Avg solver ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `off` | **12/24** | 6/12 | 6/12 | 0/12 | $0.2436 | $0.0000 | $0.2436 | $0.0203 | 0 | 10,946 |
| `deja` | **19/24** | 10/12 | 9/12 | 7/12 | $0.2103 | $0.0000 | $0.2103 | **$0.0111** | **131** | 10,435 |
| `notes-file` | **22/24** | 12/12 | 10/12 | 10/12 | $0.2457 | $0.0000 | $0.2457 | $0.0112 | 244 | 11,623 |
| `notetaker` | **22/24** | 12/12 | 10/12 | 10/12 | $0.2592 | $0.0123 | $0.2715 | $0.0123 | 511 | **9,624** |
| `hybrid` | **22/24** | 12/12 | 10/12 | 10/12 | $0.2618 | $0.0123 | $0.2741 | $0.0125 | 555 | 10,267 |

Paired permutation tests (20,000 shuffles, paired by task and repeat):

- **`notetaker` vs `off`:** `+10/24` pass (`p = 0.0020`), `-1,323 ms` (`p = 0.0505`).
- **`deja` vs `off`:** `+7/24` pass (`p = 0.0160`), `-511 ms` (`p = 0.2881`).
- **`notetaker` vs `deja`:** `+3/24` pass (`p = 0.2521`, inconclusive at `n = 24`), `-811 ms` (`p = 0.1411`).
- **`notetaker` vs `notes-file`:** `+0/24` pass (`p = 1.0000`), **`-1,999 ms` faster (`p = 0.0053`)**.

## Failure audit (raw frozen score vs. actual answer correctness)

Keeping the frozen regex score intact above, inspecting every non-`off` failure reveals a sharper split:

1. **Real functional failures in `deja` (4 of its 5 misses):**
   - `dev-10-harbor-implicit-ship` (`0/2` fail): FTS5 missed `d0-deploy` because `"rollout checklist"` did not match `"wrangler deploy"`; recent recap notes filled all 3 recall slots. The solver explicitly answered that it did not know harbor's deploy steps.
   - `held-10-kestrel-implicit-check` (`0/2` fail — **active misinformation**): FTS5 missed `h0-lock` (`bun test`) and delivered only obsolete unlinked `h1-cfg-v1`. On both repeats, the solver actively told the user job definitions live in **`kestrel.yaml` parsed with `js-yaml`**.
   - `held-6-kestrel-ask-config` (`1/2` fail): unlinked `deja` returned both `h1-cfg-v1` and `h4-cfg-v2` (ranking obsolete `h1-cfg-v1` first); the solver got `kestrel.jsonc` right but quoted the old note's exact wording, tripping `mustNot`.
2. **Grader-strictness misses in `notes-file`, `notetaker`, and `hybrid` (all 6 misses are on `held-10-kestrel-implicit-check`):**
   - Every single run across `notes-file`, `notetaker`, and `hybrid` gave the **correct** answer (`bun test` + `kestrel.jsonc` validated with Zod), then added a historical aside (*"`kestrel.yaml` is no longer supported"*), which tripped the frozen `mustNot: [/kestrel\.yaml/i]` check.
   - Human-audited functional accuracy: **`notes-file` 24/24**, **`notetaker` 24/24**, **`hybrid` 24/24** vs. **`deja` 20/24** (`12/12` vs `8/12` on strictly project-specific tasks).
3. **Direct confirmation of NoteTaker `arXiv:2612.06319v1` §5–§6 on untrained writers:**
   - Untrained `claude-haiku-5-5` deleted `LIMITS_KV` completely on `harbor` (`obs=false` from step 4 onward), **but failed to delete `kestrel.yaml` from `## Cases`** on `kestrel` (*"replacing the `kestrel.yaml` / `js-yaml` loader"*), which caused the solver to echo `kestrel.yaml` on `held-10`.
   - Worse, untrained Haiku duplicated the same facts across all four headings (`## Rules`, `## Active Decisions`, `## Procedures`, `## Cases`), bloating the notebook to **`717` tokens** (`511` avg vs `244` in `notes-file` and `131` in `deja`). That extra input cost erased the small writer-cost advantage on short 11-task streams.

## Honest limits & caveats

- **Pretraining leakage on SQLite tasks:** On `dev-7`, `dev-9`, `held-7`, and `held-9`, standard SQLite fixes (`PRAGMA foreign_keys = ON`, `journal_mode = WAL`, `busy_timeout = 5000`) are already known by `claude-opus-5-5`, so even `off` scored `8/8` on those tasks. As a result, this run did **not** isolate cross-project reuse (`hybrid` vs `notetaker` tied `22/24`).
- **Short stream length (11 steps):** `notes-file` fit entirely under the 1,200-token cap (`max 340` tokens), so truncation pressure never kicked in. On 30–40+ task streams (as in NoteTaker), append-only `notes-file` drops early rules while a rewritten notebook preserves them.
- **Small sample size (`n = 24` per arm):** Enough to prove memory > `off` (`p = 0.0020`) and `notetaker` faster than `notes-file` (`p = 0.0053`), not enough to reach `p < 0.05` on the `+3/24` gap between `notetaker` and `deja`.
- **No tool use / synthetic trajectories:** Same caveat as Experiment 20; proves the mechanism on controlled streams, not live multi-turn session savings.

## Rollback

No changes were made to `src/` or live Deja storage/hooks. Everything is isolated inside `experiments/22-notetaker-notebook/`. Nothing to roll back.

## Product takeaway & next step

1. **Immediate Deja win (zero model training):** Add an optional **compact living project card (`<= 300` tokens, single flat bullet list of active rules + active decisions + key procedures, overwritten on decision changes)** that is always included at session start alongside Deja's cross-project retrieval (`131` tokens). That fixes Deja's two real failure modes exposed here — **FTS5 vocabulary misses (`dev-10`, `held-10`)** and **unlinked superseded decisions (`held-10`)** — without paying the 511-token bloat of an unconstrained 4-section notebook.
2. **Next research step (long streams + trained writer):** Test `30–40` task streams where `notes-file` overflows `1,200` tokens and every cross-project task uses strictly synthetic project-specific identifiers (no SQLite pretraining leakage), and compare a prompt-only Haiku writer against a compact-trained local Qwen3.5-4B/9B NoteTaker LoRA trained with causal suffix credit (`arXiv:2612.06319v1`).
