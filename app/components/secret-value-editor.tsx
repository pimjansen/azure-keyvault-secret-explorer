import { useEffect, useRef, useState } from "react";

import { Checkbox } from "~/components/ui/checkbox";
import { Label } from "~/components/ui/label";

import type { Language } from "./code-editor.client";

type Props = {
  labelledBy: string;
  value: string;
  onChange: (value: string) => void;
};

type Editor = { language: Language; setWrap(wrap: boolean): void; destroy(): void };

/**
 * Code editor (CodeMirror 6) for secret values, which are often whole config
 * files (20-90 lines, JSON or key=value). It grows to fit the value, keeps
 * line numbers fixed while long lines scroll sideways, highlights JSON and
 * key=value syntax, marks trailing whitespace, and has search (Ctrl/Cmd+F)
 * and folding. "Wrap long lines" wraps instead of scrolling sideways.
 *
 * CodeMirror is imported only when this mounts (after "Show value").
 */
export function SecretValueEditor({ labelledBy, value, onChange }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<Editor | null>(null);
  const [language, setLanguage] = useState<Language | null>(null);
  const [wrap, setWrap] = useState(false);
  // The editor owns the document: it starts from the first value only.
  const initial = useRef(value);
  // Latest callback and wrap setting, read when CodeMirror calls back or loads.
  const change = useRef(onChange);
  const wrapRef = useRef(wrap);
  useEffect(() => {
    change.current = onChange;
  }, [onChange]);

  useEffect(() => {
    let cancelled = false;
    import("./code-editor.client").then(({ createCodeEditor }) => {
      if (cancelled || !host.current) return;
      editor.current = createCodeEditor(host.current, {
        doc: initial.current,
        labelledBy,
        wrap: wrapRef.current,
        onChange: (v) => change.current(v),
      });
      setLanguage(editor.current.language);
    });
    return () => {
      cancelled = true;
      editor.current?.destroy();
      editor.current = null;
    };
  }, [labelledBy]);

  useEffect(() => {
    wrapRef.current = wrap;
    editor.current?.setWrap(wrap);
  }, [wrap]);

  const lines = value.split("\n").length;

  return (
    // min-w-0 / max-w-full all the way down: long lines scroll inside the
    // editor, they never widen the page.
    <div className="flex min-w-0 max-w-full flex-col gap-1.5">
      <div className="min-w-0 overflow-hidden rounded-lg border border-input bg-transparent transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30">
        {language === null && (
          // Same height as the editor will have, so the page does not jump.
          <p
            className="px-3 py-2 text-sm text-muted-foreground"
            style={{ minHeight: `${lines * 1.5 + 1}rem` }}
          >
            Loading editor…
          </p>
        )}
        {/* CodeMirror's own DOM; React never renders children here. */}
        <div ref={host} className="min-w-0" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {lines} {lines === 1 ? "line" : "lines"} · {value.length}{" "}
          {value.length === 1 ? "character" : "characters"}
          {language && ` · ${language}`} · Ctrl/⌘+F to search · trailing
          spaces are marked red
        </span>
        <div className="flex items-center gap-1.5">
          <Checkbox
            id="wrap-lines"
            checked={wrap}
            onCheckedChange={(checked) => setWrap(checked === true)}
            // A toggled tool: highlight colour when on.
            className="data-checked:border-highlight data-checked:bg-highlight data-checked:text-highlight-foreground dark:data-checked:bg-highlight"
          />
          <Label htmlFor="wrap-lines" className="text-xs font-normal text-muted-foreground">
            Wrap long lines
          </Label>
        </div>
      </div>
    </div>
  );
}
