import js from "@eslint/js";
import vitest from "@vitest/eslint-plugin";
import prettier from "eslint-config-prettier";
import jsxA11y from "eslint-plugin-jsx-a11y";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import simpleImportSort from "eslint-plugin-simple-import-sort";
import globals from "globals";
import tseslint from "typescript-eslint";

const RAW_HEX = "/#[0-9a-fA-F]{6}\\b|#[0-9a-fA-F]{3}\\b/";
const DESIGN_TOKEN_MESSAGE =
  "Use a design token (e.g. text-muted-foreground), not a raw hex value.";

const restrictedSyntax = [
  {
    selector: `Literal[value=${RAW_HEX}]`,
    message: DESIGN_TOKEN_MESSAGE,
  },
  {
    selector: `TemplateElement[value.raw=${RAW_HEX}]`,
    message: DESIGN_TOKEN_MESSAGE,
  },
  {
    selector:
      "TSAsExpression[typeAnnotation.type='TSStringKeyword'] > CallExpression[callee.property.name='get']",
    message:
      "Parse form data and search params with a zod schema instead of casting.",
  },
];

const noDefaultExport = {
  selector: "ExportDefaultDeclaration",
  message: "Use a named export. Default exports are only for route modules.",
};

export default tseslint.config(
  {
    ignores: [
      "build/",
      ".react-router/",
      "drizzle/",
      "node_modules/",
      "_internal/",
      ".claude/",
      ".agents/",
      ".outbox/",
      ".sandcastle/",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{js,mjs,cjs,ts,tsx}"],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
      parserOptions: {
        projectService: {
          allowDefaultProject: [
            "*.js",
            ".dependency-cruiser.cjs",
            "scripts/*.mjs",
          ],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      react,
      "react-hooks": reactHooks,
      "jsx-a11y": jsxA11y,
      "simple-import-sort": simpleImportSort,
    },
    settings: { react: { version: "detect" } },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-non-null-assertion": "error",
      "@typescript-eslint/no-inferrable-types": "error",
      "@typescript-eslint/consistent-type-definitions": ["error", "type"],
      "@typescript-eslint/naming-convention": [
        "error",
        {
          selector: "variable",
          types: ["boolean"],
          format: ["PascalCase"],
          prefix: ["is", "has", "can", "should", "was", "will", "did"],
        },
      ],

      eqeqeq: ["error", "always"],
      "prefer-const": "error",
      "no-var": "error",
      "prefer-arrow-callback": "error",
      "no-console": ["error", { allow: ["error", "warn"] }],
      "no-throw-literal": "error",
      "no-useless-catch": "error",
      "id-denylist": [
        "error",
        "req",
        "res",
        "e",
        "err",
        "ctx",
        "msg",
        "btn",
        "idx",
      ],

      "max-lines-per-function": [
        "warn",
        { max: 50, skipBlankLines: true, skipComments: true },
      ],
      "max-params": ["error", 3],
      "max-depth": ["error", 3],

      "simple-import-sort/imports": [
        "error",
        { groups: [["^node:", "^@?\\w"], ["^~/"], ["^\\."]] },
      ],
      "no-restricted-syntax": ["error", ...restrictedSyntax, noDefaultExport],

      "react/no-array-index-key": "error",
      "react/jsx-no-target-blank": ["error", { allowReferrer: false }],
      "react/forbid-dom-props": ["warn", { forbid: ["style"] }],
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",

      "jsx-a11y/alt-text": "error",
      "jsx-a11y/label-has-associated-control": "error",
      "jsx-a11y/click-events-have-key-events": "error",
      "jsx-a11y/no-static-element-interactions": "error",
      "jsx-a11y/tabindex-no-positive": "error",
      "jsx-a11y/heading-has-content": "error",
    },
  },
  {
    // Route modules, the root and framework config files must default-export.
    files: [
      "app/routes/**/*.tsx",
      "app/root.tsx",
      "app/routes.ts",
      "*.config.{js,ts}",
    ],
    rules: { "no-restricted-syntax": ["error", ...restrictedSyntax] },
  },
  {
    // Command-line scripts report progress on stdout.
    files: ["scripts/**", "request-logger/**"],
    rules: { "no-console": "off" },
  },
  {
    files: ["**/*.test.{ts,tsx}", "**/tests/**/*.{ts,tsx}"],
    plugins: { vitest },
    rules: {
      "vitest/no-disabled-tests": "error",
      "vitest/no-focused-tests": "error",
      "max-lines-per-function": "off",
    },
  },
  prettier
);
