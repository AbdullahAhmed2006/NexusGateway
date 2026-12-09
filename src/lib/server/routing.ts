import type { Intent, RouteTask, RouteTrace } from "../types";

const intents: readonly Intent[] = ["code", "document", "search", "media"];
export const isIntent = (input: unknown): input is Intent => intents.includes(input as Intent);

export const registryVersion = "1.0.0";
export const modelRegistry = [
  {
    id: "nexus-local-preview", version: registryVersion, provider: "Nexus Gateway",
    intents, status: "active", environment: "local", active: true,
    inputCharacters: 12_000, outputProtocol: "SSE JSON and fenced source",
    billing: "no provider charge", reviewedAt: "2026-12-09",
  },
  {
    id: "nexus-local-preview", version: "0.1.0", provider: "Nexus Gateway",
    intents: ["code"], status: "retired", environment: "local", active: false,
    inputCharacters: 2_000, outputProtocol: "text", billing: "no provider charge", reviewedAt: "2026-12-09",
  },
] as const;

const classifyPatterns: Record<Intent, RegExp> = {
  code: /\b(code|component|javascript|typescript|python|html|css|java|sql|rust|program|script|function|debug|implement|c\+\+)/i,
  document: /\b(document|file|summari[sz]e|uploaded|knowledge base|attachment|notes|report)\b/i,
  search: /\b(search|research|look up|find online|web|sources|latest|current price)\b/i,
  media: /\b(image|illustration|photo|render|graphic|video|audio|poster|portrait|slides)\b/i,
};

function intentFor(prompt: string): Intent | null {
  if (/\b(?:find|look up|search|what|show)\b[\s\S]*\b(?:in|from)\s+(?:my|the|an|our)\s+(?:uploaded\s+)?(?:document|file|notes|report)\b/i.test(prompt)) return "document";
  const action = prompt.search(/\b(search|research|look up|find online)\b/i);
  const code = prompt.search(/\b(write|generate|create|implement|debug|build)\b[\s\S]{0,40}\b(code|component|function|script|program)\b/i);
  if (action >= 0 && (code < 0 || action < code)) return "search";
  if (/\b(generate|render|draw|design|create)\b[\s\S]{0,40}\b(image|illustration|video|poster|slides)\b/i.test(prompt)) return "media";
  return /c\+\+/i.test(prompt) ? "code" : intents.find((intent) => classifyPatterns[intent].test(prompt)) ?? null;
}

export function planPreview(prompt: string, manual: Intent | null) {
  if (manual) return [{ task: { id: "task-1", intent: manual, dependsOn: [] }, input: prompt }];
  const parts = prompt.split(/\s*(;|\n+|\band then\b|\bthen\b|\band\s+(?=(?:write|code|summarize|search|create|generate|draw|render|design|look up)\b))\s*/i);
  return parts.reduce<{ task: RouteTask; input: string }[]>((plan, part, index) => {
    if (index % 2 === 1 || plan.length >= 8) return plan;
    const intent = intentFor(part);
    if (!intent) return plan;
    const previous = plan.at(-1);
    const dependsOn = previous && /\bthen\b/i.test(parts[index - 1] ?? "") ? [previous.task.id] : [];
    plan.push({ task: { id: "task-" + (plan.length + 1), intent, dependsOn }, input: part });
    return plan;
  }, []);
}

export function validatePlan(tasks: RouteTask[]) {
  if (tasks.length > 8) return false;
  const seen = new Set<string>();
  for (const task of tasks) {
    if (!task.id || seen.has(task.id) || !isIntent(task.intent)
      || new Set(task.dependsOn).size !== task.dependsOn.length
      || !task.dependsOn.every((id) => seen.has(id))) return false;
    seen.add(task.id);
  }
  return true;
}

const fence = (language: string, code: string) => "\x60\x60\x60" + language + "\n" + code + "\n\x60\x60\x60";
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
  return fence(language, examples[language]);
}

export function emptyTrace(manual: Intent | null): RouteTrace {
  return { version: registryVersion, manual, steps: [] };
}
