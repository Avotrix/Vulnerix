import { useEffect, useState } from "react";
import { Eye, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DEMO_BLOCKED_EVENT, IS_DEMO, leaveDemo, showDemoBlocked } from "./mode";

const signUp = () => leaveDemo("/auth?mode=register");

/**
 * Demo only: the bar at the bottom of every page, and the "sign up to use this" message.
 * Anything marked data-demo-lock shows the message instead of doing its job.
 */
export const DemoGate = ({ active = IS_DEMO }: { active?: boolean }) => {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!active) return;
    // Capture on the document runs before React's own handlers, so the locked button never fires.
    const onClick = (e: MouseEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest("[data-demo-lock]")) return;
      e.preventDefault();
      e.stopPropagation();
      showDemoBlocked();
    };
    const onBlocked = () => setOpen(true);
    document.addEventListener("click", onClick, true);
    window.addEventListener(DEMO_BLOCKED_EVENT, onBlocked);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener(DEMO_BLOCKED_EVENT, onBlocked);
    };
  }, [active]);

  if (!active) return null;
  return (
    <>
      <div className="h-28 sm:h-16" aria-hidden />
      <div role="region" aria-label="Demo" className="fixed bottom-0 inset-x-0 z-40 border-t border-border bg-background shadow-lg">
        <div className="container mx-auto px-4 sm:px-6 py-2.5 flex flex-col sm:flex-row items-center justify-between gap-2 text-sm">
          <p className="flex items-center gap-2 text-center sm:text-left">
            <Eye className="h-4 w-4 text-accent shrink-0 hidden sm:block" />
            <span><strong>Live demo, view only.</strong> The CVEs are real. The companies, PCs and dates are made up.</span>
          </p>
          <div className="flex gap-2 shrink-0">
            <Button size="sm" variant="ghost" onClick={() => leaveDemo()}>Exit demo</Button>
            <Button size="sm" variant="accent" onClick={signUp}>Sign up free</Button>
          </div>
        </div>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Lock className="h-5 w-5 text-accent" /> Sign up to use this feature</DialogTitle>
            <DialogDescription>
              This is a view-only demo with sample data. Create a free account to add your own tech stack and get alerts for it.
              Assets and Clients are for admins: to use them,{" "}
              <a href="https://github.com/Avotrix/Vulnerix" target="_blank" rel="noopener noreferrer" className="text-accent underline">install Vulnerix on your own server</a>.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Keep exploring</Button>
            <Button variant="accent" onClick={signUp}>Sign up free</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
