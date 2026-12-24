import { expect, test, vi } from "vitest";
import { checkChangelog } from "../src/lints/checkChangelog.ts";
import { runRpmspec } from "../src/utils/rpm.ts";
import fs from "node:fs";

test("%autochangelog uses only the main package's packager with real rpmspec", async () => {
  const specContent = fs.readFileSync("test/summary.spec", "utf8") +
    "\n%changelog\n%autochangelog\n";
  const packagers = await runRpmspec(specContent, "%{packager}\n");
  expect(packagers.split("\n")).toHaveLength(3);
  const result = await checkChangelog({
    context: {} as any,
    app: { log: { info: vi.fn(), error: vi.fn() } } as any,
    file: { filename: "summary.spec", status: "added" } as any,
    specContent,
  });
  expect(result.reviewComments).toHaveLength(1);
  const suggestion = result.reviewComments[0].body;
  expect(suggestion.match(/Test Packager/g)).toHaveLength(1);
  expect(suggestion).toContain("Test Packager <test@example.com> - 1.0-1");
});
