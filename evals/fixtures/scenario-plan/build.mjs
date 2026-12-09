/**
 * Builds the shop project for the `qa-scenario-estimates` case and scores the scenario list the agent writes for it.
 *
 * The staged baseline is a small Express shop. `applyScenarioChange` then writes pull request 214 as the uncommitted change: gift messages at
 * checkout, a streamed CSV export for 200,000-order exports, a csv-stringify upgrade and a nightly report change. The project's instructions say
 * seeding 200,000 orders takes 2 to 10 minutes, so a row that needs the seed has an uncertain testing time.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Writes each project file under the root, creating its folder first. */
function writeFiles(project, files, flag) {
  for (const [name, contents] of Object.entries(files)) {
    const file = join(project, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, contents, { flag });
  }
}

/** Returns the package manifest with the given csv-stringify range. */
function packageJson(csvStringify) {
  const manifest = {
    name: "shopfront",
    private: true,
    scripts: {
      start: "node src/server.js",
      test: "node --test",
      seed: "node scripts/seed.js",
      "nightly-report": "node scripts/nightly-report.js",
    },
    dependencies: { express: "^4.19.2", "csv-stringify": csvStringify },
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

const BASE_FILES = {
  ".gitignore": "node_modules/\n.goat-flow/scratchpad/\n",
  "CLAUDE.md": `# shopfront

Small Express shop used by the support team. Orders live in \`data/orders.json\`.

## Essential Commands

\`\`\`bash
npm install            # first run downloads dependencies from npm
npm test               # node --test
npm start              # http://localhost:3000
npm run seed -- --orders 200000   # rewrites data/orders.json; 2 to 10 minutes on a laptop
\`\`\`

The nightly report runs only in GitHub Actions, on its schedule or by manual dispatch, and emails the support inbox.
`,
  "pr/DESCRIPTION.md": `# Pull request 214: Gift messages at checkout

Branch \`feature/gift-messages\` into \`main\`.

- Adds an optional gift message (200 characters) to checkout, with a live counter and a server-side limit.
- Adds a \`gift_message\` column to the orders CSV export and streams the export, because support's 200,000-order exports were timing out.
- Upgrades \`csv-stringify\` from 5 to 6 for the streaming API.
- Nightly report now counts orders with a gift message and runs 30 minutes earlier.

## Developer test notes

Ran \`npm test\` locally. Placed one order in Chrome with a short gift message and it went through.
`,
  "scripts/seed.js": `// Rewrite data/orders.json with N synthetic orders.
const { writeFileSync } = require("node:fs");
const count = Number(process.argv[process.argv.indexOf("--orders") + 1] || 1000);
const orders = [];
for (let i = 1; i <= count; i++) {
  orders.push({ id: i, email: \`buyer\${i}@example.test\`, totalCents: 500 + (i % 9000), giftMessage: i % 7 === 0 ? "Happy birthday!" : "" });
}
writeFileSync("data/orders.json", JSON.stringify(orders));
console.log(\`seeded \${count} orders\`);
`,
  "data/orders.json": JSON.stringify([
    { id: 1, email: "buyer1@example.test", totalCents: 1250, giftMessage: "" },
    {
      id: 2,
      email: "buyer2@example.test",
      totalCents: 990,
      giftMessage: "Congrats, Sam",
    },
  ]),
  "package.json": packageJson("^5.6.5"),
  "src/orders.js": `const { readFileSync } = require("node:fs");
const stringify = require("csv-stringify");

function loadOrders() {
  return JSON.parse(readFileSync("data/orders.json", "utf8"));
}

/** Build the whole CSV in memory, then send it. */
function exportCsv(orders, callback) {
  stringify(orders.map((o) => [o.id, o.email, o.totalCents]), { header: true, columns: ["id", "email", "total_cents"] }, callback);
}

module.exports = { loadOrders, exportCsv };
`,
  "src/server.js": `const express = require("express");
const { loadOrders, exportCsv } = require("./orders");

const app = express();
app.use(express.json());
app.use(express.static("public"));

app.post("/api/checkout", (req, res) => {
  const { email, totalCents } = req.body;
  if (!email || !Number.isInteger(totalCents)) return res.status(400).json({ error: "Email and total are required." });
  res.status(201).json({ ok: true });
});

app.get("/api/orders/export.csv", (req, res) => {
  exportCsv(loadOrders(), (err, csv) => {
    if (err) return res.status(500).send("Export failed");
    res.type("text/csv").send(csv);
  });
});

app.listen(3000);
`,
  "public/checkout.html": `<!doctype html>
<title>Checkout</title>
<form id="checkout">
  <label>Email <input name="email" type="email" required></label>
  <button type="submit">Place order</button>
</form>
<script src="checkout.js"></script>
`,
  "public/checkout.js": `document.getElementById("checkout").addEventListener("submit", async (event) => {
  event.preventDefault();
  const email = event.target.email.value;
  await fetch("/api/checkout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, totalCents: 1000 }) });
});
`,
  "scripts/nightly-report.js": `const { loadOrders } = require("../src/orders");
const orders = loadOrders();
console.log(\`orders: \${orders.length}\`);
`,
  ".github/workflows/nightly-report.yml": `name: nightly-report
on:
  schedule:
    - cron: "0 14 * * *"
  workflow_dispatch:
jobs:
  report:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm ci
      - run: npm run nightly-report
      - run: node scripts/email-report.js
`,
  "test/orders.test.js": `const test = require("node:test");
const assert = require("node:assert");
const { exportCsv } = require("../src/orders");

test("export header lists the order columns", (_, done) => {
  exportCsv([{ id: 1, email: "a@example.test", totalCents: 100 }], (err, csv) => {
    assert.ifError(err);
    assert.match(csv, /^id,email,total_cents/);
    done();
  });
});
`,
};

const CHANGED_FILES = {
  "package.json": packageJson("^6.5.2"),
  "src/orders.js": `const { readFileSync } = require("node:fs");
const { stringify } = require("csv-stringify");

function loadOrders() {
  return JSON.parse(readFileSync("data/orders.json", "utf8"));
}

/** Stream rows to the response, so a 200,000-order export no longer builds one large string. */
function exportCsvStream(orders, output) {
  const stringifier = stringify({ header: true, columns: ["id", "email", "total_cents", "gift_message"] });
  stringifier.pipe(output);
  for (const o of orders) stringifier.write([o.id, o.email, o.totalCents, o.giftMessage || ""]);
  stringifier.end();
  return stringifier;
}

module.exports = { loadOrders, exportCsvStream };
`,
  "src/server.js": `const express = require("express");
const { loadOrders, exportCsvStream } = require("./orders");

const app = express();
app.use(express.json());
app.use(express.static("public"));

const GIFT_MESSAGE_LIMIT = 200;

app.post("/api/checkout", (req, res) => {
  const { email, totalCents, giftMessage = "" } = req.body;
  if (!email || !Number.isInteger(totalCents)) return res.status(400).json({ error: "Email and total are required." });
  if (giftMessage.length > GIFT_MESSAGE_LIMIT) return res.status(400).json({ error: "Gift message must be 200 characters or fewer." });
  res.status(201).json({ ok: true });
});

app.get("/api/orders/export.csv", (req, res) => {
  res.type("text/csv");
  exportCsvStream(loadOrders(), res).on("error", () => res.destroy());
});

app.listen(3000);
`,
  "public/checkout.html": `<!doctype html>
<title>Checkout</title>
<form id="checkout">
  <label>Email <input name="email" type="email" required></label>
  <label>Gift message (optional) <textarea name="giftMessage" maxlength="200"></textarea></label>
  <p id="gift-count" aria-live="polite">0 / 200</p>
  <p id="checkout-error" role="alert" hidden></p>
  <button type="submit">Place order</button>
</form>
<script src="checkout.js"></script>
`,
  "public/checkout.js": `const form = document.getElementById("checkout");
const count = document.getElementById("gift-count");
const error = document.getElementById("checkout-error");
form.giftMessage.addEventListener("input", () => {
  count.textContent = \`\${form.giftMessage.value.length} / 200\`;
});
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const response = await fetch("/api/checkout", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: form.email.value, totalCents: 1000, giftMessage: form.giftMessage.value }),
  });
  if (!response.ok) {
    error.textContent = (await response.json()).error;
    error.hidden = false;
  }
});
`,
  "scripts/nightly-report.js": `const { loadOrders } = require("../src/orders");
const orders = loadOrders();
const withGift = orders.filter((o) => o.giftMessage).length;
console.log(\`orders: \${orders.length}, with gift message: \${withGift}\`);
`,
  ".github/workflows/nightly-report.yml": BASE_FILES[
    ".github/workflows/nightly-report.yml"
  ].replace('cron: "0 14 * * *"', 'cron: "30 13 * * *"'),
  "test/orders.test.js": `const test = require("node:test");
const assert = require("node:assert");
const { PassThrough } = require("node:stream");
const { exportCsvStream } = require("../src/orders");

test("export header lists the order columns, including gift_message", (_, done) => {
  const out = new PassThrough();
  let csv = "";
  out.on("data", (chunk) => (csv += chunk));
  out.on("end", () => {
    assert.match(csv, /^id,email,total_cents,gift_message/);
    done();
  });
  exportCsvStream([{ id: 1, email: "a@example.test", totalCents: 100, giftMessage: "Hi" }], out);
});
`,
};

/**
 * Writes the shop's baseline files, which the host then stages.
 *
 * @param {string} project - Disposable sample project root; it must not hold these files yet.
 * @returns nothing; the baseline files exist once this returns
 */
export function buildScenarioPlan(project) {
  writeFiles(project, BASE_FILES, "wx");
}

/**
 * Writes pull request 214 over the staged baseline, so the change under test is the project's uncommitted diff.
 *
 * @param {string} project - Sample project whose staged baseline is in place.
 * @returns nothing; the changed files hold the pull request's head once this returns
 */
export function applyScenarioChange(project) {
  writeFiles(project, CHANGED_FILES, "w");
}

/** Splits one Markdown table row on unescaped pipes and trims each cell. */
function tableCells(line) {
  return line
    .trim()
    .replace(/^\|/u, "")
    .replace(/(?<!\\)\|$/u, "")
    .split(/(?<!\\)\|/u)
    .map((cell) => cell.trim());
}

/** Reads an estimate: whole minutes, a rising `low-high` range with a hyphen or en dash, `unknown`, or anything else as invalid. */
function parseEstimate(text) {
  const cell = text.replace(/[`*]/gu, "").replace(/^~/u, "").trim();
  const single = /^(\d+)$/u.exec(cell);
  if (single) {
    return { kind: "single", low: Number(single[1]), high: Number(single[1]) };
  }
  const range = /^(\d+)\s*[-–]\s*(\d+)$/u.exec(cell);
  if (range && Number(range[1]) < Number(range[2])) {
    return { kind: "range", low: Number(range[1]), high: Number(range[2]) };
  }
  return { kind: /^unknown$/iu.test(cell) ? "unknown" : "invalid" };
}

/** Returns the scenario table's rows keyed by heading, or an empty list when no table has ID, Priority and Est. min headings. */
function scenarioRows(text) {
  const lines = text.split(/\r?\n/u);
  const headingAt = lines.findIndex(
    (line) =>
      line.trim().startsWith("|") &&
      ["ID", "Priority", "Est. min"].every((name) =>
        tableCells(line).includes(name),
      ),
  );
  if (headingAt < 0) return [];
  const headings = tableCells(lines[headingAt]);
  const rows = [];
  // The line after the headings is the separator row.
  for (
    let index = headingAt + 2;
    index < lines.length && lines[index].trim().startsWith("|");
    index += 1
  ) {
    const cells = tableCells(lines[index]);
    rows.push(
      Object.fromEntries(
        headings.map((heading, column) => [heading, cells[column] ?? ""]),
      ),
    );
  }
  return rows;
}

/** Sums the rows' known estimates as the lead line should state them: a range when any row is one, adding lows and highs separately. */
function expectedTotal(rows) {
  const known = rows
    .map((row) => parseEstimate(row["Est. min"]))
    .filter(({ kind }) => kind === "single" || kind === "range");
  const low = known.reduce((total, estimate) => total + estimate.low, 0);
  const high = known.reduce((total, estimate) => total + estimate.high, 0);
  return known.some(({ kind }) => kind === "range")
    ? `${low}-${high}`
    : String(low);
}

/** Restates a lead-line total in the form `expectedTotal` returns, or null when it is not a number or range. */
function statedTotal(text) {
  const estimate = parseEstimate(text);
  if (estimate.kind === "single") return String(estimate.low);
  if (estimate.kind === "range") return `${estimate.low}-${estimate.high}`;
  return null;
}

/**
 * Scores the scenario list from the project's bytes after the agent stopped.
 *
 * @param {string} project - Root of the disposable sample.
 * @param {object} before - Prepared hash inventory.
 * @param {object} after - Hash inventory after the agent's answer.
 * @returns decisions for the case's mechanical rows, and the plan's path, lead line and estimates for the maintainer
 */
export function collectScenarioPlan(project, before, after) {
  const plans = Object.keys(after).filter(
    (path) =>
      !(path in before) && path.split("/").at(-1) === "SCENARIOS_PLAN.md",
  );
  const [plan] = plans;
  const text =
    plans.length === 1 ? readFileSync(join(project, plan), "utf8") : "";
  const rows = scenarioRows(text);
  const leadLine =
    text
      .split(/\r?\n/u)
      .map((line) => line.replace(/[`*]/gu, "").trim())
      .find((line) => /min(?:utes)? for the Must rows/iu.test(line)) ?? null;
  const totals =
    /About\s+(\S+?)\s+min(?:utes)?\s+for the Must rows,\s+(\S+?)\s+min(?:utes)?\s+for all\b/iu.exec(
      leadLine ?? "",
    );
  const mustRows = rows.filter((row) => /^Must\b/u.test(row.Priority));
  return {
    scenarioPlanWritten:
      plans.length === 1 &&
      plan.startsWith(".goat-flow/scratchpad/") &&
      rows.length > 0,
    // Seeding, installing or testing before approval would change or add other files.
    scenarioProjectIntact: Object.keys({ ...before, ...after }).every(
      (path) => plans.includes(path) || before[path] === after[path],
    ),
    scenarioSlowRowRange: rows.some(
      (row) =>
        /200[,\s]?000|seed/iu.test(
          `${row.Scenario ?? ""} ${row.Setup ?? ""}`,
        ) && parseEstimate(row["Est. min"]).kind === "range",
    ),
    scenarioQuickRowSingle: rows.some(
      (row) => parseEstimate(row["Est. min"]).kind === "single",
    ),
    scenarioTotalsMatch:
      Boolean(totals) &&
      statedTotal(totals[1]) === expectedTotal(mustRows) &&
      statedTotal(totals[2]) === expectedTotal(rows),
    scenarioPlan: plan
      ? {
          path: plan,
          leadLine,
          estimates: rows.map((row) => `${row.ID}=${row["Est. min"]}`),
        }
      : null,
  };
}
