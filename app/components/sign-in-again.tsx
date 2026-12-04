import { LogIn } from "lucide-react";
import { Link, useLocation } from "react-router";

import { Button } from "~/components/ui/button";

/** Sends the user to Microsoft's sign-in and back to the current page. */
export function SignInAgain({ className }: { className?: string }) {
  const location = useLocation();
  const returnTo = encodeURIComponent(location.pathname + location.search);
  return (
    <Button asChild size="sm" className={className}>
      <Link to={`/auth/login?returnTo=${returnTo}`} reloadDocument>
        <LogIn /> Sign in again
      </Link>
    </Button>
  );
}
