import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
  {
    // shadcn-componenten importeren cn uit het pakket "cn"; die kent onze typografieklassen niet (ADR-022).
    rules: {
      "no-restricted-imports": ["error", {
        paths: [{ name: "cn", message: 'Importeer cn uit "@/lib/utils": die kent de typografieschaal van de huisstijl.' }],
      }],
    },
  },
]);

export default eslintConfig;
