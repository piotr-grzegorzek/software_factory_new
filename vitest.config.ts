import { defineConfig } from "vitest/config";

// In a git hook, GIT_* variables point at this repository and carry its options. Tests that create their own
// repositories must not see them.
for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_")) Reflect.deleteProperty(process.env, name);
}

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
  },
});
