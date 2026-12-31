import type { Metadata } from "next";
export const metadata: Metadata = { title: "Privacy Policy — Nexus Gateway", description: "How Nexus Gateway handles your data." };
export default function PrivacyPage() {
  return (
    <main className="mx-auto min-h-screen max-w-3xl bg-[#050505] px-6 py-16 text-[#d4d4d4]">
      <h1 className="text-4xl font-normal text-white">Privacy Policy</h1>
      <p className="mt-2 text-sm text-[#a3a3a3]">Nexus Gateway — last updated 31 December 2026</p>
      <section className="mt-10 space-y-6 leading-7">
        <p>Nexus Gateway is a multi-model AI workspace. This page explains what data we process and the choices you control inside the app.</p>
        <h2 className="text-xl text-white">What we store</h2>
        <p>Account details (email, display name), your conversations, uploaded documents and their extracted text/chunks, memory facts you approve, and usage metering needed for quotas and budgets. Passwords are handled by our authentication provider and are never stored in plain text by Nexus Gateway.</p>
        <h2 className="text-xl text-white">External AI providers</h2>
        <p>Prompts are sent to external model providers (such as Google Gemini, Groq or OpenRouter) only after you allow external providers in Privacy settings. You can withdraw that consent at any time; withdrawal blocks further external dispatch. Provider API keys are server-side secrets and are never shown to users.</p>
        <h2 className="text-xl text-white">Documents and memory</h2>
        <p>Uploaded documents are indexed privately for your account so answers can cite them. You can remove documents, correct or delete memory facts, export your data, and delete your account from Privacy and Account settings.</p>
        <h2 className="text-xl text-white">Retention</h2>
        <p>Detailed model-usage events are purged after 90 days by a scheduled job. Conversations and documents remain until you delete them or close your account.</p>
        <h2 className="text-xl text-white">Security</h2>
        <p>Traffic is encrypted in transit (TLS). Data is stored with our cloud database provider with encryption at rest. Secrets live only in server environment variables, and logs never include prompts, passwords or API keys.</p>
        <h2 className="text-xl text-white">Contact</h2>
        <p>Questions about this policy: nexusgateway2@gmail.com</p>
      </section>
    </main>
  );
}
