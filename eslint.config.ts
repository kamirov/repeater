import eslint from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist", "coverage", "app-web", "service-state"] },
  {
    extends: [eslint.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": [
        "warn",
        {
          "allowConstantExport": true,
          "allowExportNames": ["buttonVariants", "getReorderedMoveIds", "useTheme"]
        }
      ],
    },
  },
  {
    // Vercel runs these files as unbundled ES modules, where Node requires file extensions.
    // Type checking, Vite and Vitest all resolve extensionless imports, so only this rule catches them.
    files: ["api/**/*.ts", "server/**/*.ts", "shared/**/*.ts"],
    ignores: ["**/*.spec.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          regex: "^\\.{1,2}(/|$)(?!.*\\.js$)",
          message: "Add the .js extension: Node cannot resolve extensionless imports in the deployed API function.",
        }],
      }],
      "no-restricted-syntax": ["error", {
        selector: "ImportExpression > Literal[value=/^\\.{1,2}(\\u002F|$)(?!.*\\.js$)/]",
        message: "Add the .js extension: Node cannot resolve extensionless imports in the deployed API function.",
      }],
    },
  },
);
