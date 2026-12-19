import { defineConfig } from "vitest/config";
import path from "node:path";
export default defineConfig({ test: { testTimeout: 120000 }, resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } } });
