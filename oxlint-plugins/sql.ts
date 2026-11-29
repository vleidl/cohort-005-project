import { definePlugin, defineRule } from "@oxlint/plugins";
import type { ESTree, Scope, Variable } from "@oxlint/plugins";

// sql.raw() pastes its argument into the query unescaped. A static string is
// safe; anything built at runtime can carry user input, so the rule only
// accepts strings it can prove are constant: literals, templates and `+`
// concatenations of literals, and `const` bindings to those.

const MAX_DEPTH = 10;

function findVariable(scope: Scope, name: string): Variable | null {
  for (let current: Scope | null = scope; current; current = current.upper) {
    const variable = current.set.get(name);
    if (variable) return variable;
  }
  return null;
}

function isConstBinding(variable: Variable): ESTree.Expression | null {
  if (variable.defs.length !== 1) return null;
  const [def] = variable.defs;
  if (def.type !== "Variable") return null;
  const declarator = def.node as ESTree.VariableDeclarator;
  const declaration = def.parent as ESTree.VariableDeclaration | null;
  if (declaration?.kind !== "const") return null;
  if (declarator.id.type !== "Identifier") return null;
  return declarator.init;
}

function isStaticString(node: ESTree.Node, scope: Scope, depth = 0): boolean {
  if (depth > MAX_DEPTH) return false;
  switch (node.type) {
    case "Literal":
      return typeof node.value === "string";
    case "TemplateLiteral":
      return node.expressions.every((expression) =>
        isStaticString(expression, scope, depth + 1)
      );
    case "BinaryExpression":
      return (
        node.operator === "+" &&
        isStaticString(node.left, scope, depth + 1) &&
        isStaticString(node.right, scope, depth + 1)
      );
    case "Identifier": {
      const variable = findVariable(scope, node.name);
      const init = variable ? isConstBinding(variable) : null;
      return init !== null && isStaticString(init, scope, depth + 1);
    }
    default:
      return false;
  }
}

function isSqlRaw(callee: ESTree.Node): boolean {
  return (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.object.type === "Identifier" &&
    callee.object.name === "sql" &&
    callee.property.type === "Identifier" &&
    callee.property.name === "raw"
  );
}

export const noDynamicSqlRaw = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow sql.raw() with a string built at runtime",
    },
    messages: {
      dynamic:
        "sql.raw() with a dynamically built string is an SQL injection risk. Pass values through the sql`` template tag or a drizzle operator (eq, like, inArray) so they are bound as parameters.",
    },
    schema: [],
  },
  create(context) {
    return {
      CallExpression(node) {
        if (!isSqlRaw(node.callee)) return;
        const [argument] = node.arguments;
        if (!argument) return;
        const scope = context.sourceCode.getScope(node);
        if (isStaticString(argument, scope)) return;
        context.report({ node: argument, messageId: "dynamic" });
      },
    };
  },
});

// oxlint loads a JS plugin from its default export.
// oxlint-disable-next-line import/no-default-export
export default definePlugin({
  meta: { name: "sql" },
  rules: { "no-dynamic-raw": noDynamicSqlRaw },
});
