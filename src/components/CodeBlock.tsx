"use client";

import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Check, Code2, Copy, Download } from "lucide-react";
import Prism from "prismjs";
import "prismjs/components/prism-typescript";
import "prismjs/components/prism-python";
import "prismjs/components/prism-c";
import "prismjs/components/prism-cpp";
import "prismjs/components/prism-java";
import "prismjs/components/prism-sql";

const aliases: Record<string, string> = { ts: "typescript", js: "javascript", py: "python", "c++": "cpp", html: "markup", xml: "markup" };
const extensions: Record<string, string> = { typescript: "ts", javascript: "js", python: "py", cpp: "cpp", java: "java", sql: "sql", markup: "html", css: "css" };

function highlight(code: string, language: string) {
  const grammar = Prism.languages[language];
  const lines: ReactNode[][] = [[]];
  let index = 0;

  function paint(token: string | Prism.Token, classes: string[] = []) {
    if (typeof token === "string") {
      token.split("\n").forEach((part, line) => {
        if (line > 0) lines.push([]);
        if (part) lines.at(-1)?.push(<span key={index++} className={classes.join(" ")}>{part}</span>);
      });
      return;
    }
    const content = Array.isArray(token.content) ? token.content : [token.content];
    content.forEach((item) => paint(item, [...classes, `syntax-${token.type}`]));
  }
  (grammar ? Prism.tokenize(code, grammar) : [code]).forEach((token) => paint(token));
  return lines;
}

export function CodeBlock({ code, language }: { code: string; language: string }) {
  const resolved = aliases[language] ?? language;
  const lines = useMemo(() => highlight(code, resolved), [code, resolved]);
  const [copy, setCopy] = useState<"idle" | "ok" | "error">("idle");

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setCopy("ok");
    } catch {
      setCopy("error");
    }
  }

  function downloadCode() {
    const url = URL.createObjectURL(new Blob([code], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `nexus-example.${extensions[resolved] ?? "txt"}`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section className="min-w-0 overflow-hidden rounded-xl border border-white/[0.09] bg-[#101118]">
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-800 px-3 py-2">
        <span className="flex min-w-0 flex-1 items-center gap-2 font-mono text-xs text-indigo-200"><Code2 size={15} /> {language || "text"}</span>
        <button className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800" onClick={copyCode}>
          {copy === "ok" ? <Check size={14} /> : <Copy size={14} />} {copy === "ok" ? "Copied" : "Copy code"}
        </button>
        <button className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800" onClick={downloadCode}>
          <Download size={14} /> Download
        </button>
      </div>
      {copy === "error" && <p role="status" className="px-3 pt-2 text-xs text-amber-200">Clipboard access is blocked. Select the source or download it.</p>}
      <pre tabIndex={0} aria-label="Source code" className="nexus-code max-h-72 overflow-auto p-3 font-mono text-xs leading-6 text-zinc-200">
        <code>{lines.map((line, index) => <span className="block" key={index}><span aria-hidden="true" className="mr-3 inline-block w-7 select-none text-right text-zinc-500">{index + 1}</span>{line}</span>)}</code>
      </pre>
    </section>
  );
}
