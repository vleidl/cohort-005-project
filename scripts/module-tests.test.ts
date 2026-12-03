import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Every module ships with tests. A module is a deep interface over its
// behaviour, and its tests are what hold that behaviour in place when lib/
// changes. See app/modules/README.md.

const modulesRoot = new URL("../app/modules/", import.meta.url);

const modules = readdirSync(modulesRoot, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

function testFiles(module: string): string[] {
  try {
    return readdirSync(new URL(`${module}/tests/`, modulesRoot), {
      recursive: true,
      encoding: "utf8",
    }).filter((file) => /\.test\.tsx?$/.test(file));
  } catch {
    return []; // no tests/ folder
  }
}

describe("app/modules", () => {
  it.each(modules)("%s has a test file in tests/", (module) => {
    expect(testFiles(module)).not.toEqual([]);
  });
});
