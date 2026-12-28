// SCRUM-50: first-run onboarding copy, shown only when the account
// has no conversations yet. Honest get-started steps, no fake data.
export const onboardingSteps = [
  { title: "Upload a document", body: "Add a PDF or notes in Documents so answers can cite your own material." },
  { title: "Ask a question", body: "Start a new conversation and ask about your documents, code, or anything else." },
  { title: "Try voice", body: "Use the microphone in the composer to dictate a question instead of typing." },
] as const;

export function showOnboarding(threadCount: number, query: string): boolean {
  return threadCount === 0 && query.trim() === "";
}
