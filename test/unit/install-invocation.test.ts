/**
 * Windows Bash discovery for the cleared Git environment control.
 * Injected PATH results and file checks keep native Windows and WSL selection testable on any host.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  discoverWindowsBashCandidates,
  findGitForWindowsBash,
  isWslBashPath,
  pickWindowsBashPath,
  windowsWhereExecutablePath,
} from "../helpers/windows-bash.js";

describe("findGitForWindowsBash", () => {
  it("selects Git for Windows with WSL first and another native Bash on PATH", () => {
    const bash = "C:\\Tools\\Git\\bin\\bash.exe";
    const git = "C:\\Tools\\Git\\cmd\\git.exe";
    const selected = findGitForWindowsBash({
      environment: {},
      pathExists: (candidate) => candidate === bash || candidate === git,
      runWhere: (executable) =>
        executable === "bash"
          ? [
              "C:\\Windows\\System32\\bash.exe",
              "C:\\msys64\\usr\\bin\\bash.exe",
            ]
          : [git],
    });
    assert.equal(selected, bash);
  });
});

describe("discoverWindowsBashCandidates", () => {
  it("resolves Windows PATH lookup from the system root", () => {
    assert.equal(
      windowsWhereExecutablePath({ SystemRoot: "D:\\Windows" }),
      "D:\\Windows\\System32\\where.exe",
    );
    // Without a system root the control skips PATH lookup and tries known Git locations.
    assert.equal(windowsWhereExecutablePath({}), null);
  });

  it("finds a default Git for Windows install when PATH exposes only WSL", () => {
    const defaultGitBash = "C:\\Program Files\\Git\\bin\\bash.exe";
    const candidates = discoverWindowsBashCandidates({
      environment: { ProgramFiles: "C:\\Program Files" },
      pathExists: (candidate) => candidate === defaultGitBash,
      runWhere: (executable) =>
        executable === "bash" ? ["C:\\Windows\\System32\\bash.exe"] : [],
    });

    assert.deepEqual(candidates, [
      "C:\\Windows\\System32\\bash.exe",
      defaultGitBash,
    ]);
    assert.equal(pickWindowsBashPath(candidates), defaultGitBash);
  });

  it("derives Git Bash from a git.exe in Git for Windows cmd", () => {
    const derivedGitBash = "C:\\Tools\\Git\\bin\\bash.exe";
    const candidates = discoverWindowsBashCandidates({
      environment: {},
      pathExists: (candidate) => candidate === derivedGitBash,
      runWhere: (executable) =>
        executable === "git" ? ["C:\\Tools\\Git\\cmd\\git.exe"] : [],
    });

    assert.deepEqual(candidates, [derivedGitBash]);
  });
});

describe("isWslBashPath", () => {
  it("flags the System32 WSL launcher", () => {
    assert.equal(isWslBashPath("C:\\Windows\\System32\\bash.exe"), true);
  });

  it("flags the WindowsApps WSL proxy", () => {
    assert.equal(
      isWslBashPath(
        "C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\bash.exe",
      ),
      true,
    );
  });

  it("is case-insensitive on the WSL paths", () => {
    assert.equal(isWslBashPath("c:\\windows\\system32\\BASH.EXE"), true);
  });

  it("treats forward-slash forms of the same locations as WSL", () => {
    assert.equal(isWslBashPath("C:/Windows/System32/bash.exe"), true);
  });

  it("does not flag Git Bash", () => {
    assert.equal(isWslBashPath("C:\\Program Files\\Git\\bin\\bash.exe"), false);
  });

  it("does not flag MSYS2 bash", () => {
    assert.equal(isWslBashPath("C:\\msys64\\usr\\bin\\bash.exe"), false);
  });

  it("does not flag a user-scoped Git install", () => {
    assert.equal(
      isWslBashPath(
        "C:\\Users\\me\\AppData\\Local\\Programs\\Git\\bin\\bash.exe",
      ),
      false,
    );
  });
});

describe("pickWindowsBashPath", () => {
  it("returns null for an empty candidate list", () => {
    assert.equal(pickWindowsBashPath([]), null);
  });

  it("picks the first non-WSL candidate", () => {
    const result = pickWindowsBashPath([
      "C:\\Program Files\\Git\\bin\\bash.exe",
      "C:\\Windows\\System32\\bash.exe",
    ]);
    assert.equal(result, "C:\\Program Files\\Git\\bin\\bash.exe");
  });

  it("skips WSL even when listed first", () => {
    const result = pickWindowsBashPath([
      "C:\\Windows\\System32\\bash.exe",
      "C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\bash.exe",
      "C:\\Program Files\\Git\\bin\\bash.exe",
    ]);
    assert.equal(result, "C:\\Program Files\\Git\\bin\\bash.exe");
  });

  it("accepts MSYS2 when Git Bash is absent", () => {
    const result = pickWindowsBashPath([
      "C:\\Windows\\System32\\bash.exe",
      "C:\\msys64\\usr\\bin\\bash.exe",
    ]);
    assert.equal(result, "C:\\msys64\\usr\\bin\\bash.exe");
  });

  it("returns null when every candidate is WSL", () => {
    const result = pickWindowsBashPath([
      "C:\\Windows\\System32\\bash.exe",
      "C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\bash.exe",
    ]);
    assert.equal(result, null);
  });

  it("de-duplicates candidates before selecting", () => {
    const bash = "C:\\Program Files\\Git\\bin\\bash.exe";
    const candidates = discoverWindowsBashCandidates({
      environment: {},
      pathExists: (candidate) => candidate === bash,
      runWhere: (executable) => (executable === "bash" ? [bash] : []),
    });
    assert.deepEqual(candidates, [bash]);
    assert.equal(pickWindowsBashPath(candidates), bash);
  });

  it("trims whitespace from candidates", () => {
    const result = pickWindowsBashPath([
      "  C:\\Program Files\\Git\\bin\\bash.exe  ",
      "",
    ]);
    assert.equal(result, "C:\\Program Files\\Git\\bin\\bash.exe");
  });
});
