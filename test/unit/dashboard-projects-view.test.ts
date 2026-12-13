/**
 * Projects view binding test: a registered project without aliases must render its row without a console error.
 * Alpine evaluates `x-text` and `:title` even while `x-show` hides the element, so each binding must accept a missing `paths` list.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { it } from "node:test";
import { createContext, runInContext } from "node:vm";

const PROJECTS_VIEW_PATH = resolve(
  import.meta.dirname,
  "..",
  "..",
  "src",
  "dashboard",
  "views",
  "projects.html",
);

it("renders the alias row's bindings for a project without saved aliases", () => {
  const view = readFileSync(PROJECTS_VIEW_PATH, "utf8");
  const start = view.indexOf(
    'x-show="project.paths && project.paths.length > 1"',
  );
  assert.notEqual(start, -1, "the alias row must keep its x-show guard");
  const row = view.slice(start, view.indexOf("></div>", start));
  const bindings = [...row.matchAll(/(?:x-text|:title)="([^"]+)"/gu)].map(
    (match) => match[1] ?? "",
  );
  assert.equal(bindings.length, 2, row);
  for (const project of [
    { path: "/work/app" },
    { path: "/work/app", paths: ["/work/app", "/mnt/app"] },
  ])
    for (const binding of bindings)
      assert.doesNotThrow(
        () => runInContext(binding, createContext({ project })),
        `${binding} with ${JSON.stringify(project)}`,
      );
  assert.equal(
    runInContext(
      bindings[0] ?? "",
      createContext({ project: { paths: ["/work/app", "/mnt/app"] } }),
    ),
    "Aliases: 2",
  );
});
