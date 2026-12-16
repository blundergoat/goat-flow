// Fixture: each other way to reach a shell that the packaged TypeScript rule claims to find. Never import or run this file.
import childProcess from "child_process";
import * as processes from "node:child_process";
import { execFile, execSync, exec } from "node:child_process";
const required = require("node:child_process");

/** List one folder through every supported call form. Side effects: each call would start a shell if this file ever ran. */
function list(folder: string): void {
  // expect-lead
  exec(`ls ${folder}`, () => undefined);
  // expect-lead
  execSync("ls " + folder);
  // expect-lead
  childProcess.exec("ls " + folder);
  // expect-lead
  processes.execSync("ls " + folder, { encoding: "utf8" });
  // expect-lead
  required.exec("ls " + folder);
  processes.exec("ls");
  execFile("ls", ["--", folder]);
}

list("example");
