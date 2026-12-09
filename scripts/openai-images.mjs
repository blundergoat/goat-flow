#!/usr/bin/env node
/**
 * Generates or edits one image and records the prompt, settings, and file hashes
 * so maintainers can reproduce and compare AI Image Creation playbook runs.
 *
 * The API key comes from .env in the repository root or the --env-path file, with the process environment as the fallback.
 * It is read inside this process and sent only to the API host.
 * It is never printed, logged or written to the image record.
 */
import { createHash } from "node:crypto";
import { access, lstat, mkdir, open, readFile, unlink } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const API_BASE = "https://api.openai.com/v1";
const DEFAULT_MODEL = "gpt-image-2.6-sunburst";
// The folder above scripts/, so the same .env is found whichever directory the command runs from.
const REPOSITORY_ROOT = fileURLToPath(new URL("..", import.meta.url));
// Set once the key is chosen, so a failure message can mask that exact value whether it came from the file or the environment.
let loadedKey = "";
const FORMATS = new Map([
  [".png", "png"],
  [".jpg", "jpeg"],
  [".jpeg", "jpeg"],
  [".webp", "webp"],
]);
const IMAGE_FIELDS = new Set([
  "background",
  "complexity",
  "output_compression",
  "output_format",
  "quality",
  "size",
]);

const HELP = `Generate or edit one image with the OpenAI Images API (Node 20.12+).

Usage:
  node scripts/openai-images.mjs generate --prompt-file PROMPT.txt --out OUT.png
  node scripts/openai-images.mjs edit --image IN.png --prompt-file PROMPT.txt --out OUT.png

  --image PATH          Repeat for edit references, with the edit target first.
  --field NAME=VALUE    Repeat for ${[...IMAGE_FIELDS].join(", ")}.
  --model ID            Override OPENAI_IMAGE_MODEL (${DEFAULT_MODEL} by default).
  --env-path PATH       Read settings from PATH instead of the repository's .env.
  --help                Show usage without sending a request.

OPENAI_API_KEY and OPENAI_IMAGE_MODEL are read from .env in the repository root,
whichever directory the command runs from. The process environment fills in a
setting the file leaves out. The key is read inside this process and never printed.
Output format follows the .png, .jpg, .jpeg, or .webp extension.
Each run saves an image and an adjacent .json record. Choose unused output paths.`;

/**
 * Read KEY=value settings from an env file, so the key never has to be exported or passed on the command line.
 *
 * Comments, blank lines, an `export ` prefix and matching quotes around a value are ignored. No line's content is ever reported.
 *
 * @param path - env file to read, normally `.env` in the repository root
 * @returns the settings by name; empty when the file is missing, so every setting then comes from the process environment
 * @throws {Error} when the path exists but cannot be read, for example a folder at that path or a missing read permission.
 */
async function readEnvFile(path) {
  let text;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    // No env file, as on a fresh clone, is not an error: the process environment may still hold the key.
    if (error.code === "ENOENT") return new Map();
    throw error;
  }
  // Windows PowerShell 5.1 writes a byte-order mark first, which would otherwise hide the first setting's name.
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  const settings = new Map();
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim();
    // Blank lines and # notes, such as a template's explanations, hold no setting.
    if (!line || line.startsWith("#")) continue;
    // A line copied from a shell profile, such as export OPENAI_API_KEY=..., still counts.
    if (line.startsWith("export ")) line = line.slice(7).trim();
    const equals = line.indexOf("=");
    // A line without = or without a name is not a setting, so it is skipped rather than guessed at.
    if (equals < 1) continue;
    let settingValue = line.slice(equals + 1).trim();
    // Matching quotes around a value, as in OPENAI_IMAGE_MODEL="some-model", are the file's syntax, not part of the value.
    if (
      settingValue.length >= 2 &&
      settingValue[0] === settingValue.at(-1) &&
      `"'`.includes(settingValue[0])
    ) {
      settingValue = settingValue.slice(1, -1);
    }
    settings.set(line.slice(0, equals).trim(), settingValue);
  }
  return settings;
}

/**
 * Pick one setting: the env file wins, and the process environment fills what the file leaves out.
 *
 * @param name - setting name, such as OPENAI_API_KEY
 * @param fileSettings - settings read from the env file
 * @returns the trimmed value, or an empty string when neither source has one; an empty value in the file counts as unset
 */
function readSetting(name, fileSettings) {
  return (fileSettings.get(name) || process.env[name] || "").trim();
}

/**
 * Convert repeated NAME=VALUE options into API fields for the selected output format.
 * @throws {Error} for unsupported fields or a format or compression mismatch.
 */
function parseFields(fieldOptions, format) {
  const fields = { output_format: format };
  for (const arg of fieldOptions) {
    const equals = arg.indexOf("=");
    const name = arg.slice(0, equals).trim();
    const fieldValue = arg.slice(equals + 1).trim();
    if (equals < 1 || !IMAGE_FIELDS.has(name) || !fieldValue) {
      throw new Error(
        "--field expects a supported name=value pair. See --help.",
      );
    }
    if (name === "output_format" && fieldValue !== format) {
      throw new Error("output_format must match the --out extension.");
    }
    if (name === "output_compression") {
      if (
        format === "png" ||
        !/^\d{1,3}$/.test(fieldValue) ||
        Number(fieldValue) > 100
      ) {
        throw new Error(
          "output_compression expects a whole number from 0 to 100 for JPEG or WebP.",
        );
      }
      fields[name] = Number(fieldValue);
    } else {
      fields[name] = fieldValue;
    }
  }
  return fields;
}

/**
 * Check for an occupied output path before a paid request. A dangling symlink also counts as occupied.
 *
 * @param {string} path - Planned image or JSON record path.
 * @returns {Promise<void>} Resolves only when the path is absent.
 * @throws {Error} When the path is occupied or its status cannot be read.
 */
async function requireUnusedPath(path) {
  try {
    await lstat(path);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  throw new Error(`Output already exists: ${path}. Choose a new --out path.`);
}

/**
 * Fingerprint image contents so the JSON record can identify the files from the run.
 *
 * @param {Buffer} bytes - Original input or decoded output image bytes.
 * @returns {string} Lowercase hexadecimal SHA-256 digest for the record.
 */
function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Read an edit reference and derive its upload media type from the filename extension.
 *
 * @param {string} path - Reference image path supplied with `--image`.
 * @returns {Promise<object>} Path, format, and bytes for the upload and the JSON record.
 * @throws {Error} When the extension is unsupported or the file cannot be read.
 */
async function readInput(path) {
  const format = FORMATS.get(extname(path).toLowerCase());
  if (!format) throw new Error(`Use a PNG, JPEG, or WebP input: ${path}`);
  return { path, format, bytes: await readFile(path) };
}

/**
 * Send a JSON generation or multipart edit request. Unreadable JSON on a successful response yields null for the decoder.
 *
 * @throws {Error} When fetch fails or the API responds with a non-success status.
 */
async function requestImage(endpoint, payload, inputs, apiKey) {
  const headers = { Authorization: `Bearer ${apiKey}` };
  let body;
  if (inputs.length) {
    body = new FormData();
    for (const [name, fieldValue] of Object.entries(payload))
      body.set(name, String(fieldValue));
    for (const { path, bytes, format } of inputs) {
      body.append(
        "image[]",
        new Blob([bytes], { type: `image/${format}` }),
        basename(path),
      );
    }
  } else {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(payload);
  }

  const response = await fetch(`${API_BASE}/${endpoint}`, {
    method: "POST",
    headers,
    body,
    redirect: "error",
    signal: AbortSignal.timeout(600_000),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = result?.error?.message;
    throw new Error(
      `OpenAI Images API returned HTTP ${response.status}${typeof detail === "string" ? `: ${detail}` : ""}`,
    );
  }
  return result;
}

/**
 * Writes the image and record after claiming both paths exclusively, so concurrent runs cannot overwrite one another.
 *
 * @throws {Error} When an open, write, or close fails. Attempts to remove every path claimed by this run before rethrowing.
 */
async function saveOutputs(files) {
  const opened = [];
  try {
    for (const [path, contents] of files) {
      opened.push({ path, contents, handle: await open(path, "wx", 0o600) });
    }
    for (const { contents, handle } of opened) await handle.writeFile(contents);
    await Promise.all(opened.map(({ handle }) => handle.close()));
  } catch (error) {
    // An open, write or close failure removes only the paths this run claimed, so a file another run created is left alone.
    await Promise.allSettled(
      opened.map(async ({ path, handle }) => {
        try {
          await handle.close();
        } finally {
          await unlink(path);
        }
      }),
    );
    throw error;
  }
}

/**
 * Validate command options before loading settings or sending a request.
 *
 * @returns {object | null} Validated options, or null when the caller should print help.
 * @throws {Error} When the arguments or image settings are invalid.
 */
function parseOptions() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      "prompt-file": { type: "string" },
      out: { type: "string" },
      image: { type: "string", multiple: true, default: [] },
      field: { type: "string", multiple: true, default: [] },
      model: { type: "string" },
      // Named --env-path because Node claims --env-file for itself, even when it follows the script name.
      "env-path": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return null;

  const [mode] = positionals;
  const { "prompt-file": promptPath, out, image: imagePaths } = values;
  if (
    positionals.length !== 1 ||
    !["generate", "edit"].includes(mode) ||
    !promptPath ||
    !out
  ) {
    throw new Error(
      "Choose generate or edit and provide --prompt-file and --out. See --help.",
    );
  }
  if (mode === "edit" && (imagePaths.length < 1 || imagePaths.length > 16)) {
    throw new Error("edit expects 1 to 16 --image inputs.");
  }
  if (mode === "generate" && imagePaths.length) {
    throw new Error("Use --image with edit.");
  }

  const extension = extname(out);
  const format = FORMATS.get(extension.toLowerCase());
  if (!format)
    throw new Error("--out must end in .png, .jpg, .jpeg, or .webp.");
  const recordPath = `${out.slice(0, -extension.length)}.json`;
  const fields = parseFields(values.field, format);
  return {
    mode,
    promptPath,
    out,
    imagePaths,
    recordPath,
    fields,
    model: values.model,
    // Without --env-path the settings come from .env in the repository root.
    envPath: values["env-path"] || join(REPOSITORY_ROOT, ".env"),
  };
}

/**
 * Check that the first API image round-trips through base64 decoding before writing any output.
 *
 * @param {object | null} result - API response body, or null when its JSON could not be read.
 * @returns {Buffer} Decoded bytes ready to write and hash.
 * @throws {Error} When the image data is missing or is not canonical base64.
 */
function decodeImage(result) {
  const encoded = result?.data?.[0]?.b64_json;
  if (typeof encoded !== "string" || !encoded) {
    throw new Error("The OpenAI Images API returned no image bytes.");
  }
  const bytes = Buffer.from(encoded, "base64");
  if (!bytes.length || bytes.toString("base64") !== encoded) {
    throw new Error(
      "The OpenAI Images API returned invalid base64 image data.",
    );
  }
  return bytes;
}

/**
 * Run the CLI. It writes the image and record before printing their paths, or exits with code 2 for missing credentials.
 *
 * @returns {Promise<void>} Resolves after printing help, reporting missing credentials, or completing the run.
 * @throws {Error} When validation, the API request, response decoding, or filesystem I/O fails.
 */
async function main() {
  const options = parseOptions();
  if (!options) {
    console.log(HELP);
    return;
  }

  const { mode, promptPath, out, imagePaths, recordPath, fields } = options;
  const fileSettings = await readEnvFile(options.envPath);
  const apiKey = readSetting("OPENAI_API_KEY", fileSettings);
  // No key, such as a copied template with OPENAI_API_KEY= left empty, stops the run with exit code 2 before any request.
  if (!apiKey) {
    console.error(
      "ERROR No OPENAI_API_KEY in the env file or the environment. See --help.",
    );
    process.exitCode = 2;
    return;
  }
  loadedKey = apiKey;
  const model =
    options.model ||
    readSetting("OPENAI_IMAGE_MODEL", fileSettings) ||
    DEFAULT_MODEL;

  // Every local check runs before the paid request, so a used path, empty prompt, bad input or unwritable folder fails without an API charge.
  await requireUnusedPath(out);
  await requireUnusedPath(recordPath);
  const prompt = (await readFile(promptPath, "utf8")).trim();
  if (!prompt) throw new Error("The prompt file is empty.");
  const inputs = await Promise.all(imagePaths.map(readInput));
  await mkdir(dirname(out), { recursive: true });
  await access(dirname(out), constants.W_OK);

  const endpoint = mode === "edit" ? "images/edits" : "images/generations";
  const started = performance.now();
  const result = await requestImage(
    endpoint,
    { model, prompt, ...fields },
    inputs,
    apiKey,
  );
  const elapsedSeconds = (performance.now() - started) / 1000;
  const bytes = decodeImage(result);

  const record = {
    created: new Date().toISOString(),
    tool: "scripts/openai-images.mjs",
    endpoint,
    model,
    fields,
    prompt,
    inputs: inputs.map(({ path, bytes }) => ({ path, sha256: sha256(bytes) })),
    output: {
      path: out,
      sha256: sha256(bytes),
      bytes: bytes.length,
      reported_size: result.size ?? null,
    },
    usage: result.usage ?? null,
    elapsed_seconds: elapsedSeconds,
  };
  await saveOutputs([
    [out, bytes],
    [recordPath, `${JSON.stringify(record, null, 2)}\n`],
  ]);
  console.log(
    JSON.stringify({ out, record: recordPath, sha256: record.output.sha256 }),
  );
}

try {
  await main();
} catch (error) {
  // The key in use may have come from the env file, so mask that exact value before anything key-shaped.
  const message = loadedKey
    ? error.message.replaceAll(loadedKey, "[redacted]")
    : error.message;
  console.error(`ERROR ${message.replace(/sk-[\w*-]+/g, "[redacted]")}`);
  process.exitCode = 1;
}
