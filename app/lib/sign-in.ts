// Messages for a missing or expired sign-in. Shared by the server (which
// throws them) and the pages (which then show a "Sign in again" button, also
// for errors that arrive as streamed text).
export const SIGN_IN_REQUIRED = "Sign in to Azure to continue.";
export const SIGN_IN_EXPIRED =
  "Your Azure sign-in has expired or needs to be confirmed again. Sign in again.";

export function isSignInMessage(message: string | null | undefined): boolean {
  return message === SIGN_IN_REQUIRED || message === SIGN_IN_EXPIRED;
}
