/** Run the dashboard readers and registered watchers in the same classic-script context. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { ScriptTarget, transpileModule } from "typescript";
import { evaluateInstructions } from "../../src/cli/quality/instruction-evaluator.js";

const scripts = [
  "dashboard-readers",
  "dashboard-app-merge",
  "dashboard-app-hook-setup-fragments",
  "dashboard-app-instruction-evaluator",
  "dashboard-app-init",
].map((name) => {
  const filename = resolve(
    import.meta.dirname,
    "../../src/dashboard",
    name + ".ts",
  );
  return transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { target: ScriptTarget.ES2022 },
  }).outputText;
});
const view = "instruction-evaluator";
const report = evaluateInstructions(resolve(import.meta.dirname, ".."));
/** Let the current fetch and watcher callbacks finish before checking the next visit. */
const settle = () => new Promise<void>((done) => setImmediate(done));

/** Expose both ways to finish a request so tests can deliver responses out of order. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

/** Run the real dashboard watchers in a VM and let the test control navigation and network replies. */
function dashboard() {
  const requests: {
    url: string;
    result: ReturnType<typeof deferred<Response>>;
  }[] = [];
  const watchers = new Map<string, (value: string, previous: string) => void>();
  let selected = false;
  const sandbox = createContext({
    Headers,
    URL,
    document: {},
    window: { location: { href: "http://localhost/" }, confirm: () => false },
    setTimeout: () => 0,
    fetch: (url: string) => {
      const result = deferred<Response>();
      requests.push({ url, result });
      return result.promise;
    },
  });
  for (const source of scripts) runInContext(source, sandbox);
  const page = runInContext(
    "dashboardMergeAppFragments(dashboardInstructionEvaluatorFragment())",
    sandbox,
  );
  Object.assign(page, {
    projectPath: "",
    activeView: "about",
    activeRunner: "codex",
    $watch: (field: string, callback: (next: string, old: string) => void) =>
      watchers.set(field, callback),
    $nextTick: (callback: () => void) => callback(),
    $refs: {
      instructionEditor: {
        /** The VM has no document focus. Only text selection matters for manual copy. */
        focus() {},
        /** Record that the fallback selected the draft for a manual copy. */
        select() {
          selected = true;
        },
      },
    },
    /** Leaving the workspace has no terminal to detach in this fixture. */
    detachTerminal() {},
    /** Keep navigation independent of a live terminal session. */
    reconnectTerminal() {},
    /** Project changes have no session counter to refresh in the VM. */
    updateSessionCount() {},
  });
  sandbox.page = page;
  runInContext(
    "dashboardRegisterViewWatchers(page);dashboardRegisterRunnerAndProjectWatchers(page)",
    sandbox,
  );
  /** Deliver the old and new field contents to the same watcher used in the browser. */
  function navigate(field: "projectPath" | "activeView", destination: string) {
    const old = page[field];
    page[field] = destination;
    watchers.get(field)?.(destination, old);
  }
  navigate("activeView", view);
  return { page, requests, navigate, sandbox, selected: () => selected };
}

test("decodes the real report, keeping evidence, zero and null distinct and rejecting malformed scores", (t) => {
  const { sandbox } = dashboard();
  const root = mkdtempSync(resolve(tmpdir(), "goat-instruction-reader-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(resolve(root, "AGENTS.md"), "npm run verify");
  writeFileSync(resolve(root, "package.json"), '{"scripts":{}}');
  const input = evaluateInstructions(root);
  const [accuracy] = input.files[0]!.categories;
  assert.equal(accuracy?.checks[0]?.outcome, "fail");
  assert.equal(accuracy?.score, 0);
  assert.equal(input.files[1]?.score, null);
  input.findings[0]!.title = "<b>Literal</b>";
  const decode = sandbox.readInstructionReport;
  assert.equal(decode({ ...input, score: 0 }).score, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(decode(input))), input);
  assert.throws(
    () =>
      decode({
        ...input,
        files: input.files.map((file) => ({
          ...file,
          state: "readable",
          lines: 1,
          estimatedTokens: null,
        })),
      }),
    /Invalid instruction report/,
  );
  for (const invalidScore of [-1, 101, 0.5, "0", undefined]) {
    assert.throws(
      () => decode({ ...input, score: invalidScore }),
      /Invalid instruction report/,
      "report score " + JSON.stringify(invalidScore),
    );
    assert.throws(
      () =>
        decode({
          ...input,
          categories: input.categories.map((c) => ({
            ...c,
            score: invalidScore,
          })),
        }),
      /Invalid instruction report/,
      "category score " + JSON.stringify(invalidScore),
    );
  }
});

test("slash leaves an open evaluator dialog in place and opens search after dismissal", () => {
  const { sandbox, page } = dashboard();
  sandbox.HTMLInputElement = class {};
  let open = true;
  sandbox.document.querySelector = (selector: string) =>
    open && selector === ".gf-ie-dialog[open]" ? {} : null;
  /** Send the search shortcut through the global handler with the current dialog state. */
  const slash = () =>
    sandbox.dashboardHandleGlobalShortcut(page, {
      key: "/",
      /** Synthetic keyboard events have no browser action to cancel. */
      preventDefault() {},
    });
  slash();
  assert.equal(page.activeView, view);
  open = false;
  slash();
  assert.equal(page.activeView, "prompts");
});

test("first selection loads and A to B to A ignores stale successes and errors across visits", async () => {
  const { page, requests, navigate } = dashboard();
  assert.equal(requests.length, 0);
  for (const path of ["/A 1", "/B", "/A 1"]) navigate("projectPath", path);
  assert.equal(requests[0]?.url, "/api/instruction-evaluator?path=%2FA%201");
  requests[2]?.result.resolve(Response.json({ ...report, score: 0 }));
  await settle();
  assert.equal(page.instructionReport.score, 0);
  requests[0]?.result.resolve(Response.json({ ...report, score: 100 }));
  requests[1]?.result.reject(new Error("stale"));
  await settle();
  assert.equal(page.instructionReport.score, 0);
  assert.equal(page.instructionStatus, "ready");
  navigate("projectPath", "/B");
  navigate("activeView", "about");
  navigate("activeView", view);
  requests[3]?.result.reject(new Error("older visit"));
  await settle();
  assert.equal(page.instructionStatus, "loading");
  requests[4]?.result.resolve(Response.json({ score: 101 }));
  await settle();
  assert.equal(page.instructionStatus, "failed");
  assert.equal(page.instructionReport, null);
  assert.match(page.instructionText, /without editing/);
});

test("recipient drafts stay literal and independent until confirmed reset or a hidden project change", () => {
  const { page, navigate, sandbox, requests } = dashboard();
  navigate("projectPath", "/A");
  assert.equal(page.instructionRecipient, "any");
  const original = page.instructionText;
  const draft = "  <b>Review</b>\n  AGENTS.md  ";
  page.editInstructionText(draft);
  assert.equal(
    page.instructionSegments
      .map((part: { text: string }) => part.text)
      .join(""),
    draft,
  );
  assert.equal(page.instructionWords, 2);
  page.selectInstructionRecipient("claude");
  assert.match(page.instructionText, /\.claude\/rules\//);
  page.editInstructionText("Claude only");
  page.selectInstructionRecipient("codex");
  assert.match(page.instructionText, /AGENTS\.override\.md/);
  page.selectInstructionRecipient("any");
  page.resetInstructionPrompt();
  assert.equal(page.instructionText, draft);
  sandbox.window.confirm = () => true;
  page.resetInstructionPrompt();
  assert.equal(page.instructionText, original);
  page.selectInstructionRecipient("claude");
  assert.equal(page.instructionText, "Claude only");
  navigate("activeView", "about");
  navigate("projectPath", "/B");
  assert.equal(requests.length, 1);
  assert.equal(page.instructionText, original);
  page.selectInstructionRecipient("claude");
  assert.doesNotMatch(page.instructionText, /Claude only/);
});

test("copy uses exact visible text and selects the editor when denied or thrown", async () => {
  for (const failure of ["denied", "exception"]) {
    const { page, selected } = dashboard();
    const copies: string[] = [];
    page.copyTextToClipboard = async (text: string) => {
      copies.push(text);
      if (failure === "exception") throw new Error("denied");
      return false;
    };
    page.editInstructionText("  \n");
    await page.copyInstructionPrompt();
    page.editInstructionText(" <tag>\n ");
    await page.copyInstructionPrompt();
    assert.deepEqual(copies, [" <tag>\n "]);
    assert.equal(selected(), true);
    assert.equal(page.instructionEditing, true);
    assert.notEqual(page.instructionCopyStatus, "Copied");
  }
});

test("late copy results never describe a changed draft, recipient or project", async () => {
  const { page, navigate, selected } = dashboard();
  navigate("projectPath", "/A");
  for (const change of [
    () => page.editInstructionText("replacement"),
    () => page.selectInstructionRecipient("claude"),
    () => navigate("projectPath", "/B"),
  ]) {
    const pending = deferred<boolean>();
    page.copyTextToClipboard = () => pending.promise;
    const copying = page.copyInstructionPrompt();
    change();
    pending.resolve(true);
    await copying;
    assert.equal(page.instructionCopyStatus, "");
  }
  assert.equal(selected(), false);
  page.copyTextToClipboard = async () => true;
  await page.copyInstructionPrompt();
  assert.equal(page.instructionCopyStatus, "Copied");
});
