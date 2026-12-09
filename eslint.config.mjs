/**
 * ESLint configuration for TypeScript source, dashboard browser code, and the plain ESM scripts under scripts/ and evals/.
 * Files under test/ are not linted.
 */
import tseslint from "typescript-eslint";

export default tseslint.config(
  tseslint.configs.strictTypeChecked,
  {
    files: ["src/**/*.{ts,mts}"],
    languageOptions: {
      parserOptions: {
        // Use explicit project list instead of projectService so dashboard
        // files (compiled with a separate tsconfig.dashboard.json) are
        // covered alongside the CLI sources.
        project: [
          "./tsconfig.json",
          "./tsconfig.dashboard.json",
          "./tsconfig.hooks.json",
        ],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // Enforce consistent type imports (import type { X })
      "@typescript-eslint/consistent-type-imports": "error",

      // Catch floating promises (missing await)
      "@typescript-eslint/no-floating-promises": "error",

      // Catch misused promises (promise in if condition, etc.)
      "@typescript-eslint/no-misused-promises": "error",

      // Flag unnecessary conditions (always-true/false checks)
      "@typescript-eslint/no-unnecessary-condition": "warn",

      // Allow non-null assertions - we're migrating away but not there yet
      "@typescript-eslint/no-non-null-assertion": "warn",

      // Allow explicit any in a few places (JSON parsing boundaries)
      "@typescript-eslint/no-explicit-any": "warn",

      // Allow explicit === false style (project preference over !)
      "@typescript-eslint/no-unnecessary-boolean-literal-compare": "off",

      // Flag functions with too many branches
      complexity: ["error", { max: 10 }],

      // Allow unused vars with _ prefix
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
        },
      ],

      // Relax for this project - zero-dep constraint means some patterns differ
      "@typescript-eslint/restrict-template-expressions": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-unsafe-return": "off",
    },
  },
  {
    files: ["src/dashboard/**/*.ts"],
    rules: {
      // Dashboard files are classic browser scripts loaded by index.html, so
      // cross-file and HTML references are invisible to no-unused-vars.
      "@typescript-eslint/no-unused-vars": "off",
      complexity: ["error", { max: 30 }],
    },
  },
  {
    // Plain ESM maintenance and eval scripts run directly by Node; they belong to no
    // tsconfig project, so typed linting would reject them at parse time.
    files: ["scripts/**/*.mjs", "evals/**/*.mjs"],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    ignores: ["dist/**", "test/**", "node_modules/**", "*.js", "*.mjs"],
  },
);
