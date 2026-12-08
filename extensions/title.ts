type CostedModel = {
  reasoning: boolean;
  cost: { input: number; output: number };
};

/** Cheapest first: output cost, then input cost, non-reasoning preferred. Stable for ties. */
export function sortByCost<T extends CostedModel>(models: T[]): T[] {
  return [...models].sort((a, b) => {
    const output = a.cost.output - b.cost.output;
    if (output) return output;
    const input = a.cost.input - b.cost.input;
    if (input) return input;
    return Number(a.reasoning) - Number(b.reasoning);
  });
}

export function pickCheapestAvailableModel<T extends CostedModel>(models: T[]): T | undefined {
  return sortByCost(models)[0];
}

/**
 * Preferred models first (in the given order), then the cheapest available models.
 * Duplicates are removed; at least `minAttempts` candidates are kept when available,
 * and every preferred model is always kept.
 */
export function orderTitleCandidates<T extends CostedModel & { provider: string; id: string }>(
  preferred: T[],
  available: T[],
  minAttempts: number,
): T[] {
  const seen = new Set<string>();
  const ordered: T[] = [];
  for (const model of [...preferred, ...sortByCost(available)]) {
    const key = `${model.provider}/${model.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    ordered.push(model);
  }
  return ordered.slice(0, Math.max(minAttempts, preferred.length));
}

/** Possible provider/model splits of a spec, first slash first; both provider and model ids may contain slashes. */
export function modelSpecSplits(spec: string): { provider: string; modelId: string }[] {
  const splits: { provider: string; modelId: string }[] = [];
  for (let i = spec.indexOf("/"); i > 0 && i < spec.length - 1; i = spec.indexOf("/", i + 1)) {
    splits.push({ provider: spec.slice(0, i), modelId: spec.slice(i + 1) });
  }
  return splits;
}

export function normalizeSessionTitle(raw: string): string | undefined {
  const firstLine = raw.split(/\r?\n/, 1)[0]?.trim();
  if (!firstLine) return undefined;

  const cleaned = firstLine
    .replace(/^[\s`"'“”‘’*_-]+/, "")
    .replace(/[\s`"'“”‘’*_-]+$/, "")
    .replace(/^(?:titre|title)\s*:\s*/i, "")
    .replace(/[.!?…。！？]+$/u, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return undefined;

  const bounded = cleaned.split(" ").slice(0, 8).join(" ");
  return bounded.length > 80 ? bounded.slice(0, 80).trimEnd() : bounded;
}
