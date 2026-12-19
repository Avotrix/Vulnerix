import { Link, useLocation } from "react-router-dom";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import vulnerixLogo from "@/assets/vulnerix-logo.png";

const NotFound = () => {
  const location = useLocation();

  useEffect(() => {
    console.error("404 Error: User attempted to access non-existent route:", location.pathname);
  }, [location.pathname]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted px-4">
      <div className="max-w-md text-center">
        <img src={vulnerixLogo} alt="Vulnerix" className="mx-auto mb-6 h-14 w-auto" />
        <h1 className="mb-2 text-4xl font-bold">Page not found</h1>
        <p className="mb-6 text-muted-foreground">
          There is no page at <code className="rounded bg-background px-1">{location.pathname}</code>.
          It may have moved, or the link may be wrong.
        </p>
        <Button asChild>
          <Link to="/dashboard">Back to the dashboard</Link>
        </Button>
      </div>
    </div>
  );
};

export default NotFound;
