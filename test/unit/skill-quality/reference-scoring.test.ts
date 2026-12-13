/**
 * Reference (playbook) scoring: browser-use.md and page-capture.md score as reference-playbook, browser-use.md
 * gets availability-check credit, shared references score without preamble composition, and meta references
 * stay reference-playbook without promotion notes.
 */
import {
  describe,
  it,
  assert,
  evaluateContent,
  findArtifact,
  scoreArtifact,
  PROJECT_ROOT,
} from "./helpers.js";

describe("reference scoring", () => {
  it("credits verification checklists without counting empty gates or examples", () => {
    const gate =
      "## Verification Gate\n\n1. Show the exact targeted gruff rerun for every touched cluster.";
    for (const [content, points] of [
      [gate, 3],
      ["- Record the command output.", 3],
      ["1) Show the test results.", 3],
      ["Evidence is required.", 3],
      ["Evidence is not required.", 0],
      ["<!-- Evidence required -->", 0],
      ["~~~md\n## Proof Gate\nEvidence required\n~~~", 0],
      ["## Proof Gate\n\n## Related References\n- Read the guide.", 0],
      ["## Verification Gate\n\n## Related References\n- Show test output.", 0],
      [`\`\`\`md\n${gate}\n\`\`\``, 0],
    ] as const) {
      const report = evaluateContent(PROJECT_ROOT, {
        kind: "shared-reference",
        suggestedName: "gruff-code-quality",
        content,
      });
      const evidence = report.metrics.find(
        (m) => m.metric === "evidence-testability",
      );
      assert.equal(evidence?.score, points, content);
      assert.equal(
        report.tips.some((tip) => tip.message.includes("Add an evidence gate")),
        points === 0,
      );
    }
  });

  it("credits explicit proof requirements outside a Verification Gate section", () => {
    for (const name of [
      "answering-review-comments",
      "manual-test-gif",
      "ai-image-creation",
    ]) {
      const artifact = findArtifact(PROJECT_ROOT, `reference:${name}`)!;
      const evidence = scoreArtifact(PROJECT_ROOT, artifact).metrics.find(
        (m) => m.metric === "evidence-testability",
      );
      assert.ok(evidence, name);
      assert.doesNotMatch(evidence.detail, /no evidence gate/u, name);
    }
  });

  it("scores browser-use.md as reference-playbook", () => {
    const artifact = findArtifact(PROJECT_ROOT, "reference:browser-use")!;
    const report = scoreArtifact(PROJECT_ROOT, artifact);

    assert.equal(report.artifact.kind, "shared-reference");
    assert.equal(report.recommendation, "reference-playbook");
  });

  it("scores page-capture.md as reference-playbook", () => {
    const artifact = findArtifact(PROJECT_ROOT, "reference:page-capture")!;
    const report = scoreArtifact(PROJECT_ROOT, artifact);

    assert.equal(report.artifact.kind, "shared-reference");
    assert.equal(report.recommendation, "reference-playbook");
  });

  it("browser-use.md has availability check credit", () => {
    const artifact = findArtifact(PROJECT_ROOT, "reference:browser-use")!;
    const report = scoreArtifact(PROJECT_ROOT, artifact);
    const trigger = report.metrics.find((m) => m.metric === "trigger-clarity")!;
    assert.ok(
      trigger.score >= 10,
      `expected trigger score >= 10 for browser-use, got ${trigger.score}`,
    );
  });

  it("scores shared references without preamble composition", () => {
    const artifact = findArtifact(PROJECT_ROOT, "reference:browser-use")!;
    const report = scoreArtifact(PROJECT_ROOT, artifact);
    assert.deepEqual(report.composedFrom, ["browser-use.md"]);
  });

  it("keeps meta references as reference-playbook without promotion notes", () => {
    for (const id of [
      "reference:skill-preamble",
      "reference:skill-conventions",
      "reference:skill-quality-testing",
    ]) {
      const artifact = findArtifact(PROJECT_ROOT, id)!;
      const report = scoreArtifact(PROJECT_ROOT, artifact);
      assert.equal(report.recommendation, "reference-playbook", id);
      assert.ok(!report.fitNotes.join("\n").includes("promoting"), id);
    }
  });
});
