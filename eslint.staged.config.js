// ESLint for the pre-commit hook: every rule in eslint.config.js except the
// one that needs type information. Building the type-checked program takes
// several seconds, which would push the hook past its 3-second budget.
// `npm run lint` (and so `npm run check`) still runs the full config.
import tseslint from "typescript-eslint";

import config from "./eslint.config.js";

export default [
  ...config,
  {
    files: ["**/*.{js,mjs,cjs,ts,tsx}"],
    languageOptions: { parserOptions: { projectService: false } },
    rules: { "@typescript-eslint/naming-convention": "off" },
  },
  tseslint.configs.disableTypeChecked,
];
