// Agent platforms offered by this release. The release build sets this list; the agent API enforces the same list.
export const AGENT_PLATFORMS = "windows,mac,linux".split(",");
const has = (p: string) => AGENT_PLATFORMS.includes(p);
export const AGENT_TARGET = !has("mac") ? "a Windows PC" : !has("linux") ? "a Windows PC or Mac" : "a PC, Mac or Linux machine";
export const AGENT_GRID = ["grid-cols-1", "grid-cols-2", "grid-cols-3"][AGENT_PLATFORMS.length - 1];
