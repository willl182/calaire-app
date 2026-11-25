import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const serverDir = fileURLToPath(new URL("./src/server", import.meta.url));
const libDir = fileURLToPath(new URL("./src/lib/", import.meta.url));

const noServerValuesInClient = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      serverValue: "Usa import type para módulos de src/server o mueve el valor compartido a src/lib.",
    },
  },
  create(context) {
    let checkServerImports = context.physicalFilename.startsWith(libDir);
    function check(source) {
      const specifier = source?.type === "TemplateLiteral" && source.expressions.length === 0
        ? source.quasis[0].value.cooked
        : source?.value;
      if (typeof specifier !== "string") return;
      let fromServer = specifier === "@/server" || specifier.startsWith("@/server/");
      if (specifier.startsWith(".")) {
        const target = relative(serverDir, resolve(dirname(context.physicalFilename), specifier));
        fromServer = target !== ".." && !target.startsWith(`..${sep}`) && !isAbsolute(target);
      }
      if (fromServer) context.report({ node: source, messageId: "serverValue" });
    }

    return {
      Program(program) {
        for (const statement of program.body) {
          if (statement.type !== "ExpressionStatement" || typeof statement.directive !== "string") break;
          if (statement.directive === "use client") checkServerImports = true;
        }
        if (!checkServerImports) return;

        for (const statement of program.body) {
          if (statement.importKind !== "type" && statement.exportKind !== "type") check(statement.source);
          if (statement.type === "TSImportEqualsDeclaration" && statement.importKind !== "type") {
            check(statement.moduleReference.expression);
          }
        }
      },
      ImportExpression(node) {
        if (checkServerImports) check(node.source);
      },
      CallExpression(node) {
        if (checkServerImports && node.callee.type === "Identifier" && node.callee.name === "require") check(node.arguments[0]);
      },
    };
  },
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}"],
    plugins: { calaire: { rules: { "no-server-values-in-client": noServerValuesInClient } } },
    rules: { "calaire/no-server-values-in-client": "error" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "convex/_generated/**",
    "docs/**",
    ".claude/**",
  ]),
]);

export default eslintConfig;
