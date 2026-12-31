import { describe, expect, it } from "vitest";
import { CVE_CELL_CHARS, MAX_CELL_CHARS, chunkJoin, groupVulns, safeCell, severityCounts } from "../src/lib/reportData";

const v = (name: string, ver: string, cve: string, severity: string, cvss: number) => ({
  software_name: name, version: ver, vendor: "acme", product: name.toLowerCase(), cve_match: cve, severity, cvss_score: cvss,
});

describe("safeCell", () => {
  it("neutralises formula text", () => {
    for (const s of ["=1+1", "+cmd", "-2", "@SUM(A1)"]) expect(safeCell(s)).toBe(`'${s}`);
    expect(safeCell("Chrome")).toBe("Chrome");
    expect(safeCell(7.5)).toBe(7.5);
    expect(safeCell(null)).toBeNull();
    expect(safeCell("a\u0000b\u001Bc\td\ne")).toBe("abc\td\ne");
  });
  it("cuts text to the Excel cell limit", () => {
    expect(String(safeCell("x".repeat(40000))).length).toBe(MAX_CELL_CHARS);
  });
});

describe("chunkJoin", () => {
  it("keeps every item and stays under the limit", () => {
    const ids = Array.from({ length: 2300 }, (_, i) => `CVE-2024-${10000 + i}`);
    const parts = chunkJoin(ids);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(CVE_CELL_CHARS);
    expect(parts.join(", ").split(", ")).toEqual(ids);
  });
});

describe("groupVulns", () => {
  it("groups CVEs per program and version with the highest severity", () => {
    const g = groupVulns([
      v("Chrome", "1.0", "CVE-2024-10", "MEDIUM", 5),
      v("Chrome", "1.0", "CVE-2024-9", "CRITICAL", 9.8),
      v("Chrome", "1.0", "CVE-2024-9", "CRITICAL", 9.8),
      v("Chrome", "2.0", "CVE-2024-1", "LOW", 2),
    ]);
    expect(g).toHaveLength(2);
    expect(g[0]).toMatchObject({ version: "1.0", cves: ["CVE-2024-9", "CVE-2024-10"], severity: "CRITICAL", cvss: 9.8 });
  });
  it("counts distinct CVEs per severity", () => {
    const c = severityCounts([v("A", "1", "CVE-1", "HIGH", 8), v("B", "1", "CVE-1", "HIGH", 8), v("B", "1", "CVE-2", "low", 1)]);
    expect(c).toMatchObject({ total: 2, high: 1, low: 1 });
  });
});
