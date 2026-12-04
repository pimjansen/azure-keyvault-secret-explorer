import { KeyRound, LogOut } from "lucide-react";
import {
  Form,
  isRouteErrorResponse,
  Link,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useRouteLoaderData,
} from "react-router";

import { Button } from "~/components/ui/button";
import { Toaster } from "~/components/ui/sonner";
import { TooltipProvider } from "~/components/ui/tooltip";
import { currentUser } from "~/lib/auth.server";
import { rejectReason } from "~/lib/request-guard.server";
import type { Route } from "./+types/root";
import "./app.css";

// Runs before every page and data request (see request-guard.server.ts).
export const middleware: Route.MiddlewareFunction[] = [
  ({ request }) => {
    const reason = rejectReason(request);
    if (reason) throw new Response(reason, { status: 403, statusText: reason });
  },
];

// Who is signed in, for the app bar. Re-runs after sign-in and sign-out.
export async function loader() {
  return { user: await currentUser() };
}

// The app bar on every page: name (back to the start page) and, when signed
// in, the account and sign-out. Also rendered by error pages, where the root
// loader data may be missing.
function AppBar() {
  const user = useRouteLoaderData<typeof loader>("root")?.user ?? null;
  return (
    <header className="bg-header text-header-foreground shadow-md">
      <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-6">
        <Link to="/" className="flex items-center gap-2.5 rounded-md font-heading font-semibold">
          <span className="grid size-8 place-items-center rounded-lg bg-header-foreground/12">
            <KeyRound className="size-4" aria-hidden />
          </span>
          Key Vault Explorer
        </Link>
        {user && (
          <div className="ml-auto flex min-w-0 items-center gap-2 text-sm">
            <span className="truncate text-header-foreground/75" title={user.username}>
              {user.name ?? user.username}
            </span>
            <Form method="post" action="/auth/logout" className="shrink-0">
              <Button
                type="submit"
                variant="ghost"
                size="xs"
                className="text-header-foreground hover:bg-header-foreground/12 hover:text-header-foreground"
              >
                <LogOut /> Sign out
              </Button>
            </Form>
          </div>
        )}
      </div>
    </header>
  );
}

// App icons (public/, sources in design/icons/): the palette's green square with
// a cream key and a red dot. favicon.svg is the bold tab variant; favicon.ico is
// the fallback for browsers without SVG favicons.
export const links: Route.LinksFunction = () => [
  { rel: "icon", href: "/favicon.ico", sizes: "32x32" },
  { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
  { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
  { rel: "manifest", href: "/manifest.webmanifest" },
];

// Fonts are bundled (Geist via @fontsource-variable/geist in app.css); no
// requests to Google Fonts.

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        {/* The app bar's green, for the browser's own toolbar where it uses one. */}
        <meta name="theme-color" content="#1d4a35" />
        <Meta />
        <Links />
      </head>
      <body>
        <TooltipProvider>
          <AppBar />
          {children}
        </TooltipProvider>
        <Toaster position="bottom-right" richColors closeButton />
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let message = "Oops!";
  let details = "An unexpected error occurred.";
  let stack: string | undefined;

  if (isRouteErrorResponse(error)) {
    message = error.status === 404 ? "404" : "Error";
    details =
      error.status === 404
        ? "The requested page could not be found."
        : error.statusText || details;
  } else if (import.meta.env.DEV && error && error instanceof Error) {
    details = error.message;
    stack = error.stack;
  }

  return (
    <main className="pt-16 p-4 container mx-auto">
      <h1>{message}</h1>
      <p>{details}</p>
      {stack && (
        <pre className="w-full p-4 overflow-x-auto">
          <code>{stack}</code>
        </pre>
      )}
    </main>
  );
}
