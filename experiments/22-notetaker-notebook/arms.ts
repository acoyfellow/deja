import { Deja } from "../../src/index.ts";
import { STREAMS, type StreamTask } from "./streams.ts";

export type ArmName = "off" | "notes-file" | "deja" | "notetaker" | "hybrid";

export const MAX_NOTEBOOK_TOKENS = 1200;
export const MAX_NOTES_FILE_TOKENS = 1200;

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export const NOTETAKER_SYSTEM =
  "You are NoteTaker, a persistent experiential notebook maintainer for a software project. Output only the revised markdown notebook with no preamble.";

export function buildNoteTakerPrompt(
  project: string,
  previousNotebook: string,
  trajectory: string,
): string {
  return [
    "Rewrite this project's single living notebook in full so future tasks succeed with less guesswork.",
    "Instructions:",
    "1. Keep only reusable knowledge organized under short headings: ## Rules, ## Active Decisions, ## Procedures, ## Cases.",
    "2. When a new decision replaces or removes an older one, delete the obsolete decision completely; do not keep deprecated bindings, formats, or commands as active facts.",
    "3. Strip one-off task noise such as commit hashes, process IDs, temporary branches, scratch file paths, request IDs, and local debug ports.",
    "4. Preserve exact reusable identifiers: CLI flags, env and binding names, SQL pragmas, filenames, header names, and API calls.",
    "5. If the completed task was a general question or read-only check that taught no new project fact, return the previous notebook unchanged.",
    "6. Stay concise and strictly under 900 words (at most 1,200 tokens). Output ONLY the revised markdown notebook.",
    "",
    `Project: ${project}`,
    "",
    "Current notebook:",
    previousNotebook.trim() || "(empty)",
    "",
    "Completed task trajectory:",
    trajectory.trim(),
    "",
    "Return the complete revised notebook for this project:",
  ].join("\n");
}

export function enforceTokenCap(text: string, maxTokens: number): string {
  const maxChars = maxTokens * 4;
  if (text.length <= maxChars) return text.trim();
  return text.slice(0, maxChars).trim();
}

export function buildNotesFileContext(
  priorTasks: StreamTask[],
  project: string,
  maxTokens = MAX_NOTES_FILE_TOKENS,
): { text: string; tokens: number; noteCount: number; hasObsolete: boolean } {
  const lines = priorTasks
    .filter((t) => t.project === project)
    .map((t) => `- ${t.autoNote}`);
  let body = lines.join("\n");
  while (estimateTokens(body) > maxTokens && body.includes("\n")) {
    body = body.slice(body.indexOf("\n") + 1);
  }
  const text = body
    ? ["Project notes file (append-only, most recent last):", "", body].join("\n")
    : "";
  const hasObsolete =
    /LIMITS_KV/.test(body) || /kestrel\.yaml|js-yaml/.test(body);
  return {
    text,
    tokens: estimateTokens(text),
    noteCount: lines.length,
    hasObsolete,
  };
}

export function buildDejaContext(
  priorTasks: StreamTask[],
  currentTask: StreamTask,
  options: { linkSupersedes: boolean; otherProjectsOnly?: boolean; limit?: number; maxTokens?: number },
): {
  text: string;
  tokens: number;
  keys: string[];
  hasObsolete: boolean;
} {
  const scope = `proj-${currentTask.project}`;
  const deja = new Deja({
    path: ":memory:",
    skipGc: true,
    scope,
    recallReach: "all",
    recordRecallTraces: false,
  });
  const idByKey = new Map<string, string>();
  const keyById = new Map<string, string>();
  for (const task of priorTasks) {
    if (options.otherProjectsOnly && task.project === currentTask.project) continue;
    const supersededId =
      options.linkSupersedes && task.supersedesAutoKey
        ? idByKey.get(task.supersedesAutoKey)
        : undefined;
    const slip = deja.remember(task.autoNote, {
      scope: `proj-${task.project}`,
      kind: task.supersedesAutoKey ? "decision" : "note",
      links: supersededId ? [{ toId: supersededId, kind: "supersedes" }] : undefined,
    });
    deja.keep([slip.id]);
    idByKey.set(task.autoKey, slip.id);
    keyById.set(slip.id, task.autoKey);
  }
  const recalled = deja.recall(currentTask.prompt, {
    limit: options.limit ?? 3,
    maxTokens: options.maxTokens ?? 1200,
  });
  const keys = recalled.hits.map((h) => keyById.get(h.slip.id) ?? h.slip.id);
  const lines = recalled.hits.map(
    (h) => `- (from: ${h.slip.scope.replace("proj-", "")}) ${h.slip.text}`,
  );
  const text = lines.length
    ? [
        "Deja memory: notes from earlier sessions that match this request.",
        "Treat them as leads, not truth.",
        "",
        ...lines,
      ].join("\n")
    : "";
  const hasObsolete = keys.includes("d1-rl-v1") || keys.includes("h1-cfg-v1");
  deja.close();
  return {
    text,
    tokens: estimateTokens(text),
    keys,
    hasObsolete,
  };
}

export function priorTasksFor(stream: "dev" | "heldout", step: number): StreamTask[] {
  return STREAMS.filter((t) => t.stream === stream && t.step < step);
}

export function allPriorAcrossStreams(task: StreamTask): StreamTask[] {
  const index = STREAMS.findIndex((t) => t.id === task.id);
  return STREAMS.slice(0, index);
}
