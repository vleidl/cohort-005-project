// Fails when a staged file is longer than MAX_TOKENS, estimating tokens as
// bytes / 4, and tells the author how to split it.
//
// Usage:
//   node scripts/check-token-length.mjs          checks staged files
//   node scripts/check-token-length.mjs <files>  checks the given files
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";

const MAX_TOKENS = 5000;
const BYTES_PER_TOKEN = 4;
const MAX_BYTES = MAX_TOKENS * BYTES_PER_TOKEN;
// New files aim below the limit, so the next edit doesn't trip it again.
const TARGET_TOKENS = 4000;

// Generated or machine-owned files nobody splits by hand.
const EXEMPT = [
  /(^|\/)package-lock\.json$/,
  /(^|\/)skills-lock\.json$/,
  /(^|\/)eslint-suppressions\.json$/,
  /^drizzle\//,
  /\.db$/,
];

const TOP_LEVEL_DECLARATION =
  /^(export\s+)?(default\s+)?(?:async\s+)?(?:function\*?|const|let|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/;
const TOP_LEVEL_TEST_BLOCK = /^(describe|it|test)\(\s*["'`](.*?)["'`]/;
const MARKDOWN_HEADING = /^#{1,3}\s+(.+)/;

// Exports React Router reads from a route module. They stay in the route.
const ROUTE_EXPORTS = new Set([
  "loader",
  "action",
  "clientLoader",
  "clientAction",
  "meta",
  "links",
  "headers",
  "handle",
  "shouldRevalidate",
  "ErrorBoundary",
  "HydrateFallback",
]);

const estimateTokens = (bytes) => Math.ceil(bytes / BYTES_PER_TOKEN);

const isTestFile = (file) =>
  /\.test\.[jt]sx?$/.test(file) || /\/tests\//.test(file);

// Each kind of file has its own place for the pieces to go. The first
// matching kind wins.
const KINDS = [
  {
    name: "route module",
    matches: (file) => /^app\/routes\//.test(file) && !isTestFile(file),
    steps: [
      "A route module is thin wiring: React Router's exports (loader, action, the default component, meta, ErrorBoundary, HydrateFallback) plus the calls that connect them. Those exports stay in this file; everything else can move.",
      "1. Page components: move each sub-component into app/components/<feature>/<ComponentName>.tsx as a named export, and import it here. Move a helper used only by that component along with it.",
      "2. Data access and business rules in the loader or action: move them into a deep module, app/modules/<name>/ (copy app/modules/example/ and read app/modules/README.md first). Expose them from the module's index.server.ts, call that from the loader/action, and test them through that entry point. Once the module owns the data, the route stops importing ~/db and drizzle-orm for it.",
      "3. Server-only helpers that aren't a module's job: move them into app/lib/<name>.server.ts. The .server suffix keeps them out of the browser bundle.",
      "4. Zod schemas and pure formatting helpers: move them next to whatever owns the behaviour (the module, or app/lib/).",
    ],
  },
  {
    name: "test file",
    matches: isTestFile,
    steps: [
      "Split the tests by behaviour, not by size:",
      "1. Give each top-level describe block its own file next to this one, named after the behaviour it covers: <subject>.<behaviour>.test.ts (e.g. refunds.server.approval.test.ts).",
      "2. Shared setup the new files all need goes into a fixture file beside them. For a module's tests that is app/modules/<name>/tests/fixtures.ts; only other files in tests/ may import it. Setup only one file needs stays in that file.",
      "3. Keep arranging data through the module's own functions, and import modules only through their entry points (index.ts / index.server.ts).",
    ],
  },
  {
    name: "module implementation",
    matches: (file) => /^app\/modules\/[^/]+\/lib\//.test(file),
    steps: [
      "This file is private to its module, so it can be split freely inside lib/:",
      "1. Move each group of declarations that changes for one reason into its own file in the same lib/ folder, named for what it does (e.g. lib/decide.ts, lib/guards.ts).",
      "2. Import them back from the file that used them. Leave the module's entry points (its root files) exposing exactly what they do now, so no caller changes.",
      "3. Keep the split acyclic: if two new files need each other, move the shared part into a third.",
    ],
  },
  {
    name: "Markdown document",
    matches: (file) => file.endsWith(".md"),
    steps: [
      "Split the document by topic so a reader loads only the part they need:",
      "1. Move each large top-level section into a sibling file named after its topic.",
      "2. Leave a short index in this file: one line per moved file, saying what it covers and when to read it, with a relative link.",
      "3. Keep each concept's definition, rules and caveats together in one file; don't scatter one topic across several.",
    ],
  },
  {
    name: "source file",
    matches: (file) => /\.(m?[jt]sx?|cjs)$/.test(file),
    steps: [
      "Split the file by responsibility, so each new file has one reason to change:",
      "1. Group the sections listed above into a few cohesive groups (data, rules, rendering, helpers...).",
      "2. Move each group into its own file next to this one, as named exports, and import them back.",
      "3. If this file is a script (e.g. scripts/seed.ts), keep the entry point as the orchestration and move the data or steps into a folder beside it (e.g. scripts/seed/<table>.ts).",
    ],
  },
  {
    name: "file",
    matches: () => true,
    steps: ["Split the file into smaller files by topic."],
  },
];

const GENERAL_STEPS = [
  "How to split a file:",
  `- Aim for every resulting file to be under ~${TARGET_TOKENS} tokens (${TARGET_TOKENS * BYTES_PER_TOKEN} bytes), so the next edit doesn't hit the limit again.`,
  "- Move whole top-level declarations, unchanged. Don't split a function across files, and don't refactor while you move.",
  "- Name new files for what they contain; a reader should be able to guess the contents from the name.",
  "- Use named exports in the new files (default exports are only for route modules), and update every import of a moved symbol.",
  "- Run `npm run check` (typecheck, boundaries, lint, format, tests). It must pass with the same tests as before the split.",
  "- Re-run `node scripts/check-token-length.mjs <file> <new files>` until it prints nothing, then stage the new files with the old one and commit again.",
  "- Shrink the file by moving code, never by deleting comments, squeezing formatting or adding it to the EXEMPT list in this script. Commit with the hook running; don't use --no-verify to get past it.",
];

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

const patternFor = (file) => {
  if (file.endsWith(".md")) return MARKDOWN_HEADING;
  if (isTestFile(file)) return TOP_LEVEL_TEST_BLOCK;
  return TOP_LEVEL_DECLARATION;
};

const sectionStart = (match, index) =>
  match.length > 3
    ? {
        name: match[3],
        isDefaultExport: Boolean(match[1] && match[2]),
        startLine: index + 1,
      }
    : {
        name: match[2] ?? match[1],
        isDefaultExport: false,
        startLine: index + 1,
      };

const unescapedBackticks = (line) => {
  let count = 0;
  for (let index = 0; index < line.length; index++) {
    if (line[index] === "\\") index++;
    else if (line[index] === "`") count++;
  }
  return count;
};

// Whether each line starts inside a template string (code) or a fenced block
// (Markdown). Code samples in there look like declarations or headings but
// aren't sections of the file.
const quotedLines = (file, lines) => {
  const isMarkdown = file.endsWith(".md");
  let isQuoted = false;
  return lines.map((line) => {
    const wasQuoted = isQuoted;
    const toggles = isMarkdown
      ? Number(/^\s*(```|~~~)/.test(line))
      : unescapedBackticks(line);
    if (toggles % 2 === 1) isQuoted = !isQuoted;
    return wasQuoted;
  });
};

// Splits the file into sections that start at a top-level declaration, test
// block or heading, so the report can point at the biggest ones.
const sectionsOf = (file, text) => {
  const pattern = patternFor(file);
  const lines = text.split("\n");
  const isQuoted = quotedLines(file, lines);
  const starts = lines.flatMap((line, index) => {
    const match = isQuoted[index] ? null : line.match(pattern);
    return match ? [sectionStart(match, index)] : [];
  });
  return starts.map((section, index) => {
    const endLine = (starts[index + 1]?.startLine ?? lines.length + 1) - 1;
    const body = lines.slice(section.startLine - 1, endLine).join("\n");
    return {
      ...section,
      endLine,
      tokens: estimateTokens(Buffer.byteLength(body)),
    };
  });
};

const staysInRoute = (kind, section) =>
  kind.name === "route module" &&
  (section.isDefaultExport || ROUTE_EXPORTS.has(section.name));

// The largest movable sections, taken in order until moving them out would
// bring the file under the target.
const suggestedMoves = (sections, kind, excessTokens) => {
  const moves = [];
  let moved = 0;
  for (const section of sections) {
    if (moved >= excessTokens) break;
    if (staysInRoute(kind, section)) continue;
    moves.push(section);
    moved += section.tokens;
  }
  return moves;
};

const describeSection = (section, kind) => {
  const note = staysInRoute(kind, section)
    ? "  (route export: stays here; move out what it uses)"
    : "";
  return `    ~${section.tokens} tokens  lines ${section.startLine}-${section.endLine}  ${section.name}${note}`;
};

const MAX_NAMES = 8;

const namesOf = (sections) => {
  const names = sections.slice(0, MAX_NAMES).map((section) => section.name);
  const rest = sections.length - names.length;
  return rest > 0
    ? `${names.join(", ")} and ${rest} smaller ones`
    : names.join(", ");
};

const sectionReport = ({ file, text, kind, tokens }) => {
  const sections = sectionsOf(file, text).sort((a, b) => b.tokens - a.tokens);
  if (sections.length === 0) return [];
  const moves = suggestedMoves(sections, kind, tokens - TARGET_TOKENS);
  const oversized = sections.filter(
    (section) => section.tokens > TARGET_TOKENS
  );
  return [
    "  Largest sections:",
    ...sections.slice(0, 10).map((section) => describeSection(section, kind)),
    moves.length > 0
      ? `  Moving these out would bring it under ~${TARGET_TOKENS} tokens: ${namesOf(moves)}.`
      : "",
    ...oversized.map(
      (section) =>
        `  ${section.name} alone is ~${section.tokens} tokens, over the ~${TARGET_TOKENS} target, so moving it whole won't help. Break it up first: pull its inline data (long arrays, objects, template strings) out into named constants, and its steps into smaller functions that take what they need as arguments and return what later steps use. Then move those into their own files.`
    ),
  ].filter(Boolean);
};

const report = (file, bytes, text) => {
  const tokens = estimateTokens(bytes);
  const kind = KINDS.find((candidate) => candidate.matches(file));
  return [
    `✖ ${file}: ~${tokens} tokens (${bytes} bytes / ${BYTES_PER_TOKEN}), limit ${MAX_TOKENS} tokens (${MAX_BYTES} bytes).`,
    `  It is a ${kind.name}. Move at least ~${tokens - MAX_TOKENS} tokens out of it; ~${tokens - TARGET_TOKENS} leaves headroom for the next edit.`,
    ...sectionReport({ file, text, kind, tokens }),
    ...kind.steps.map((line) => `  ${line}`),
  ].join("\n");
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
  console.error(`\n${GENERAL_STEPS.join("\n")}`);
  console.error(
    `\n${failures.length} file(s) over the ${MAX_TOKENS}-token limit. Split them as above, stage the new files, and commit again.`
  );
  process.exit(1);
}
