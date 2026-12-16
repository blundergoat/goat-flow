// Fixture: labelled command-injection lead for the packaged TypeScript rule. Never import or run this file.
import { exec } from "node:child_process";

/** Archive one folder the unsafe way, so the rule has a lead to find. */
function archive(folder: string): void {
  // expect-lead: the folder name reaches a shell unquoted
  exec("tar -czf backup.tgz " + folder);
}

archive("example");
