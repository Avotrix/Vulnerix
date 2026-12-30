// Tests for the version and CPE matching used by the cve-engine and asset-cve-match edge functions.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  affectedBlockApplies,
  affectedEval,
  affectedRangeHit,
  compareVersions,
  cpeVendorProductMatches,
  dedupeResults,
  isVersionAffected,
  isWildcardMatch,
  parseCpe,
  textRangeHit,
} from "../supabase/functions/cve-engine/matching.ts";

const cpe = (vendor: string, product: string, version = "*") =>
  `cpe:2.3:a:${vendor}:${product}:${version}:*:*:*:*:*:*:*`;

describe("matching.ts copies", () => {
  it("are identical in both edge functions", () => {
    const a = readFileSync("supabase/functions/cve-engine/matching.ts", "utf8");
    const b = readFileSync("supabase/functions/asset-cve-match/matching.ts", "utf8");
    expect(b).toBe(a);
  });
});

describe("compareVersions", () => {
  it.each([
    ["1.2.3", "1.2.3", 0],
    ["1.0", "1.0.0", 0],
    ["1.10", "1.9", 1],
    ["2.4.58", "2.4.6", 1],
    ["10.0", "9.99.99", 1],
    ["7.2.4", "7.2.5", -1],
  ])("numbers: %s vs %s", (a, b, want) => {
    expect(compareVersions(a, b)).toBe(want);
  });

  it.each([
    ["8.1.2-beta", "8.1.2"],
    ["8.1.2rc1", "8.1.2"],
    ["8.1.2-RC2", "8.1.2"],
    ["5.0.0-alpha.3", "5.0.0"],
    ["1.0.0-dev", "1.0.0-alpha"],
    ["2.0.0-alpha", "2.0.0-beta"],
    ["2.0.0-beta", "2.0.0-rc1"],
    ["2.0.0-rc1", "2.0.0-rc2"],
    ["3.0.0-preview", "3.0.0"],
  ])("pre-release %s comes before %s", (a, b) => {
    expect(compareVersions(a, b)).toBe(-1);
    expect(compareVersions(b, a)).toBe(1);
  });

  it.each([
    ["1.1.1w", "1.1.1"],
    ["1.1.1x", "1.1.1w"],
    ["1.0.2zh", "1.0.2a"],
    ["9.3p2", "9.3p1"],
    ["9.3p1", "9.3"],
    ["2.4.58-1ubuntu1", "2.4.58"],
  ])("patch letters: %s comes after %s", (a, b) => {
    expect(compareVersions(a, b)).toBe(1);
    expect(compareVersions(b, a)).toBe(-1);
  });

  it("orders letter releases before the next number", () => {
    expect(compareVersions("1.1.1w", "1.1.2")).toBe(-1);
    expect(compareVersions("9.3p1", "9.4")).toBe(-1);
  });

  it("ignores a leading v, case and build metadata", () => {
    expect(compareVersions("v2.0", "2.0")).toBe(0);
    expect(compareVersions("V2.0", "2.0.0")).toBe(0);
    expect(compareVersions("1.2.3+build.7", "1.2.3")).toBe(0);
    expect(compareVersions(" 7.2.8 ", "7.2.8")).toBe(0);
  });
});

describe("parseCpe and cpeVendorProductMatches", () => {
  it("reads vendor, product and version", () => {
    expect(parseCpe("cpe:2.3:o:Fortinet:FortiOS:7.2.5:*:*:*:*:*:*:*")).toEqual({
      vendor: "fortinet",
      product: "fortios",
      version: "7.2.5",
    });
  });

  it("rejects malformed CPEs", () => {
    expect(parseCpe("")).toBeNull();
    expect(parseCpe("cpe:2.3:a:php")).toBeNull();
  });

  it("matches vendor and product exactly, not as a substring", () => {
    expect(cpeVendorProductMatches(cpe("php", "php"), "php", "php")).toBe(true);
    expect(cpeVendorProductMatches(cpe("phpoffice", "phpspreadsheet"), "php", "php")).toBe(false);
    expect(cpeVendorProductMatches(cpe("php", "php_fpm"), "php", "php")).toBe(false);
  });
});

describe("isVersionAffected (NVD CPE ranges)", () => {
  const fortios = { criteria: cpe("fortinet", "fortios"), versionStartIncluding: "7.2.0", versionEndExcluding: "7.2.5" };

  it("applies start-including and end-excluding bounds", () => {
    expect(isVersionAffected("7.2.0", fortios)).toBe(true);
    expect(isVersionAffected("7.2.4", fortios)).toBe(true);
    expect(isVersionAffected("7.2.5", fortios)).toBe(false);
    expect(isVersionAffected("7.0.12", fortios)).toBe(false);
  });

  it("applies start-excluding and end-including bounds", () => {
    const m = { criteria: cpe("x", "y"), versionStartExcluding: "1.0", versionEndIncluding: "1.4" };
    expect(isVersionAffected("1.0", m)).toBe(false);
    expect(isVersionAffected("1.0.1", m)).toBe(true);
    expect(isVersionAffected("1.4", m)).toBe(true);
    expect(isVersionAffected("1.4.1", m)).toBe(false);
  });

  it("compares an exact CPE version", () => {
    const m = { criteria: cpe("apache", "http_server", "2.4.58") };
    expect(isVersionAffected("2.4.58", m)).toBe(true);
    expect(isVersionAffected("2.4.59", m)).toBe(false);
  });

  it("treats * and - as all versions", () => {
    expect(isVersionAffected("1.2.3", { criteria: cpe("x", "y", "*") })).toBe(true);
    expect(isVersionAffected("1.2.3", { criteria: cpe("x", "y", "-") })).toBe(true);
  });

  // Bugs fixed in this version: these used to be reported as NOT affected.
  it("flags a pre-release of the fixed version as affected", () => {
    const php = { criteria: cpe("php", "php"), versionEndExcluding: "8.1.2" };
    expect(isVersionAffected("8.1.2-beta", php)).toBe(true);
    expect(isVersionAffected("8.1.2rc1", php)).toBe(true);
    expect(isVersionAffected("8.1.2", php)).toBe(false);
  });

  it("flags OpenSSL letter versions before the fix as affected", () => {
    const openssl = { criteria: cpe("openssl", "openssl"), versionStartIncluding: "1.1.1", versionEndExcluding: "1.1.1x" };
    expect(isVersionAffected("1.1.1w", openssl)).toBe(true);
    expect(isVersionAffected("1.1.1x", openssl)).toBe(false);
    expect(isVersionAffected("1.1.1", openssl)).toBe(true);
  });

  // Bug fixed in this version: "v2.0" used to be read as 0 and flagged as affected.
  it("does not flag v2.0 for a CVE fixed in 1.5", () => {
    expect(isVersionAffected("v2.0", { criteria: cpe("x", "y"), versionEndExcluding: "1.5" })).toBe(false);
  });
});

describe("isWildcardMatch", () => {
  it("is true only for all-version CPEs without a range", () => {
    expect(isWildcardMatch({ criteria: cpe("x", "y", "*") })).toBe(true);
    expect(isWildcardMatch({ criteria: cpe("x", "y", "-") })).toBe(true);
    expect(isWildcardMatch({ criteria: cpe("x", "y", "1.0") })).toBe(false);
    expect(isWildcardMatch({ criteria: cpe("x", "y"), versionEndExcluding: "2.0" })).toBe(false);
  });
});

describe("affected block (CNA data)", () => {
  it("handles lessThan and lessThanOrEqual", () => {
    expect(affectedRangeHit({ version: "0", lessThan: "2.4.58", status: "affected" }, "2.4.57")).toBe(true);
    expect(affectedRangeHit({ version: "0", lessThan: "2.4.58", status: "affected" }, "2.4.58")).toBe(false);
    expect(affectedRangeHit({ version: "2.0", lessThanOrEqual: "2.3", status: "affected" }, "2.3")).toBe(true);
    expect(affectedRangeHit({ version: "2.0", lessThanOrEqual: "2.3", status: "affected" }, "1.9")).toBe(false);
  });

  it("handles a .* upper bound", () => {
    const vr = { version: "0", lessThan: "2.4.*", status: "affected" };
    expect(affectedRangeHit(vr, "2.4.9")).toBe(true);
    expect(affectedRangeHit(vr, "2.3.1")).toBe(true);
    expect(affectedRangeHit(vr, "2.5.0")).toBe(false);
  });

  it("ignores unaffected entries and matches exact versions", () => {
    expect(affectedRangeHit({ version: "1.0", status: "unaffected" }, "1.0")).toBe(false);
    expect(affectedRangeHit({ version: "1.0", status: "affected" }, "1.0")).toBe(true);
    expect(affectedRangeHit({ version: "1.0", status: "affected" }, "1.1")).toBe(false);
  });

  it("reads text ranges", () => {
    expect(textRangeHit("< 1.2.3", "1.2.2")).toBe(true);
    expect(textRangeHit(">= 1.0, < 1.2", "1.1")).toBe(true);
    expect(textRangeHit(">= 1.0, < 1.2", "1.2")).toBe(false);
    expect(affectedRangeHit({ version: "< 3.0", status: "affected" }, "2.9")).toBe(true);
  });

  it("flags a pre-release in a lessThan range as affected", () => {
    expect(affectedRangeHit({ version: "0", lessThan: "8.1.2", status: "affected" }, "8.1.2-rc1")).toBe(true);
  });

  const aff = [
    {
      source: "vendor@example.com",
      affectedData: [
        { vendor: "Example Corp", product: "Widget Server", versions: [{ version: "0", lessThan: "3.1", status: "affected" }] },
      ],
    },
  ];
  const keys = new Set(["example_corp|widget_server"]);

  it("matches vendor/product after normalising names", () => {
    expect(affectedBlockApplies(aff, keys, "3.0")).toBe(true);
    expect(affectedBlockApplies(aff, keys, "3.1")).toBe(false);
    expect(affectedBlockApplies(aff, keys, null)).toBe(true);
    expect(affectedBlockApplies(aff, new Set(["other|thing"]), "3.0")).toBe(false);
    expect(affectedBlockApplies(null, keys, "3.0")).toBe(false);
  });

  it("reads version == lessThan as everything before lessThan (Chrome CNA style)", () => {
    const vr = { version: "145.0.7632.45", lessThan: "145.0.7632.45", status: "affected", versionType: "custom" };
    expect(affectedRangeHit(vr, "144.0.7559.59")).toBe(true);
    expect(affectedRangeHit(vr, "145.0.7632.45")).toBe(false);
    expect(affectedRangeHit(vr, "146.0.1")).toBe(false);
  });

  it("leaves an entry with only unaffected versions to the CPE data (Mozilla style)", () => {
    const moz = [
      {
        source: "security@mozilla.org",
        affectedData: [{ vendor: "Mozilla", product: "Firefox", versions: [{ version: "147.0.2", status: "unaffected" }] }],
      },
    ];
    expect(affectedEval(moz, new Set(["mozilla|firefox"]), "147.0", "security@mozilla.org")).toEqual({
      present: false,
      hit: false,
      own: false,
    });
  });

  it("reports present, hit and own for the CVE's own CNA", () => {
    expect(affectedEval(aff, keys, "3.0", "vendor@example.com")).toEqual({ present: true, hit: true, own: true });
    expect(affectedEval(aff, keys, "3.2", "someone-else")).toEqual({ present: true, hit: false, own: false });
    expect(affectedEval(aff, new Set(["a|b"]), "3.0", null)).toEqual({ present: false, hit: false, own: false });
  });
});

describe("dedupeResults", () => {
  const row = (over: Record<string, unknown> = {}) => ({
    email_id: "a@example.test", vendor: "apache", product_name: "tomcat", version: "9.0.97",
    cve_match: "CVE-2025-24813", source: "cert_in", cert_in: "CIVN-2025-0050", ...over,
  });

  it("keeps one row, from the newest advisory, when two advisories list the same CVE", () => {
    const newer = row({ cert_in: "CIVN-2025-0120" });
    expect(dedupeResults([row(), newer])).toEqual([newer]);
    expect(dedupeResults([newer, row()])).toEqual([newer]);
  });

  it("keeps the first row when one account lists the product under two organisations", () => {
    const nvd = { source: "nvd", cert_in: null };
    const rows = [row({ ...nvd, org_name: "one" }), row({ ...nvd, org_name: "two" })];
    expect(dedupeResults(rows)).toEqual([rows[0]]);
  });

  it("keeps rows that differ in CVE, source, version or account", () => {
    const rows = [row(), row({ cve_match: "CVE-2025-31650" }), row({ source: "nvd", cert_in: null }),
      row({ version: "9.0.98" }), row({ email_id: "b@example.test" })];
    expect(dedupeResults(rows)).toEqual(rows);
  });
});
