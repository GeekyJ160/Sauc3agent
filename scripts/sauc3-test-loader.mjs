// Resolve the application's existing @/ aliases for Node's built-in test runner.
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const url = new URL(`../src/${specifier.slice(2)}`, import.meta.url);
      if (existsSync(`${url.pathname}.ts`)) return nextResolve(`${url.href}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});
