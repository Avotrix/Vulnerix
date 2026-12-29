// Browser, operating system and place of a sign-in, in words. Browsers hide details on purpose:
// Windows 11 reports itself as Windows 10, and Macs no longer send their macOS version.
export function describeDevice(ua: string | null): { device: string; browser: string } {
  const s = (ua || "").trim();
  const has = (re: RegExp) => re.test(s);
  const major = (re: RegExp) => s.match(re)?.[1] ?? "";
  let device = "";
  if (has(/iPhone/)) device = "iPhone";
  else if (has(/iPad/)) device = "iPad";
  else if (has(/Android/)) {
    const model = major(/Android [\d.]+; (?:[a-z]{2}-[a-z]{2}; )?([^;)]{2,40}?)(?: Build[^;)]*)?[;)]/i);
    const kind = has(/Mobile/) ? "Android phone" : "Android tablet";
    device = model && !/^(K|Mobile|Tablet|wv|rv:.*)$/.test(model) ? `${kind} (${model})` : kind;
  } else if (has(/Windows NT/)) device = "Windows computer";
  else if (has(/CrOS/)) device = "Chromebook";
  else if (has(/Macintosh|Mac OS X/)) device = "Mac";
  else if (has(/Linux|X11/)) device = "Linux computer";

  const browsers: [string, RegExp][] = [
    ["Microsoft Edge", /Edg(?:e|A|iOS)?\/(\d+)/], ["Opera", /(?:OPR|Opera)\/(\d+)/], ["Samsung Internet", /SamsungBrowser\/(\d+)/],
    ["Firefox", /(?:Firefox|FxiOS)\/(\d+)/], ["Chrome", /(?:Chrome|CriOS)\/(\d+)/], ["Safari", /Version\/(\d+)[\d.]* (?:Mobile\/\S+ )?Safari/],
  ];
  const hit = browsers.find(([, re]) => has(re));
  const browser = hit ? `${hit[0]} ${major(hit[1])}` : "";
  // Not a browser (a script or an app): show what it calls itself.
  const raw = s ? `Not a known browser (${s.slice(0, 80)})` : "Unknown";
  return { device: device || "Unknown", browser: browser || raw };
}

const PRIVATE_IP = /^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd][0-9a-f]{2}:|fe80:)/i;

export function describePlace(ip: string | null, country: string | null, region: string | null, city: string | null): { place: string; fromDbIp: boolean } {
  if (ip && PRIVATE_IP.test(ip)) return { place: "Local network", fromDbIp: false };
  if (!country || country === "ZZ") return { place: "Not available", fromDbIp: false };
  let name = country;
  try { name = new Intl.DisplayNames(["en"], { type: "region" }).of(country) || country; } catch { /* keep the code */ }
  const parts = [city, region, name].filter((x, i, all) => x && all.indexOf(x) === i);
  return { place: `${parts.join(", ")} (approximate)`, fromDbIp: true };
}

// "Tuesday, 29 December 2026, 5:04 pm IST"
export function istTime(iso: string): string {
  const d = new Date(iso);
  const part = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", ...o }).format(d);
  const time = part({ hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase();
  return `${part({ weekday: "long" })}, ${part({ day: "numeric", month: "long", year: "numeric" })}, ${time} IST`;
}
