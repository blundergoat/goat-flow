// Fixture: labelled command-injection lead for the packaged TypeScript rule. Never import or run this file.
import { exec } from "node:child_process";

/** Starts a shell with the unquoted folder name in the tar command that writes backup.tgz. */
function archive(folder: string): void {
  // expect-lead: the folder name reaches a shell unquoted
  exec("tar -czf backup.tgz " + folder);
}

archive("example");
