// Fixture: clean control for the packaged TypeScript rule. A fixed command and an argument list are both safe here.
import { exec, execFile } from "node:child_process";

/** Archive one folder the safe way, so the rule must stay silent. */
function archive(folder: string): void {
  exec("uptime");
  execFile("tar", ["-czf", "backup.tgz", "--", folder]);
  // A regular expression also has an exec method, and it starts no process.
  /^[a-z]+$/u.exec(folder);
}

archive("example");
