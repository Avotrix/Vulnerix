import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react-swc";
import path from "path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}", "tests/**/*.{test,spec}.{ts,tsx}"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      // Deno imports of the edge functions; tests replace them with vi.mock.
      "npm:nodemailer": path.resolve(__dirname, "./tests/nodemailer.stub.ts"),
      "npm:exceljs": path.resolve(__dirname, "./tests/exceljs.stub.ts"),
    },
  },
});
