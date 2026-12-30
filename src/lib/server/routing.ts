import type { Intent, RouteTask, RouteTrace } from "../types";

// "chat" is the general-assistant intent: any prompt that matches no
// specialised intent routes to a real model answer instead of the old
// clarification notice (which called no model at all).
const intents: readonly Intent[] = ["chat", "code", "document", "search", "media"];
export const isIntent = (input: unknown): input is Intent => intents.includes(input as Intent);

export const registryVersion = "2.2.0";
export const maximumPromptLength = 12_000;
export const modelCallsPerDay = 40;

type PlannedStep = { task: RouteTask; input: string };
const taskBoundary = /\s*(;|\n+|\band then\b|\bthen\b|\band\s+(?=(?:write|code|summarize|search|create|generate|draw|render|design|look up)\b))\s*/i;

const classifyPatterns: Record<Exclude<Intent, "chat">, RegExp> = {
  code: /\b(code|component|javascript|typescript|python|html|css|java|sql|rust|program|script|function|debug|implement|regex|api|endpoint|bug|refactor|unit test|c\+\+)/i,
  document: /\b(document|file|summari[sz]e|uploaded|knowledge base|attachment|notes|report|pdf|thesis|chapter|paper)\b/i,
  search: /\b(search|research|look up|find online|web|sources|latest|current price|exchange rate|weather|stock price|news)\b/i,
  media: /\b(image|illustration|illustrate|photo|render|graphic|video|audio|poster|portrait|slides|logo|banner|icon|infographic|diagram)\b/i,
};

function intentFor(prompt: string): Intent | null {
  if (/\b(?:find|look up|search|what|show)\b[\s\S]*\b(?:in|from)\s+(?:my|the|an|our)\s+(?:uploaded\s+)?(?:document|file|notes|report)\b/i.test(prompt)) return "document";
  if (/\b(?:search|find|look up)\b[\s\S]*\buploaded\s+(?:document|file|notes|report)\b/i.test(prompt)) return "document";
  const action = prompt.search(/\b(search|research|look up|find online)\b/i);
  const code = prompt.search(/\b(write|generate|create|implement|debug|build)\b[\s\S]{0,40}\b(code|component|function|script|program)\b/i);
  if (action >= 0 && (code < 0 || action < code)) return "search";
  if (/\b(generate|render|draw|design|create|make|illustrate)\b[\s\S]{0,40}\b(image|illustration|video|poster|slides|logo|banner|icon|infographic|diagram|photo|audio)\b/i.test(prompt)) return "media";
  return /c\+\+/i.test(prompt) ? "code" : (["code", "document", "search", "media"] as const).find((intent) => classifyPatterns[intent].test(prompt)) ?? null;
}

function classifyTasks(prompt: string) {
  const parts = prompt.split(taskBoundary);
  const plan: PlannedStep[] = [];
  let repaired = false;
  for (let index = 0; index < parts.length; index += 2) {
    const part = parts[index];
    if (!part.trim()) continue;
    const intent = intentFor(part);
    const previous = plan.at(-1);
    const separator = parts[index - 1] ?? "";
    if (!intent && previous && /^(?:;|\n+)$/.test(separator) && part.trim().length <= 80) {
      // Short unclassified fragments after ; or a newline read as a
      // continuation of the previous task, not a new chat step.
      previous.input += separator === ";" ? `; ${part}` : `\n${part}`;
      repaired = true;
      continue;
    }
    const dependsOn = previous && /\bthen\b/i.test(separator) ? [previous.task.id] : [];
    plan.push({ task: { id: "task-" + (plan.length + 1), intent: intent ?? "chat", dependsOn }, input: part });
  }
  return { steps: plan, repaired };
}

export function planPrompt(prompt: string, manual: Intent | null): { steps: PlannedStep[]; repaired: boolean } {
  if (manual) return { steps: [{ task: { id: "task-1", intent: manual, dependsOn: [] }, input: prompt }], repaired: false };
  const { steps, repaired } = classifyTasks(prompt);
  // A prompt with no classifiable part is general chat, never an
  // empty plan: the chat step answers with a real model.
  if (!steps.length) return { steps: [{ task: { id: "task-1", intent: "chat", dependsOn: [] }, input: prompt }], repaired: false };
  return { steps, repaired };
}

export function validatePlan(tasks: RouteTask[]) {
  if (tasks.length > 8) return false;
  const seen = new Set<string>();
  const children = new Map<string, number>();
  for (const task of tasks) {
    if (!/^task-\d{1,2}$/.test(task.id) || seen.has(task.id) || !isIntent(task.intent)
      || task.dependsOn.length > 3
      || new Set(task.dependsOn).size !== task.dependsOn.length
      || !task.dependsOn.every((id) => seen.has(id))) return false;
    for (const dependency of task.dependsOn) {
      const total = (children.get(dependency) ?? 0) + 1;
      if (total > 4) return false;
      children.set(dependency, total);
    }
    seen.add(task.id);
  }
  return true;
}

const examples = {
  typescript: "type Task = { title: string; done: boolean };\n\nexport function pendingTasks(tasks: Task[]): string[] {\n  return tasks.filter((task) => !task.done).map((task) => task.title);\n}",
  python: "def pending_tasks(tasks):\n    return [task['title'] for task in tasks if not task['done']]\n\nprint(pending_tasks([{'title': 'Prepare demo', 'done': False}]))",
  cpp: '#include <iostream>\n#include <string>\n\nint main() {\n    std::string task = "Prepare demo";\n    std::cout << task << "\\n";\n}',
  java: 'public class Tasks {\n    public static void main(String[] args) {\n        System.out.println("Prepare demo");\n    }\n}',
  sql: "SELECT title, updated_at\nFROM threads\nWHERE archived = false\nORDER BY pinned DESC, updated_at DESC;",
  html: '<article class="task">\n  <h2>Prepare demo</h2>\n  <p>Ready for review</p>\n</article>',
  css: ".task {\n  display: grid;\n  gap: 0.75rem;\n  border: 1px solid #52525b;\n}",
  javascript: "export function pendingTasks(tasks) {\n  return tasks.filter((task) => !task.done).map((task) => task.title);\n}",
};
const examplePatterns: [RegExp, keyof typeof examples][] = [
  [/\bpython\b/i, "python"], [/c\+\+/i, "cpp"], [/\bjava\b/i, "java"], [/\bsql\b/i, "sql"],
  [/\bhtml\b/i, "html"], [/\bcss\b/i, "css"], [/\bjavascript\b/i, "javascript"],
];

export function renderLocalExample(prompt: string) {
  const language = examplePatterns.find(([pattern]) => pattern.test(prompt))?.[1] ?? "typescript";
  return { language, code: examples[language] };
}

export function emptyTrace(manual: Intent | null): RouteTrace {
  return { version: registryVersion, manual, steps: [] };
}
