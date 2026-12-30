// Tests for the "Fix these first" ranking.
import { describe, expect, it } from "vitest";
import { type FixFirstRow, formatEpss, groupFixFirst, tierOf } from "../src/lib/fixFirst";

const row = (over: Partial<FixFirstRow>): FixFirstRow => ({
  source: "asset", vendor: null, product: "Google Chrome", version: "120.0", cve_id: "CVE-2024-0001",
  severity: "High", cvss_score: 8.8, cert_in: null, kev: false, kev_date_added: null, kev_due_date: null,
  kev_ransomware: false, epss: 0.2, assets: [], ...over,
});

describe("tierOf", () => {
  it("puts a known-exploited CVE in 'now' even when its scores are low", () => {
    expect(tierOf({ kev: true, epss: 0.001, cvss_score: 4.3 })).toBe("now");
  });
  it("puts a CVE that is likely to be exploited in 'soon'", () => {
    expect(tierOf({ kev: false, epss: 0.1, cvss_score: 5 })).toBe("soon");
    expect(tierOf({ kev: false, epss: 0.0999, cvss_score: 5 })).toBeNull();
  });
  it("leaves out a critical CVE that is unlikely to be exploited", () => {
    expect(tierOf({ kev: false, epss: 0.002, cvss_score: 9.8 })).toBeNull();
  });
  it("keeps a critical CVE that has no exploit score yet", () => {
    expect(tierOf({ kev: false, epss: null, cvss_score: 9 })).toBe("soon");
    expect(tierOf({ kev: false, epss: null, cvss_score: 8.9 })).toBeNull();
  });
});

describe("groupFixFirst", () => {
  it("makes one entry per program version, because one update fixes all its CVEs", () => {
    const [item, ...rest] = groupFixFirst([
      row({ cve_id: "CVE-2024-0001", assets: [{ id: "a", hostname: "PC-A" }] }),
      row({ cve_id: "CVE-2024-0002", kev: true, assets: [{ id: "a", hostname: "PC-A" }, { id: "b", hostname: "PC-B" }] }),
    ]);
    expect(rest).toEqual([]);
    expect(item.tier).toBe("now");
    expect(item.kevCount).toBe(1);
    expect(item.cves.map((c) => c.cve_id)).toEqual(["CVE-2024-0002", "CVE-2024-0001"]);
    expect(item.assets.map((a) => a.hostname)).toEqual(["PC-A", "PC-B"]);
  });
  it("keeps other versions, and the tech stack and assets, apart", () => {
    expect(groupFixFirst([row({}), row({ version: "121.0" }), row({ source: "tech_stack" })])).toHaveLength(3);
  });
  it("ranks exploited before likely, and ransomware use first of all", () => {
    const names = groupFixFirst([
      row({ product: "likely", epss: 0.97 }),
      row({ product: "exploited", kev: true, epss: 0.9 }),
      row({ product: "ransomware", kev: true, kev_ransomware: true, epss: 0.3 }),
      row({ product: "less likely", epss: 0.12, cvss_score: 10 }),
    ]).map((i) => i.product);
    expect(names).toEqual(["ransomware", "exploited", "likely", "less likely"]);
  });
  it("breaks ties by the number of affected machines", () => {
    const pcs = [{ id: "a", hostname: "A" }, { id: "b", hostname: "B" }];
    const names = groupFixFirst([row({ product: "one", assets: [pcs[0]] }), row({ product: "two", assets: pcs })]).map((i) => i.product);
    expect(names).toEqual(["two", "one"]);
  });
});

describe("formatEpss", () => {
  it.each([[0.97565, "98%"], [0.1, "10%"], [0.004, "<1%"], [0.99999, ">99%"], [null, "not scored"]])("%s -> %s", (score, text) => {
    expect(formatEpss(score)).toBe(text);
  });
});
