import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import registerAutoTitle from "../extensions/index.ts";

// Tests run in their own process; local user configuration must not select a different path.
delete process.env.PI_AUTO_TITLE_MODEL;

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
const model = { id: "cheap", reasoning: false, cost: { input: 1, output: 1 } };
const response = (stopReason = "stop", text = "한국어 세션 제목") => ({
  stopReason,
  content: [{ type: "thinking", thinking: "not a title" }, { type: "text", text }],
  usage: { cost: { total: 0.001 } },
});

function harness() {
  const handlers = new Map<string, (event: object, ctx: ExtensionContext) => unknown>();
  const replies = Promise.withResolvers<ReturnType<typeof response>>();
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
    getSessionName: () => { checkLive(); return name; },
    setSessionName: (title: string) => { checkLive(); name = title; },
  } as unknown as ExtensionAPI;
  const ctx = {
    modelRegistry: {
      getAvailable: () => [model],
      find: () => model,
      complete: (selected: unknown, context: typeof request, opts: typeof options) => {
        assert.equal(selected, model);
        calls++;
        request = context;
        options = opts;
        return replies.promise;
      },
    },
    sessionManager: { getEntries: () => [] },
    ui: { notify: (message: string) => { checkLive(); notifications.push(message); } },
  } as unknown as ExtensionContext;
  registerAutoTitle(pi);
  const emit = (event: string, payload: object = {}) => handlers.get(event)!(payload, ctx);
  emit("session_start");
  return {
    emit, replies, notifications, ctx,
    get name() { return name; },
    get calls() { return calls; },
    get staleAccesses() { return staleAccesses; },
    get request() { return request!; },
    get options() { return options!; },
    rename: (title: string) => { name = title; },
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
  missing.ctx.modelRegistry.getAvailable = () => [];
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
    assert.equal(h.calls, 1, "must not retry");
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
  assert.equal(h.notifications.length, 0);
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
