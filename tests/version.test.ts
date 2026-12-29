// The version shown in the web app must be the one the installer writes.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { APP_VERSION } from "../src/lib/version";

it("web app version matches install.py", () => {
  const found = [...readFileSync("install.py", "utf8").matchAll(/"VULNERIX_VERSION": "([^"]+)"/g)].map((m) => m[1]);
  expect(found.length).toBeGreaterThan(0);
  expect(new Set(found)).toEqual(new Set([APP_VERSION]));
});
