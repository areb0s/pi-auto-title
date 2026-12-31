import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI, ExtensionContext, ExtensionCommandContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import registerAutoTitle from "../extensions/index.ts";

// Tests run in their own process; the user's own settings.json must not be read.
const agentDir = mkdtempSync(join(tmpdir(), "pi-auto-title-test-"));
process.env.PI_CODING_AGENT_DIR = agentDir;
process.on("exit", () => rmSync(agentDir, { recursive: true, force: true }));
const settingsPath = join(agentDir, "settings.json");
const writeSettings = (content: string | object) =>
  writeFileSync(settingsPath, typeof content === "string" ? content : JSON.stringify(content));
const titleModels = (models: unknown) => ({ extensionModels: { "pi-auto-title": models } });

// Flush enough microtask/immediate turns for sequential fallback attempts to settle.
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };
type TestModel = { provider: string; id: string; name?: string; };
const model: TestModel = { provider: "test", id: "title-model" };
const response = (stopReason = "stop", text = "한국어 세션 제목") => ({
  stopReason,
  content: [{ type: "thinking", thinking: "not a title" }, { type: "text", text }],
  usage: { cost: { total: 0.001 } },
});

/** Without `settings`, every registry model is listed for the extension, in order. */
function harness(
  registry: TestModel[] = [model],
  settings: string | object = titleModels(registry.map((m) => `${m.provider}/${m.id}`)),
) {
  writeSettings(settings);
  const handlers = new Map<string, (event: object, ctx: ExtensionContext) => unknown>();
  const commands = new Map<string, { handler: (args: string, ctx: ExtensionCommandContext) => Promise<void> }>();
  const requests: { model: TestModel; replies: ReturnType<typeof Promise.withResolvers<ReturnType<typeof response>>>; options: typeof options }[] = [];
  const entries: SessionEntry[] = [];
  let branch: SessionEntry[] = [];
  let name: string | undefined;
  let stale = false;
  let staleAccesses = 0;
  let calls = 0;
  let request: { systemPrompt: string; messages: { content: string }[]; tools?: unknown };
  let options: { signal: AbortSignal; maxTokens: number; maxRetries: number; timeoutMs: number };
  const notifications: string[] = [];
  const checkLive = () => {
    if (stale) staleAccesses++;
    assert.equal(stale, false, "must not access a stale extension context");
  };
  const pi = {
    on: (event: string, handler: (event: object, ctx: ExtensionContext) => unknown) => handlers.set(event, handler),
    registerCommand: (name: string, command: { handler: (args: string, ctx: ExtensionCommandContext) => Promise<void> }) => commands.set(name, command),
    getSessionName: () => { checkLive(); return name; },
    setSessionName: (title: string) => {
      checkLive();
      name = title;
      entries.push({ type: "session_info", id: String(entries.length), name: title } as SessionEntry);
    },
  } as unknown as ExtensionAPI;
  const ctx = {
    cwd: agentDir,
    modelRegistry: {
      getAvailable: () => registry,
      find: (provider: string, id: string) => registry.find((m) => m.provider === provider && m.id === id),
      complete: (selected: TestModel, context: typeof request, opts: typeof options) => {
        assert.ok(registry.includes(selected));
        calls++;
        request = context;
        options = opts;
        const replies = Promise.withResolvers<ReturnType<typeof response>>();
        requests.push({ model: selected, replies, options: opts });
        return replies.promise;
      },
    },
    sessionManager: {
      getEntries: () => { checkLive(); return entries; },
      getBranch: () => { checkLive(); return branch; },
    },
    ui: { notify: (message: string) => { checkLive(); notifications.push(message); } },
  } as unknown as ExtensionContext;
  registerAutoTitle(pi);
  const emit = (event: string, payload: object = {}) => handlers.get(event)!(payload, ctx);
  emit("session_start");
  return {
    emit, requests, notifications, ctx,
    get replies() { return requests.at(-1)!.replies; },
    command: (args = "") => commands.get("auto-title")!.handler(args, ctx as ExtensionCommandContext),
    setBranch: (messages: unknown[]) => { branch = messages as SessionEntry[]; },
    get name() { return name; },
    get calls() { return calls; },
    get staleAccesses() { return staleAccesses; },
    get request() { return request!; },
    get options() { return options!; },
    rename: (title: string) => pi.setSessionName(title),
    deactivate: () => { stale = true; },
    start: (prompt = "첫 메시지") => emit("before_agent_start", { prompt }),
  };
}

test("first prompt uses an isolated direct call and preserves Korean text", async () => {
  const h = harness();
  assert.equal(h.start(), undefined, "must not block the main agent");
  assert.equal(h.calls, 1);
  assert.equal(h.request.messages.length, 1);
  assert.match(h.request.messages[0].content, /첫 메시지/);
  assert.match(h.request.systemPrompt, /Detect the language/);
  assert.equal(h.request.tools, undefined);
  assert.equal(h.options.maxTokens, 1024);
  assert.equal(h.options.maxRetries, 0);
  h.start("second prompt");
  assert.equal(h.calls, 1);
  h.replies.resolve(response());
  await flush();
  assert.equal(h.name, "한국어 세션 제목");
  assert.equal(h.notifications.length, 1);
});

for (const reason of ["new", "resume", "fork", "reload", "quit"]) {
  test(`${reason} aborts the request and ignores successful late output`, async () => {
    const h = harness();
    h.start();
    h.emit("session_shutdown", { reason });
    assert.equal(h.options.signal.aborted, true);
    h.deactivate();
    h.replies.resolve(response());
    await flush();
    assert.equal(h.staleAccesses, 0);
    assert.equal(h.name, undefined);
    assert.equal(h.notifications.length, 0);
  });
}

test("manual titles win both before and during generation", async () => {
  const named = harness();
  named.rename("Manual");
  named.start();
  assert.equal(named.calls, 0);
  const h = harness();
  h.start();
  h.rename("수동 제목");
  h.replies.resolve(response());
  await flush();
  assert.equal(h.name, "수동 제목");
  assert.equal(h.notifications.length, 0);
});

test("empty prompts, existing conversations and unavailable models are skipped", async () => {
  const h = harness();
  h.start("  ");
  assert.equal(h.calls, 0);
  h.ctx.sessionManager.getEntries = () => [{ type: "message", message: { role: "user" } }] as ReturnType<typeof h.ctx.sessionManager.getEntries>;
  h.emit("session_start");
  h.start();
  assert.equal(h.calls, 0);
  const missing = harness();
  missing.ctx.modelRegistry.find = () => undefined;
  missing.start();
  await flush();
  assert.equal(missing.calls, 0);
});

for (const reason of ["error", "aborted", "length", "toolUse"]) {
  test(`${reason} output never becomes a title`, async () => {
    const h = harness();
    h.start();
    h.replies.resolve(response(reason));
    await flush();
    assert.equal(h.name, undefined);
    h.start();
    assert.equal(h.calls, 1, "must not retry the same model");
    assert.equal(h.notifications.length, 1);
    assert.match(h.notifications[0], /Auto-title could not generate/);
  });
}

test("rejected and empty responses leave the session unnamed", async () => {
  const h = harness();
  h.start();
  h.replies.reject(new Error("network failure"));
  await flush();
  h.start();
  assert.equal(h.calls, 1);
  assert.equal(h.name, undefined);
  const empty = harness();
  empty.start();
  empty.replies.resolve(response("stop", "  "));
  await flush();
  assert.equal(empty.name, undefined);
  assert.equal(h.notifications.length, 1);
  assert.equal(empty.notifications.length, 1);
  assert.doesNotMatch(h.notifications[0], /network failure/);
});

test("deadline aborts the provider and rejects late output", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = harness();
  h.start();
  t.mock.timers.tick(29_999);
  assert.equal(h.options.signal.aborted, false);
  t.mock.timers.tick(1);
  assert.equal(h.options.signal.aborted, true);
  h.replies.resolve(response());
  await flush();
  assert.equal(h.name, undefined);
  assert.equal(h.notifications.length, 1);
  assert.match(h.notifications[0], /Auto-title timed out/);
});

test("successful completion clears the deadline", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = harness();
  h.start();
  h.replies.resolve(response());
  await flush();
  t.mock.timers.tick(30_000);
  assert.equal(h.options.signal.aborted, false);
});

for (const args of ["", "  \n  "]) {
  test(`command without text uses the first user message on the current branch (${JSON.stringify(args)})`, async () => {
    const h = harness();
    h.rename("Old title");
    h.setBranch([
      { type: "message", message: { role: "assistant", content: [] } },
      { type: "message", message: { role: "user", content: [{ type: "image", data: "image" }, { type: "text", text: "처음 요청" }] } },
      { type: "message", message: { role: "user", content: "나중 요청" } },
    ]);
    await h.command(args);
    assert.equal(h.request.messages[0].content, "Title this message:\n\n---\n처음 요청\n---");
    assert.equal(h.name, "Old title");
    h.replies.resolve(response());
    await flush();
    assert.equal(h.name, "한국어 세션 제목");
  });
}

test("explicit text does not read or send conversation history", async () => {
  const h = harness();
  h.ctx.sessionManager.getBranch = () => { throw new Error("history must not be read"); };
  await h.command("  로그인 오류 수정  ");
  assert.equal(h.request.messages[0].content, "Title this message:\n\n---\n로그인 오류 수정\n---");
  h.start();
  assert.equal(h.calls, 1, "automatic naming must not supersede the command");
  h.replies.resolve(response());
  await flush();
});

test("string first message is supported; other branches are not used", async () => {
  const h = harness();
  h.ctx.sessionManager.getEntries = () => [{ type: "message", message: { role: "user", content: "other branch" } }] as SessionEntry[];
  h.setBranch([{ type: "message", message: { role: "user", content: "this branch" } }]);
  await h.command();
  assert.match(h.request.messages[0].content, /this branch/);
  assert.doesNotMatch(h.request.messages[0].content, /other branch/);
  h.replies.resolve(response());
  await flush();
});

test("missing or image-only first message warns without calling a model", async () => {
  for (const branch of [[], [
    { type: "message", message: { role: "user", content: [{ type: "image", data: "image" }] } },
    { type: "message", message: { role: "user", content: "do not substitute a later message" } },
  ]]) {
    const h = harness();
    h.setBranch(branch);
    await h.command();
    assert.equal(h.calls, 0);
    assert.match(h.notifications[0], /No text/);
  }
});

test("latest command cancels automatic and manual requests; old cleanup cannot clear the new one", async () => {
  const h = harness();
  h.start();
  await h.command("second");
  const second = h.requests[1];
  assert.equal(h.requests[0].options.signal.aborted, true);
  h.requests[0].replies.resolve(response("stop", "stale automatic"));
  await flush();
  await h.command("third");
  assert.equal(second.options.signal.aborted, true);
  second.replies.resolve(response("stop", "stale command"));
  await flush();
  assert.equal(h.name, undefined);
  h.replies.resolve(response("stop", "latest title"));
  await flush();
  assert.equal(h.name, "latest title");
  assert.equal(h.notifications.length, 1);
});

test("missing input cancels pending naming without starting a new request", async () => {
  const h = harness();
  h.start();
  await h.command();
  assert.equal(h.options.signal.aborted, true);
  assert.equal(h.calls, 1);
  h.replies.resolve(response());
  await flush();
  assert.equal(h.name, undefined);
  assert.equal(h.notifications.length, 1);
  assert.match(h.notifications[0], /No text/);
});

test("superseded manual rejection and deadline remain silent", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = harness();
  await h.command("old input");
  t.mock.timers.tick(10_000);
  await h.command("new input");
  t.mock.timers.tick(20_000);
  assert.equal(h.notifications.length, 0);
  h.requests[0].replies.reject(new Error("old failure"));
  await flush();
  assert.equal(h.notifications.length, 0);
  h.replies.resolve(response());
  await flush();
  assert.equal(h.name, "한국어 세션 제목");
});

test("rename then restore or clear during generation is preserved without relying on events", async () => {
  for (const finalName of ["original", ""]) {
    const h = harness();
    h.rename("original");
    await h.command("new title input");
    h.rename("intermediate");
    h.rename(finalName);
    h.replies.resolve(response());
    await flush();
    assert.equal(h.name, finalName);
    assert.equal(h.notifications.length, 0);
  }
});

test("manual failure warns and retains the old title without retrying", async () => {
  for (const failure of ["rejection", "error", "length", "empty"]) {
    const h = harness();
    h.rename("Existing title");
    await h.command("input");
    if (failure === "rejection") h.replies.reject(new Error("private provider error"));
    else h.replies.resolve(response(failure === "empty" ? "stop" : failure, ""));
    await flush();
    assert.equal(h.name, "Existing title");
    assert.equal(h.calls, 1);
    assert.equal(h.notifications.length, 1);
    assert.match(h.notifications[0], /Could not generate/);
    assert.doesNotMatch(h.notifications[0], /private provider error/);
  }
});

test("manual deadline warns once even when the provider ignores abort", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = harness();
  h.rename("Existing title");
  await h.command("input");
  t.mock.timers.tick(30_000);
  assert.equal(h.options.signal.aborted, true);
  assert.match(h.notifications[0], /timed out/);
  h.replies.resolve(response());
  await flush();
  assert.equal(h.name, "Existing title");
  assert.equal(h.notifications.length, 1);
});

test("manual shutdown clears timeout and does not notify or access stale context", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = harness();
  await h.command("input");
  h.emit("session_shutdown", { reason: "resume" });
  h.deactivate();
  t.mock.timers.tick(30_000);
  h.replies.reject(new Error("cancelled"));
  await flush();
  assert.equal(h.options.signal.aborted, true);
  assert.equal(h.staleAccesses, 0);
  assert.equal(h.notifications.length, 0);
});

const m = (provider: string, id: string): TestModel => ({ provider, id, name: id });

test("listed models are tried once each in order; an unlisted model is never called", async () => {
  const registry = [
    m("p", "unlisted"), m("p", "d"), m("p", "c"), m("gateway/nested", "model"), m("gateway", "deepseek/flash-eco"),
  ];
  const listed = ["gateway/deepseek/flash-eco", " gateway/nested/model ", "p/c", "p/c", "p/d"];
  const h = harness(registry, titleModels(listed));
  h.start();
  const failures = [
    () => h.replies.reject(new Error("503")),
    () => h.replies.resolve(response("length", "")),
    () => h.replies.resolve(response("stop", "  ")),
    () => h.replies.resolve(response("error")),
  ];
  for (const fail of failures) {
    fail();
    await flush();
  }
  assert.deepEqual(h.requests.map((r) => r.model.id), ["deepseek/flash-eco", "model", "c", "d"]);
  assert.equal(h.name, undefined);
  assert.equal(h.notifications.length, 1);
  assert.match(h.notifications[0], /Auto-title could not generate/);
});

test("fallback success titles the session once and names the model used", async () => {
  const h = harness([m("p", "a"), m("p", "b")]);
  h.start();
  h.requests[0].replies.reject(new Error("502"));
  await flush();
  h.requests[1].replies.resolve(response("stop", "Fallback title"));
  await flush();
  assert.equal(h.name, "Fallback title");
  assert.equal(h.notifications.length, 1);
  assert.match(h.notifications[0], /Fallback title.*\(b,/);
});

test("an unknown listed model is skipped with a warning, never replaced by an unlisted one", async () => {
  const h = harness([m("p", "unlisted"), m("p", "b")], titleModels(["missing/model", "p/b"]));
  h.start();
  assert.deepEqual(h.requests.map((r) => r.model.id), ["b"]);
  assert.match(h.notifications[0], /"missing\/model" not found/);

  const none = harness([m("p", "unlisted")], titleModels(["missing/model"]));
  await none.command("input");
  await flush();
  assert.equal(none.calls, 0);
  assert.match(none.notifications[1], /Could not generate/);
});

for (const [label, settings] of Object.entries<string | object>({
  "no extensionModels": {},
  "only another extension's models": { extensionModels: { "bias-memory": ["p/a"] } },
  "an empty list": titleModels([]),
  "blank entries": titleModels([" "]),
  "a string instead of a list": titleModels("p/a"),
  "a non-string entry": titleModels(["p/a", 1]),
  "broken JSON": "{ not json",
})) {
  test(`${label} in settings.json: no model is called and the notice says what to set`, async () => {
    const h = harness([m("p", "a")], settings);
    h.start();
    h.start("second prompt");
    await flush();
    assert.equal(h.notifications.length, 1, "automatic naming warns once per session");
    await h.command("input");
    await flush();
    assert.equal(h.calls, 0);
    assert.equal(h.notifications.length, 2);
    for (const notice of h.notifications) {
      assert.ok(notice.includes(settingsPath));
      assert.ok(notice.includes('"extensionModels": { "pi-auto-title": ["provider/model", "provider/fallback-model"] }'));
    }
  });
}

test("auto-title.json, PI_AUTO_TITLE_MODEL and project settings do not choose a model", async () => {
  const oldConfig = join(agentDir, "auto-title.json");
  const projectDir = join(agentDir, ".pi");
  writeFileSync(oldConfig, JSON.stringify({ models: ["p/a"] }));
  mkdirSync(projectDir);
  writeFileSync(join(projectDir, "settings.json"), JSON.stringify(titleModels(["p/a"])));
  process.env.PI_AUTO_TITLE_MODEL = "p/a";
  try {
    const unset = harness([m("p", "a"), m("p", "b")], {});
    unset.start();
    await unset.command("input");
    await flush();
    assert.equal(unset.calls, 0);

    const set = harness([m("p", "a"), m("p", "b")], titleModels(["p/b"]));
    set.start();
    set.replies.reject(new Error("503"));
    await flush();
    assert.deepEqual(set.requests.map((r) => r.model.id), ["b"]);
  } finally {
    delete process.env.PI_AUTO_TITLE_MODEL;
    rmSync(oldConfig);
    rmSync(projectDir, { recursive: true });
  }
});

test("an edited model list applies to the next request without a reload", async () => {
  const h = harness([m("p", "a"), m("p", "b")], {});
  h.start();
  assert.equal(h.calls, 0);
  writeSettings(titleModels(["p/b"]));
  await h.command("input");
  assert.deepEqual(h.requests.map((r) => r.model.id), ["b"]);
  h.replies.resolve(response());
  await flush();
  assert.equal(h.name, "한국어 세션 제목");
});

test("shutdown or rename between attempts stops the fallback chain silently", async () => {
  const shutdown = harness([m("p", "a"), m("p", "b")]);
  shutdown.start();
  shutdown.emit("session_shutdown", { reason: "quit" });
  shutdown.deactivate();
  shutdown.requests[0].replies.reject(new Error("aborted"));
  await flush();
  assert.equal(shutdown.calls, 1);
  assert.equal(shutdown.staleAccesses, 0);
  assert.equal(shutdown.notifications.length, 0);

  const renamed = harness([m("p", "a"), m("p", "b")]);
  await renamed.command("input");
  renamed.rename("Manual");
  renamed.requests[0].replies.reject(new Error("503"));
  await flush();
  assert.equal(renamed.calls, 1);
  assert.equal(renamed.name, "Manual");
  assert.equal(renamed.notifications.length, 0);
});
