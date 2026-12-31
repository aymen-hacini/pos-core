import { defineConfig } from "vitest/config";
import { EDITIONS } from "./src/core/editions";

// One project per edition, so they run in parallel and one can be picked with --project.
export default defineConfig({
  test: {
    projects: Object.values(EDITIONS).filter((e) => e.business).map((e) => ({
      test: { name: e.id, environment: "node", include: ["tests/stress/*.stress.ts"], env: { STRESS_EDITION: e.id } },
    })),
  },
});
