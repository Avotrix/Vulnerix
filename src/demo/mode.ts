// Public demo: the whole app on made-up sample data, inside the visitor's browser.
// No account, no session and no request to the server, so it cannot reach real data.
// Off unless the web app is built with VITE_DEMO=true (docs/demo.md).

const FLAG = "vulnerix_demo";
/** Pages for real accounts: opening one leaves the demo. */
const REAL_PAGES = /^\/(auth|admin|reset-password)(\/|$)/;

export const DEMO_ENABLED = import.meta.env.VITE_DEMO === "true";

/** Decides once, when the page loads, if this browser tab is in the demo. */
export const startDemo = (enabled = DEMO_ENABLED): boolean => {
  if (!enabled) return false;
  const { pathname } = window.location;
  if (/^\/demo\/?$/.test(pathname)) {
    sessionStorage.setItem(FLAG, "1");
    window.history.replaceState(null, "", "/dashboard");
    return true;
  }
  if (REAL_PAGES.test(pathname)) {
    sessionStorage.removeItem(FLAG);
    return false;
  }
  return sessionStorage.getItem(FLAG) === "1";
};

export const IS_DEMO = startDemo();

// Entering and leaving always reload the page, so demo and real data never share memory.
export const enterDemo = () => window.location.assign("/demo");
export const leaveDemo = (to = "/") => {
  sessionStorage.removeItem(FLAG);
  window.location.assign(to);
};

export const DEMO_BLOCKED_EVENT = "vulnerix-demo-blocked";
export const DEMO_BLOCKED_MESSAGE = "This is a read-only demo. Sign up to use this feature.";
/** Shows the "sign up to use this" message. */
export const showDemoBlocked = () => window.dispatchEvent(new Event(DEMO_BLOCKED_EVENT));
