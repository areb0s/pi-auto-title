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
