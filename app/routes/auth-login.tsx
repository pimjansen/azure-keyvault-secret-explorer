import { redirect } from "react-router";

import { startSignIn } from "~/lib/auth.server";
import type { Route } from "./+types/auth-login";

// /auth/login?returnTo=/vaults/x/secrets: off to Microsoft's sign-in page. It
// sends the user back to the start page (http://localhost:<port>), which
// finishes the sign-in and continues to returnTo.
export async function loader({ request }: Route.LoaderArgs) {
  const returnTo = new URL(request.url).searchParams.get("returnTo");
  throw redirect(await startSignIn(request, returnTo));
}
