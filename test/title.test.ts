import assert from "node:assert/strict";
import test from "node:test";
import { modelSpecSplits, normalizeSessionTitle, orderTitleCandidates, pickCheapestAvailableModel } from "../extensions/title.ts";

test("normalizeSessionTitle strips quotes, prefix, and trailing punctuation", () => {
  assert.equal(normalizeSessionTitle('  "Organiser la revue finale !"\nignore'), "Organiser la revue finale");
  assert.equal(normalizeSessionTitle("Titre: optimiser la session de débogage."), "optimiser la session de débogage");
  assert.equal(normalizeSessionTitle("   "), undefined);
});

test("normalizeSessionTitle handles English model output", () => {
  assert.equal(normalizeSessionTitle('title: Set up environment variables\nExtra text'), "Set up environment variables");
  assert.equal(normalizeSessionTitle('  Review the CI pipeline  '), "Review the CI pipeline");
  assert.equal(normalizeSessionTitle('"Debug authentication flow"'), "Debug authentication flow");
});

test("pickCheapestAvailableModel sorts by output cost then input cost", () => {
  const models = [
    { id: "a", reasoning: true, cost: { input: 10, output: 4 } },
    { id: "b", reasoning: false, cost: { input: 12, output: 2 } },
    { id: "c", reasoning: false, cost: { input: 1, output: 2 } },
  ];

  assert.equal(pickCheapestAvailableModel(models)?.id, "c");
});

test("orderTitleCandidates puts preferred first, dedupes, and keeps at least minAttempts", () => {
  const mk = (id: string, output: number) => ({ provider: "p", id, reasoning: false, cost: { input: 0, output } });
  const a = mk("a", 1), b = mk("b", 2), c = mk("c", 3), d = mk("d", 4);
  assert.deepEqual(orderTitleCandidates([d], [c, a, d, b], 3).map((x) => x.id), ["d", "a", "b"]);
  assert.deepEqual(orderTitleCandidates([d, c, b, a], [a], 3).map((x) => x.id), ["d", "c", "b", "a"]);
  assert.deepEqual(orderTitleCandidates([], [], 3), []);
});

test("modelSpecSplits tries every provider/model boundary", () => {
  assert.deepEqual(modelSpecSplits("og/deepseek/eco"), [
    { provider: "og", modelId: "deepseek/eco" },
    { provider: "og/deepseek", modelId: "eco" },
  ]);
  assert.deepEqual(modelSpecSplits("noslash"), []);
  assert.deepEqual(modelSpecSplits("/x"), []);
  assert.deepEqual(modelSpecSplits("x/"), []);
});
