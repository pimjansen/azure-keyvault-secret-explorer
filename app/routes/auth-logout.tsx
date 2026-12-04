import { redirect } from "react-router";

import { signOut } from "~/lib/auth.server";
import type { Route } from "./+types/auth-logout";

// POST only (a link elsewhere cannot sign you out). Forgets the account and its
// tokens on this machine; it does not sign you out of Microsoft in the browser.
export async function action(_: Route.ActionArgs) {
  await signOut();
  throw redirect("/");
}

export function loader() {
  throw redirect("/");
}
