// Fails when the staged .oxlintrc.json exempts a file from a size rule that
// HEAD does not already exempt it from. The exemption lists are debt we pay
// down; they only ever shrink. Code that moves into a new file meets the size
// rules there.
// Usage: node scripts/check-size-exemptions.js   (lint-staged runs it)

import { execFileSync } from "node:child_process";
import ts from "typescript";

const CONFIG = ".oxlintrc.json";

// Rules that limit how big or deep code gets.
const isSizeRule = (rule) => rule.startsWith("max-") || rule === "complexity";

const isOff = (setting) =>
  setting === "off" ||
  setting === 0 ||
  (Array.isArray(setting) && (setting[0] === "off" || setting[0] === 0));

const show = (ref) => {
  try {
    return execFileSync("git", ["show", `${ref}:${CONFIG}`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return null; // no such file at that ref
  }
};

/** Every "<rule> <file>" pair an override turns off, for the size rules. */
const exemptions = (text) => {
  if (text === null) return new Set();
  const { config, error } = ts.parseConfigFileTextToJson(CONFIG, text);
  if (error) throw new Error(`Could not parse ${CONFIG}`);
  return new Set(
    (config.overrides ?? []).flatMap(({ files = [], rules = {} }) =>
      Object.entries(rules)
        .filter(([rule, setting]) => isSizeRule(rule) && isOff(setting))
        .flatMap(([rule]) => files.map((file) => `${rule} ${file}`))
    )
  );
};

const before = exemptions(show("HEAD"));
const added = [...exemptions(show(""))].filter((pair) => !before.has(pair));

if (added.length > 0) {
  console.error(`${CONFIG} adds size-rule exemptions:\n`);
  for (const pair of added) console.error(`  ${pair}`);
  console.error(`
Make the code meet the rule instead. When you move code out of an exempt file,
split its long functions as you move them, so the new file needs no exemption.
Removing an entry is always welcome.`);
  process.exit(1);
}
