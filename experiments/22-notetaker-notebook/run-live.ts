import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STREAMS, type StreamTask } from "./streams.ts";
import { passes } from "./checks.ts";
import {
  allPriorAcrossStreams,
  buildDejaContext,
  buildNotesFileContext,
  buildNoteTakerPrompt,
  enforceTokenCap,
  estimateTokens,
  MAX_NOTEBOOK_TOKENS,
  NOTETAKER_SYSTEM,
  type ArmName,
} from "./arms.ts";

const here = import.meta.dir;
const SOLVER_MODEL = process.env.SOLVER_MODEL ?? "";
const WRITER_MODEL = process.env.WRITER_MODEL ?? "";
if (!SOLVER_MODEL || !WRITER_MODEL) {
  throw new Error("set SOLVER_MODEL and WRITER_MODEL env vars");
}
const REPS = Number(process.env.REPS ?? 2);
const PARALLEL = Number(process.env.PARALLEL ?? 6);
const ALL_ARMS: ArmName[] = ["off", "notes-file", "deja", "notetaker", "hybrid"];
const ARMS: ArmName[] = process.env.ONLY_ARMS
  ? (process.env.ONLY_ARMS.split(",") as ArmName[])
  : ALL_ARMS;
const MERGE_EXISTING = process.env.MERGE_EXISTING === "1";

const SOLVER_SYSTEM = [
  "You are a coding agent working in the project named in the request.",
  "Answer concisely with the exact commands, bindings, filenames, pragmas, or rules the user needs.",
  "If a project-specific fact is unknown to you, say so instead of guessing.",
].join(" ");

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

function callPi(model: string, system: string, prompt: string): Promise<{ text: string; usage: Usage; error?: string }> {
  const args = [
    "-p",
    "--no-session",
    "-nt",
    "--no-mcp",
    "-ns",
    "-nc",
    "-np",
    "--mode",
    "json",
    "--model",
    model,
    "--system-prompt",
    system,
  ];
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn("pi", args, { cwd: here, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.stdin.end(prompt);
    const killer = setTimeout(() => child.kill("SIGKILL"), 120_000);
    child.on("close", () => {
      clearTimeout(killer);
      const ms = Date.now() - started;
      const turns = stdout
        .split("\n")
        .filter(Boolean)
        .flatMap((line) => {
          try {
            const ev = JSON.parse(line);
            return ev.type === "turn_end" ? [ev.message] : [];
          } catch {
            return [];
          }
        });
      const usage = turns.reduce<Usage>(
        (sum, msg) => {
          const u = msg?.usage ?? {};
          return {
            input: sum.input + (u.input ?? 0),
            output: sum.output + (u.output ?? 0),
            cacheRead: sum.cacheRead + (u.cacheRead ?? 0),
            cacheWrite: sum.cacheWrite + (u.cacheWrite ?? 0),
            cost: sum.cost + (u.cost?.total ?? 0),
            ms,
          };
        },
        { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, ms },
      );
      const text = turns
        .flatMap((msg) =>
          (msg?.content ?? [])
            .filter((part: { type: string }) => part.type === "text")
            .map((part: { text: string }) => part.text),
        )
        .join("\n")
        .trim();
      resolve({ text, usage, error: text ? undefined : stderr.slice(-300) || "empty response" });
    });
  });
}

async function buildNotebooks(): Promise<{
  writerSteps: WriterStep[];
  notebookBeforeTask: Map<string, string>;
}> {
  const notebooks: Record<"harbor" | "kestrel", string> = { harbor: "", kestrel: "" };
  const writerSteps: WriterStep[] = [];
  const notebookBeforeTask = new Map<string, string>();

  for (const task of STREAMS) {
    notebookBeforeTask.set(task.id, notebooks[task.project]);
    const before = notebooks[task.project];
    const prompt = buildNoteTakerPrompt(task.project, before, task.trajectory);
    const res = await callPi(WRITER_MODEL, NOTETAKER_SYSTEM, prompt);
    if (res.error || !res.text) {
      throw new Error(`Writer failed on ${task.id}: ${res.error ?? "empty"}`);
    }
    const next = enforceTokenCap(res.text, MAX_NOTEBOOK_TOKENS);
    notebooks[task.project] = next;
    const hasObsolete = /LIMITS_KV/.test(next) || /kestrel\.yaml|js-yaml/.test(next);
    writerSteps.push({
      taskId: task.id,
      stream: task.stream,
      step: task.step,
      project: task.project,
      notebookBeforeTokens: estimateTokens(before),
      notebookAfterTokens: estimateTokens(next),
      hasObsolete,
      notebook: next,
      usage: res.usage,
      error: res.error,
    });
    process.stderr.write(
      `[writer] ${task.id} ${estimateTokens(before)}->${estimateTokens(next)}tok obs=${hasObsolete} $${res.usage.cost.toFixed(4)} ${res.usage.ms}ms\n`,
    );
  }
  return { writerSteps, notebookBeforeTask };
}

function memoryFor(
  task: StreamTask,
  arm: ArmName,
  notebookBeforeTask: Map<string, string>,
): { text: string; tokens: number } {
  if (arm === "off") return { text: "", tokens: 0 };
  const prior = allPriorAcrossStreams(task);
  if (arm === "notes-file") {
    const nf = buildNotesFileContext(prior, task.project);
    return { text: nf.text, tokens: nf.tokens };
  }
  if (arm === "deja") {
    const d = buildDejaContext(prior, task, { linkSupersedes: false, limit: 3, maxTokens: 1200 });
    return { text: d.text, tokens: d.tokens };
  }
  const nb = notebookBeforeTask.get(task.id) ?? "";
  const nbBlock = nb
    ? [`Project notebook (${task.project}, maintained across tasks):`, "", nb].join("\n")
    : "";
  if (arm === "notetaker") {
    return { text: nbBlock, tokens: estimateTokens(nbBlock) };
  }
  const cross = buildDejaContext(prior, task, {
    linkSupersedes: false,
    otherProjectsOnly: true,
    limit: 2,
    maxTokens: 300,
  });
  const combined = [nbBlock, cross.text].filter(Boolean).join("\n\n");
  return { text: combined, tokens: estimateTokens(combined) };
}

const { writerSteps, notebookBeforeTask } = await buildNotebooks();
const scoredTasks = STREAMS.filter((t) => t.scored);
const jobs: Array<() => Promise<SolverRun>> = [];
for (let rep = 0; rep < REPS; rep++) {
  for (const task of scoredTasks) {
    for (const arm of ARMS) {
      jobs.push(async () => {
        const mem = memoryFor(task, arm, notebookBeforeTask);
        const prompt = `${mem.text ? `${mem.text}\n\n` : ""}Project: ${task.project}\nRequest: ${task.prompt}`;
        const res = await callPi(SOLVER_MODEL, SOLVER_SYSTEM, prompt);
        const pass = res.text ? passes(task.id, res.text) : false;
        return {
          taskId: task.id,
          stream: task.stream,
          step: task.step,
          project: task.project,
          family: task.family,
          arm,
          rep,
          pass,
          memoryTokens: mem.tokens,
          usage: res.usage,
          answer: res.text,
          error: res.error,
        };
      });
    }
  }
}

const solverRuns: SolverRun[] = [];
let cursor = 0;
async function worker() {
  while (cursor < jobs.length) {
    const job = jobs[cursor++];
    const run = await job();
    solverRuns.push(run);
    process.stderr.write(
      `[solver ${solverRuns.length}/${jobs.length}] ${run.arm} ${run.taskId} r${run.rep} pass=${run.pass} mem=${run.memoryTokens}tok $${run.usage.cost.toFixed(4)} ${run.usage.ms}ms${run.error ? ` ERR ${run.error.slice(0, 80)}` : ""}\n`,
    );
  }
}
await Promise.all(Array.from({ length: PARALLEL }, worker));

const outPath = join(here, "runs.json");
let finalSolverRuns = solverRuns;
if (MERGE_EXISTING && existsSync(outPath)) {
  const prev = JSON.parse(readFileSync(outPath, "utf8")) as { solverRuns?: SolverRun[] };
  const replacedArms = new Set(ARMS);
  const kept = (prev.solverRuns ?? []).filter((r) => !replacedArms.has(r.arm));
  finalSolverRuns = [...kept, ...solverRuns];
}
const payload = {
  createdAt: new Date().toISOString(),
  solverModel: SOLVER_MODEL,
  writerModel: WRITER_MODEL,
  reps: REPS,
  arms: ALL_ARMS,
  solverSystem: SOLVER_SYSTEM,
  writerSystem: NOTETAKER_SYSTEM,
  writerSteps,
  solverRuns: finalSolverRuns,
};
writeFileSync(outPath, JSON.stringify(payload, null, 2));
const totalWriterCost = writerSteps.reduce((s, w) => s + w.usage.cost, 0);
const totalSolverCost = finalSolverRuns.reduce((s, r) => s + r.usage.cost, 0);
console.log(
  `Saved ${outPath} | writerCost=$${totalWriterCost.toFixed(4)} solverCost=$${totalSolverCost.toFixed(4)} total=$${(totalWriterCost + totalSolverCost).toFixed(4)}`,
);
