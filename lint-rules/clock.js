// A function that reads the clock cannot be tested at a fixed moment. Code
// that must be testable takes the time as an argument (`now: Date`), and the
// caller at the edge (a route, a script) passes `new Date()`. See "Inject the
// clock" in CODING_STANDARDS.md. .oxlintrc.json turns this on where it applies.

const isDateNow = (callee) =>
  callee.type === "MemberExpression" &&
  !callee.computed &&
  callee.object.type === "Identifier" &&
  callee.object.name === "Date" &&
  callee.property.name === "now";

const noRead = {
  meta: {
    type: "problem",
    messages: {
      read: "Take the time as an argument (`now: Date`) instead of reading the clock here, so tests can fix the moment. The caller passes `new Date()`.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (isDateNow(node.callee)) context.report({ node, messageId: "read" });
      },
      NewExpression(node) {
        if (
          node.callee.type === "Identifier" &&
          node.callee.name === "Date" &&
          node.arguments.length === 0
        ) {
          context.report({ node, messageId: "read" });
        }
      },
    };
  },
};

export default {
  meta: { name: "clock" },
  rules: { "no-read": noRead },
};
