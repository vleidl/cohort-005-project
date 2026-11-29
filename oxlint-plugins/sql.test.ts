import { RuleTester } from "oxlint/plugins-dev";
import { noDynamicSqlRaw } from "./sql";

const tester = new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
});

tester.run("sql/no-dynamic-raw", noDynamicSqlRaw, {
  valid: [
    "sql.raw('DESC')",
    "sql.raw(`count(*)`)",
    "sql.raw('a' + 'b')",
    "const order = 'DESC'; sql.raw(order)",
    "const dir = 'DESC'; sql.raw(`created_at ${dir}`)",
    "sql`title LIKE ${search}`",
    "other.raw(`x ${search}`)",
  ],
  invalid: [
    "sql.raw(`(title LIKE '%${search}%')`)",
    "sql.raw('title = ' + search)",
    "sql.raw(search)",
    "let order = 'DESC'; sql.raw(order)",
    "function f(order: string) { return sql.raw(order) }",
    "sql.raw(parts.join(' AND '))",
    "const clause = `id = ${id}`; sql.raw(clause)",
  ].map((code) => ({ code, errors: [{ messageId: "dynamic" }] })),
});
