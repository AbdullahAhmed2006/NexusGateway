export type DispatchStep = {
  task: { id: string; dependsOn: string[] };
};

/**
 * Run planned steps as soon as their dependencies have finished.
 *
 * Independent steps overlap; dependent steps wait. Results are returned in
 * plan order regardless of completion order, so trace/SSE ordering stays
 * stable. Callers convert step failures into failed outputs (see chat.ts),
 * which isolates a failure to its own slot while independent steps still run
 * and dependents can observe the failed status.
 */
export async function runPlanSteps<Step extends DispatchStep, Output>(
  steps: readonly Step[],
  run: (step: Step, completed: ReadonlyMap<string, Output>) => Promise<Output>,
): Promise<Output[]> {
  const outputs = new Array<Output>(steps.length);
  const completed = new Map<string, Output>();
  const pending = new Map(steps.map((step, index) => [step.task.id, { step, index }]));

  while (pending.size) {
    const ready = [...pending.values()].filter(({ step }) =>
      step.task.dependsOn.every((id) => completed.has(id)));
    if (!ready.length) throw new Error("Task plan dependencies cannot be resolved.");
    for (const { step } of ready) pending.delete(step.task.id);
    const settled = await Promise.all(ready.map(async ({ step, index }) => ({
      step, index, output: await run(step, completed),
    })));
    for (const { step, index, output } of settled) {
      outputs[index] = output;
      completed.set(step.task.id, output);
    }
  }
  return outputs;
}
