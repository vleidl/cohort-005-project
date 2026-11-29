// Fails when a staged file is longer than MAX_TOKENS, estimating tokens as
// bytes / 4, and tells the author where the file could be split.
//
// Usage:
//   node scripts/check-token-length.mjs          checks staged files
//   node scripts/check-token-length.mjs <files>  checks the given files
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";

const MAX_TOKENS = 5000;
const BYTES_PER_TOKEN = 4;
const MAX_BYTES = MAX_TOKENS * BYTES_PER_TOKEN;

// Generated or machine-owned files nobody splits by hand.
const EXEMPT = [
  /(^|\/)package-lock\.json$/,
  /(^|\/)skills-lock\.json$/,
  /(^|\/)eslint-suppressions\.json$/,
  /^drizzle\//,
  /\.db$/,
];

const SOURCE_EXTENSIONS = /\.(m?[jt]sx?|cjs)$/;
const TOP_LEVEL_DECLARATION =
  /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/;
const TOP_LEVEL_TEST_BLOCK = /^(describe|it|test)\(\s*["'`](.*?)["'`]/;
const MARKDOWN_HEADING = /^#{1,3}\s+(.+)/;

const estimateTokens = (bytes) => Math.ceil(bytes / BYTES_PER_TOKEN);

const stagedFiles = () =>
  execFileSync(
    "git",
    ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"],
    { encoding: "utf8" }
  )
    .split("\0")
    .filter(Boolean);

const readStaged = (file) => execFileSync("git", ["show", `:${file}`]);

const isBinary = (buffer) => buffer.subarray(0, 8000).includes(0);

// Splits the file into sections that start at a top-level declaration, test
// block or heading, so the report can point at the biggest ones.
const sectionsOf = (file, text) => {
  const pattern = file.endsWith(".md")
    ? MARKDOWN_HEADING
    : file.match(/\.test\.[jt]sx?$/)
      ? TOP_LEVEL_TEST_BLOCK
      : TOP_LEVEL_DECLARATION;
  const lines = text.split("\n");
  const sections = [];
  lines.forEach((line, index) => {
    const match = line.match(pattern);
    if (!match) return;
    sections.push({ name: match[2] ?? match[1], startLine: index + 1 });
  });
  return sections.map((section, index) => {
    const endLine = (sections[index + 1]?.startLine ?? lines.length + 1) - 1;
    const body = lines.slice(section.startLine - 1, endLine).join("\n");
    return {
      ...section,
      endLine,
      tokens: estimateTokens(Buffer.byteLength(body)),
    };
  });
};

const adviceFor = (file) => {
  if (/^app\/routes\//.test(file)) {
    return [
      "This is a route module. Keep it as thin wiring: loader, action and the page component.",
      "- Move data access and business rules into a deep module under app/modules/<name>/ (read app/modules/README.md first) and call it from the loader/action.",
      "- Move sub-components into app/components/<feature>/ and import them.",
      "- Move pure helpers (formatting, parsing schemas) into app/lib/ or the owning module.",
    ];
  }
  if (/\.test\.[jt]sx?$/.test(file) || /\/tests\//.test(file)) {
    return [
      "This is a test file. Split it by behaviour:",
      "- One test file per top-level describe block, named after the behaviour it covers.",
      "- Move shared setup into a fixture file next to the tests (e.g. tests/fixtures.ts), keeping each fixture close to the tests that use it.",
    ];
  }
  if (/^app\/modules\/[^/]+\/lib\//.test(file)) {
    return [
      "This is a module's private implementation. Split it into several files inside the same lib/ folder, one per responsibility.",
      "- The module's entry points (its root files) stay as they are, so callers don't change.",
    ];
  }
  if (file.endsWith(".md")) {
    return [
      "This is a Markdown document. Split it into sibling documents by topic and link them from a short index, so readers load only the part they need.",
    ];
  }
  if (SOURCE_EXTENSIONS.test(file)) {
    return [
      "Split the file by responsibility: each new file should have one reason to change.",
      "- Group the largest sections below into their own files and import them back.",
      "- Prefer moving whole top-level declarations; don't split a function across files.",
    ];
  }
  return ["Split the file into smaller files by topic."];
};

const report = (file, bytes, text) => {
  const tokens = estimateTokens(bytes);
  const lines = [
    `✖ ${file}: ~${tokens} tokens (${bytes} bytes / ${BYTES_PER_TOKEN}), limit ${MAX_TOKENS} tokens (${MAX_BYTES} bytes).`,
    `  It must shrink by ~${tokens - MAX_TOKENS} tokens. Split it before committing.`,
    ...adviceFor(file).map((line) => `  ${line}`),
  ];
  const largest = sectionsOf(file, text)
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, 8);
  if (largest.length > 0) {
    lines.push("  Largest sections (candidates to move out):");
    for (const section of largest) {
      lines.push(
        `    ~${section.tokens} tokens  lines ${section.startLine}-${section.endLine}  ${section.name}`
      );
    }
  }
  return lines.join("\n");
};

const filesFromArguments = process.argv.slice(2);
const files =
  filesFromArguments.length > 0 ? filesFromArguments : stagedFiles();
const read = filesFromArguments.length > 0 ? readFileSync : readStaged;
// Staged entries are blobs already; given paths may be symlinks or folders.
const isRegularFile = (file) =>
  filesFromArguments.length === 0 || lstatSync(file).isFile();

const failures = files
  .filter((file) => !EXEMPT.some((pattern) => pattern.test(file)))
  .filter(isRegularFile)
  .map((file) => ({ file, buffer: read(file) }))
  .filter(({ buffer }) => buffer.length > MAX_BYTES && !isBinary(buffer))
  .map(({ file, buffer }) =>
    report(file, buffer.length, buffer.toString("utf8"))
  );

if (failures.length > 0) {
  console.error(failures.join("\n\n"));
  console.error(
    `\n${failures.length} file(s) over the ${MAX_TOKENS}-token limit. Split them, stage the new files, and commit again.`
  );
  process.exit(1);
}
