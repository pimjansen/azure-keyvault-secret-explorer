// Which highlighting a secret value gets. Shared by the editor (browser) and
// tests; it only picks a highlighter and never changes the value.

export type Language = "JSON" | "Key = value" | "Plain text";

/** Picks highlighting from the content. Never changes the content itself. */
export function detectLanguage(doc: string): Language {
  const trimmed = doc.trim();
  if (/^[[{]/.test(trimmed)) {
    try {
      JSON.parse(trimmed);
      return "JSON";
    } catch {
      // not JSON after all
    }
  }
  if (/^\s*[A-Za-z_][\w.-]*\s*[=:]/m.test(doc)) return "Key = value";
  return "Plain text";
}
