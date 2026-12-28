export function Notice({ children, tone = "info", id }: {
  children: React.ReactNode;
  tone?: "info" | "error" | "success";
  id?: string;
}) {
  return (
    <div id={id} role={tone === "error" ? "alert" : "status"} className={`rounded-lg border px-3.5 py-3 text-sm leading-relaxed ${
      tone === "error" ? "border-rose-400/30 bg-rose-500/10 text-rose-200" :
      tone === "success" ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-200" :
      "border-indigo-400/25 bg-indigo-400/10 text-indigo-100"
    }`}>{children}</div>
  );
}
