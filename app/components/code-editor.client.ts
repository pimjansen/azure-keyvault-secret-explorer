// CodeMirror 6 setup for secret values. Browser-only (`.client.ts`) and loaded
// with a dynamic import when a value is shown, so other pages never download it.
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { json } from "@codemirror/lang-json";
import {
  StreamLanguage,
  bracketMatching,
  defaultHighlightStyle,
  foldGutter,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  highlightTrailingWhitespace,
  keymap,
  lineNumbers,
} from "@codemirror/view";

import { type Language, detectLanguage } from "~/lib/detect-language";

export type { Language };

function languageExtension(language: Language): Extension {
  if (language === "JSON") return json();
  if (language === "Key = value") return StreamLanguage.define(properties);
  return [];
}

// Shared look; colours come from the light default or One Dark below.
const base = EditorView.theme({
  // Never wider than its container: long lines scroll inside .cm-scroller.
  "&": { fontSize: "14px", backgroundColor: "transparent", maxWidth: "100%" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    overflowX: "auto",
    fontFamily: "var(--font-mono)",
    lineHeight: "1.5rem",
  },
  ".cm-content": { padding: "0.5rem 0" },
  // Theme tokens from app.css (shadcn), so the editor matches the inputs.
  ".cm-gutters": {
    backgroundColor: "var(--muted)",
    color: "var(--muted-foreground)",
    borderRight: "1px solid var(--border)",
  },
  // Trailing whitespace is part of the secret and easy to miss: make it visible.
  ".cm-trailingSpace": { backgroundColor: "color-mix(in srgb, var(--highlight) 40%, transparent)" },
});

// Active line and selection in tints of the text colour (the palette's green
// or cream), instead of CodeMirror's blue and grey. Used by both schemes.
const tints = {
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--foreground) 5%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "color-mix(in srgb, var(--foreground) 12%, transparent)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
    { backgroundColor: "color-mix(in srgb, var(--foreground) 20%, transparent)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--foreground)" },
};

const light: Extension = [
  syntaxHighlighting(defaultHighlightStyle),
  EditorView.theme(tints),
];
const dark: Extension = [
  oneDark,
  EditorView.theme(
    {
      // One Dark's syntax colours, but the app's own text colour.
      "&": { backgroundColor: "transparent", color: "var(--foreground)" },
      ".cm-gutters": {
        backgroundColor: "var(--muted)",
        color: "var(--muted-foreground)",
        borderRight: "1px solid var(--border)",
      },
      ...tints,
    },
    { dark: true },
  ),
];

type Options = {
  doc: string;
  labelledBy: string;
  wrap: boolean;
  onChange: (value: string) => void;
};

export function createCodeEditor(parent: HTMLElement, options: Options) {
  const wrapping = new Compartment();
  const theme = new Compartment();
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const language = detectLanguage(options.doc);

  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: options.doc,
      extensions: [
        lineNumbers(),
        foldGutter(),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        highlightTrailingWhitespace(),
        history(),
        drawSelection(),
        indentOnInput(),
        bracketMatching(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        EditorState.tabSize.of(2),
        keymap.of([
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
          ...foldKeymap,
          indentWithTab,
        ]),
        languageExtension(language),
        base,
        theme.of(media.matches ? dark : light),
        wrapping.of(options.wrap ? EditorView.lineWrapping : []),
        EditorView.contentAttributes.of({
          "aria-labelledby": options.labelledBy,
          "aria-multiline": "true",
          autocorrect: "off",
          autocapitalize: "off",
          spellcheck: "false",
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) options.onChange(update.state.doc.toString());
        }),
      ],
    }),
  });

  const onScheme = () =>
    view.dispatch({ effects: theme.reconfigure(media.matches ? dark : light) });
  media.addEventListener("change", onScheme);

  return {
    language,
    setWrap(wrap: boolean) {
      view.dispatch({
        effects: wrapping.reconfigure(wrap ? EditorView.lineWrapping : []),
      });
    },
    destroy() {
      media.removeEventListener("change", onScheme);
      view.destroy();
    },
  };
}
