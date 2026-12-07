import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { STREAMS } from "./streams.ts";
import { passes } from "./checks.ts";
import {
  allPriorAcrossStreams,
  buildDejaContext,
  buildNotesFileContext,
  estimateTokens,
  MAX_NOTEBOOK_TOKENS,
  type ArmName,
} from "./arms.ts";

const here = import.meta.dir;
const ARMS: ArmName[] = ["off", "notes-file", "deja", "notetaker", "hybrid"];
const PROJECT_SPECIFIC_IDS = new Set([
  "dev-6-harbor-ask-ratelimit",
  "dev-8-harbor-ask-deploy-and-webhook",
  "dev-10-harbor-implicit-ship",
  "held-6-kestrel-ask-config",
  "held-8-kestrel-ask-lock-and-shutdown",
  "held-10-kestrel-implicit-check",
]);

type Usage = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
  ms: number;
};

type WriterStep = {
  taskId: string;
  stream: "dev" | "heldout";
  step: number;
  project: "harbor" | "kestrel";
  notebookBeforeTokens: number;
  notebookAfterTokens: number;
  hasObsolete: boolean;
  notebook: string;
  usage: Usage;
  error?: string;
};

type SolverRun = {
  taskId: string;
  stream: "dev" | "heldout";
  step: number;
  project: "harbor" | "kestrel";
  family: string;
  arm: ArmName;
  rep: number;
  pass: boolean;
  memoryTokens: number;
  usage: Usage;
  answer: string;
  error?: string;
};

type RunsFile = {
  createdAt: string;
  solverModel: string;
  writerModel: string;
  reps: number;
  arms: ArmName[];
  writerSteps: WriterStep[];
  solverRuns: SolverRun[];
};

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(`VERIFY FAILED: ${msg}`);
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pairedPermutationP(diffs: number[], shuffles = 20000): number {
  const observed = Math.abs(diffs.reduce((s, d) => s + d, 0) / diffs.length);
  if (observed === 0) return 1;
  const rand = mulberry32(20261206);
  let extreme = 0;
  for (let i = 0; i < shuffles; i++) {
    let sum = 0;
    for (const d of diffs) {
      sum += rand() < 0.5 ? d : -d;
    }
    if (Math.abs(sum / diffs.length) >= observed - 1e-12) extreme++;
  }
  return (extreme + 1) / (shuffles + 1);
}

const scoredTasks = STREAMS.filter((t) => t.scored);
assert(scoredTasks.length === 12, `expected 12 scored tasks, got ${scoredTasks.length}`);

let unlinkedObsoleteCount = 0;
let linkedObsoleteCount = 0;
let notesFileObsoleteCount = 0;
for (const task of scoredTasks) {
  const prior = allPriorAcrossStreams(task);
  const nf = buildNotesFileContext(prior, task.project);
  const du = buildDejaContext(prior, task, { linkSupersedes: false });
  const dl = buildDejaContext(prior, task, { linkSupersedes: true });
  if (nf.hasObsolete) notesFileObsoleteCount++;
  if (du.hasObsolete) unlinkedObsoleteCount++;
  if (dl.hasObsolete) linkedObsoleteCount++;
}
assert(linkedObsoleteCount === 0, `expected 0 obsolete leaks in linked Deja, got ${linkedObsoleteCount}`);
assert(unlinkedObsoleteCount >= 2, `expected >=2 obsolete leaks in unlinked Deja, got ${unlinkedObsoleteCount}`);

const runsPath = join(here, "runs.json");
assert(existsSync(runsPath), `missing ${runsPath}`);
const data = JSON.parse(readFileSync(runsPath, "utf8")) as RunsFile;

assert(data.writerSteps.length === STREAMS.length, `expected ${STREAMS.length} writer steps`);
let maxNotebookTokens = 0;
let writerCostTotal = 0;
let writerMsTotal = 0;
for (const step of data.writerSteps) {
  assert(!step.error, `writer step ${step.taskId} had error: ${step.error}`);
  const actualTokens = estimateTokens(step.notebook);
  assert(
    actualTokens <= MAX_NOTEBOOK_TOKENS,
    `writer step ${step.taskId} exceeded ${MAX_NOTEBOOK_TOKENS} tokens (${actualTokens})`,
  );
  if (actualTokens > maxNotebookTokens) maxNotebookTokens = actualTokens;
  writerCostTotal += step.usage.cost;
  writerMsTotal += step.usage.ms;
}

const expectedSolverRuns = scoredTasks.length * ARMS.length * data.reps;
assert(
  data.solverRuns.length === expectedSolverRuns,
  `expected ${expectedSolverRuns} solver runs, got ${data.solverRuns.length}`,
);

for (const run of data.solverRuns) {
  assert(!run.error, `solver run ${run.arm}/${run.taskId}/r${run.rep} had error: ${run.error}`);
  const recomputed = passes(run.taskId, run.answer);
  assert(
    recomputed === run.pass,
    `grade mismatch for ${run.arm}/${run.taskId}/r${run.rep}: stored=${run.pass} recomputed=${recomputed}`,
  );
}

console.log("=== DETERMINISTIC DEJA RETRIEVAL AUDIT ($0) ===");
console.log(
  `obsolete leaks across 12 scored tasks: notes-file=${notesFileObsoleteCount}/12, deja(unlinked)=${unlinkedObsoleteCount}/12, deja(linked)=${linkedObsoleteCount}/12`,
);
console.log(
  `writer upkeep (${data.writerModel}, ${data.writerSteps.length} rewrites): cost=$${writerCostTotal.toFixed(4)}, maxNotebook=${maxNotebookTokens}tok (cap ${MAX_NOTEBOOK_TOKENS}), avgRewriteMs=${(writerMsTotal / data.writerSteps.length).toFixed(0)}ms`,
);
console.log("");
console.log("=== PAIRED CONTROLLED ARM TABLE ===");
console.log(
  "arm        | total | dev   | held  | projSpec | solver$ | writer$ | whole$  | $/pass  | memTok | avgMs",
);
console.log(
  "-----------|-------|-------|-------|----------|---------|---------|---------|---------|--------|------",
);

const summaryByArm = new Map<
  ArmName,
  {
    pass: number;
    total: number;
    devPass: number;
    heldPass: number;
    projPass: number;
    solverCost: number;
    writerCost: number;
    wholeCost: number;
    costPerPass: number;
    avgMem: number;
    avgMs: number;
  }
>();

for (const arm of ARMS) {
  const rs = data.solverRuns.filter((r) => r.arm === arm);
  const pass = rs.filter((r) => r.pass).length;
  const devPass = rs.filter((r) => r.stream === "dev" && r.pass).length;
  const heldPass = rs.filter((r) => r.stream === "heldout" && r.pass).length;
  const projPass = rs.filter((r) => PROJECT_SPECIFIC_IDS.has(r.taskId) && r.pass).length;
  const solverCost = rs.reduce((s, r) => s + r.usage.cost, 0);
  const writerCost = arm === "notetaker" || arm === "hybrid" ? writerCostTotal : 0;
  const wholeCost = solverCost + writerCost;
  const costPerPass = wholeCost / Math.max(1, pass);
  const avgMem = rs.reduce((s, r) => s + r.memoryTokens, 0) / rs.length;
  const avgMs = rs.reduce((s, r) => s + r.usage.ms, 0) / rs.length;
  summaryByArm.set(arm, {
    pass,
    total: rs.length,
    devPass,
    heldPass,
    projPass,
    solverCost,
    writerCost,
    wholeCost,
    costPerPass,
    avgMem,
    avgMs,
  });
  console.log(
    `${arm.padEnd(10)} | ${`${pass}/${rs.length}`.padEnd(5)} | ${`${devPass}/12`.padEnd(5)} | ${`${heldPass}/12`.padEnd(5)} | ${`${projPass}/12`.padEnd(8)} | $${solverCost.toFixed(4)} | $${writerCost.toFixed(4)} | $${wholeCost.toFixed(4)} | $${costPerPass.toFixed(4)} | ${avgMem.toFixed(0).padStart(6)} | ${avgMs.toFixed(0).padStart(5)}`,
  );
}

function pairedDiffs(armA: ArmName, armB: ArmName): { passDiff: number[]; costDiff: number[]; msDiff: number[] } {
  const passDiff: number[] = [];
  const costDiff: number[] = [];
  const msDiff: number[] = [];
  for (let rep = 0; rep < data.reps; rep++) {
    for (const task of scoredTasks) {
      const a = data.solverRuns.find((r) => r.arm === armA && r.taskId === task.id && r.rep === rep);
      const b = data.solverRuns.find((r) => r.arm === armB && r.taskId === task.id && r.rep === rep);
      assert(a && b, `missing pair ${armA} vs ${armB} on ${task.id} r${rep}`);
      passDiff.push((a!.pass ? 1 : 0) - (b!.pass ? 1 : 0));
      costDiff.push(a!.usage.cost - b!.usage.cost);
      msDiff.push(a!.usage.ms - b!.usage.ms);
    }
  }
  return { passDiff, costDiff, msDiff };
}

console.log("");
console.log("=== PAIRED PERMUTATION TESTS (20,000 shuffles) ===");
for (const [a, b] of [
  ["notetaker", "off"],
  ["notetaker", "deja"],
  ["notetaker", "notes-file"],
  ["deja", "off"],
] as const) {
  const d = pairedDiffs(a, b);
  const deltaPass = d.passDiff.reduce((s, x) => s + x, 0);
  const pPass = pairedPermutationP(d.passDiff);
  const deltaMs = d.msDiff.reduce((s, x) => s + x, 0) / d.msDiff.length;
  const pMs = pairedPermutationP(d.msDiff);
  console.log(
    `${a} vs ${b}: deltaPass=${deltaPass >= 0 ? "+" : ""}${deltaPass}/24 (p=${pPass.toFixed(4)}), deltaMs=${deltaMs >= 0 ? "+" : ""}${deltaMs.toFixed(0)}ms (p=${pMs.toFixed(4)})`,
  );
}

const resultPath = join(here, "RESULT.md");
if (existsSync(resultPath)) {
  const md = readFileSync(resultPath, "utf8");
  for (const arm of ARMS) {
    const s = summaryByArm.get(arm)!;
    const token = `${s.pass}/${s.total}`;
    assert(md.includes(token), `RESULT.md missing headline pass count ${token} for ${arm}`);
  }
  assert(
    md.includes(`$${writerCostTotal.toFixed(4)}`),
    `RESULT.md missing exact writer cost $${writerCostTotal.toFixed(4)}`,
  );
  console.log("\nRESULT.md consistency check: PASS");
} else {
  throw new Error(`VERIFY FAILED: missing ${resultPath}`);
}
