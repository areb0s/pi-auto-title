import assert from "node:assert/strict";
import test from "node:test";
import { modelSpecSplits, normalizeSessionTitle } from "../extensions/title.ts";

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

test("modelSpecSplits tries every provider/model boundary", () => {
  assert.deepEqual(modelSpecSplits("og/deepseek/eco"), [
    { provider: "og", modelId: "deepseek/eco" },
    { provider: "og/deepseek", modelId: "eco" },
  ]);
  assert.deepEqual(modelSpecSplits("noslash"), []);
  assert.deepEqual(modelSpecSplits("/x"), []);
  assert.deepEqual(modelSpecSplits("x/"), []);
});
