/** Check preset visibility, badges and keyboard navigation against the shipped prompt catalog. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { createContext, runInContext } from "node:vm";
import { ScriptTarget, transpileModule } from "typescript";

type PresetRow = { id: string };
type PresetRuntime = ReturnType<typeof createContext> & {
  /** Decode one shipped catalog row using the browser reader. */
  readPreset(raw: unknown): PresetRow | null;
  /** Return the cards a user can browse on the Prompts screen. */
  dashboardBrowsablePresets(state: {
    presets: PresetRow[];
    customPrompts: unknown[];
  }): PresetRow[];
  /** Return the visible compatibility badges for one card. */
  dashboardPresetBadges(preset: PresetRow): Array<{ label: string }>;
  /** Return the same selection methods and filtered list that the Prompts view binds. */
  dashboardPromptBrowserStateFragment(): {
    presetFilter: string;
    presetSearch: string;
    selectedPreset: PresetRow | null;
    filteredPresets: PresetRow[];
    /** Move one row in the requested direction and reveal the selection. */
    selectPresetByOffset(delta: number): void;
  };
};

/** Load the browser's own getters so a second navigation order cannot hide behind a test fixture. */
function loadPresets() {
  const scrolled: string[] = [];
  const runtime = createContext({
    URL,
    window: { location: { href: "http://localhost/" } },
    requestAnimationFrame: (callback: () => void) => callback(),
    document: {
      getElementById: (id: string) => ({
        scrollIntoView: () => scrolled.push(id),
      }),
    },
  }) as PresetRuntime;
  const source = [
    "dashboard-readers.ts",
    "dashboard-model-readers.ts",
    "dashboard-custom-prompts.ts",
    "dashboard-prompts.ts",
    "dashboard-app-prompts-audit-fragments.ts",
  ]
    .map((file) =>
      readFileSync(
        new URL(`../../src/dashboard/${file}`, import.meta.url),
        "utf8",
      ),
    )
    .join("\n");
  runInContext(
    transpileModule(source, {
      compilerOptions: { target: ScriptTarget.ES2023 },
    }).outputText,
    runtime,
  );
  const catalog: unknown[] = JSON.parse(
    readFileSync(
      new URL("../../src/dashboard/preset-prompts.json", import.meta.url),
      "utf8",
    ),
  );
  const presets = catalog.map((raw) => {
    const preset = runtime.readPreset(raw);
    assert.ok(preset, "every shipped preset must decode");
    return preset;
  });
  const browser = Object.assign(runtime.dashboardPromptBrowserStateFragment(), {
    presets,
    customPrompts: [],
    presetFavorites: ["error"],
  });
  return { runtime, presets, browser, scrolled };
}

it("lets Alpine initialize prompt keyboard navigation once", () => {
  const shell = readFileSync(
    new URL("../../src/dashboard/index.html", import.meta.url),
    "utf8",
  );
  const root = shell.match(/<html\b[^>]*>/u)?.[0];
  assert.ok(root?.includes('x-data="app()"'));
  // Alpine calls the data object's init method automatically.
  assert.doesNotMatch(root, /x-init="[^"]*\binit\(/u);
});

it("follows the pinned first prompt and wraps in visible order", () => {
  const { browser } = loadPresets();
  const visible = browser.filteredPresets;
  assert.equal(visible[0]?.id, "error");
  browser.selectPresetByOffset(1);
  assert.equal(browser.selectedPreset?.id, visible[0]!.id);
  browser.selectPresetByOffset(-1);
  assert.equal(browser.selectedPreset?.id, visible.at(-1)?.id);
  browser.selectPresetByOffset(1);
  assert.equal(browser.selectedPreset?.id, visible[0]!.id);
});

it("starts at a visible edge when filtering hides the selection and stays put on empty results", () => {
  const { browser, scrolled } = loadPresets();
  const hidden = browser.filteredPresets[0]!;
  browser.presetFilter = "qa";
  const visible = browser.filteredPresets;
  assert.ok(visible.length > 1 && !visible.includes(hidden));
  for (const delta of [-1, 1]) {
    browser.selectedPreset = hidden;
    browser.selectPresetByOffset(delta);
    assert.equal(
      browser.selectedPreset?.id,
      visible.at(delta < 0 ? -1 : 0)?.id,
      `hidden selection, offset ${delta}`,
    );
  }
  browser.presetSearch = "no such prompt in the catalog";
  assert.equal(browser.filteredPresets.length, 0);
  const before = scrolled.length;
  browser.selectPresetByOffset(1);
  assert.equal(browser.selectedPreset?.id, visible[0]!.id);
  assert.equal(scrolled.length, before);
});

it("scrolls to the ID rendered on the selected prompt row", () => {
  const { browser, scrolled } = loadPresets();
  const view = readFileSync(
    new URL("../../src/dashboard/views/prompts.html", import.meta.url),
    "utf8",
  );
  const row = view.match(
    /<template\b[^>]*x-for="p in filteredPresets"[^>]*>\s*<div\b([^>]*)>/u,
  )?.[1];
  const binding = row?.match(/:id="([^"]+)"/u)?.[1];
  assert.ok(
    binding,
    "the rendered prompt row needs an ID for keyboard scrolling",
  );
  for (const delta of [1, -1]) {
    browser.selectPresetByOffset(delta);
    const selected = browser.selectedPreset;
    assert.ok(selected);
    const id = runInContext(binding, createContext({ p: selected }));
    assert.equal(id, `preset-row-${selected.id}`);
    assert.equal(scrolled.at(-1), id);
  }
});

it("keeps quality workflows out of browsing while retaining their Quality badges", () => {
  const { runtime, presets } = loadPresets();
  const visibleIds = new Set(
    runtime
      .dashboardBrowsablePresets({ presets, customPrompts: [] })
      .map((p) => p.id),
  );

  for (const id of ["skill-quality-test", "quality-check-goatflow"]) {
    const preset = presets.find((row) => row.id === id);
    assert.ok(preset, `${id} must remain in the shipped catalog`);
    assert.equal(visibleIds.has(id), false, `${id} must stay out of browsing`);
    const withoutInternalFlag = { ...preset, internalOnly: false };
    assert.equal(
      runtime.dashboardBrowsablePresets({
        presets: [withoutInternalFlag],
        customPrompts: [],
      }).length,
      0,
      `${id} must stay hidden independently of the Internal flag`,
    );
    assert.ok(
      runtime
        .dashboardPresetBadges(preset)
        .some((badge) => badge.label === "Quality"),
      `${id} must retain its Quality badge`,
    );
  }

  const ordinary = presets.find((row) => row.id === "error");
  assert.ok(ordinary);
  assert.equal(
    visibleIds.has(ordinary.id),
    true,
    "ordinary presets remain browsable",
  );
  assert.equal(
    runtime
      .dashboardPresetBadges(ordinary)
      .some((badge) => badge.label === "Quality"),
    false,
    "ordinary presets do not gain a Quality badge",
  );
});
