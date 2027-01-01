import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, indentWithTab } from "@codemirror/commands";
import { json } from "@codemirror/lang-json";
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from "@codemirror/language";
import { lintGutter } from "@codemirror/lint";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";

const highlighting = HighlightStyle.define([
  { tag: tags.propertyName, color: "var(--json-key)" },
  { tag: tags.string, color: "var(--json-string)" },
  { tag: tags.number, color: "var(--json-number)" },
  { tag: [tags.bool, tags.null], color: "var(--json-literal)" },
  { tag: [tags.separator, tags.squareBracket, tags.brace], color: "var(--muted)" },
]);

const theme = EditorView.theme({
  "&": { height: "100%", color: "var(--text)", backgroundColor: "var(--editor)", fontSize: "13px" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--mono)", lineHeight: "1.6" },
  ".cm-content": { caretColor: "var(--teal)", padding: "8px 0" },
  ".cm-cursor": { borderLeftColor: "var(--teal)", borderLeftWidth: "2px" },
  ".cm-gutters": { backgroundColor: "var(--editor)", color: "var(--muted)", border: "none" },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--selected) 55%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "var(--selected)", color: "var(--text)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": {
    backgroundColor: "var(--selection)",
  },
  ".cm-selectionMatch": { backgroundColor: "var(--hover)" },
  ".cm-searchMatch": { backgroundColor: "var(--match)", outline: "1px solid var(--accent)" },
  ".cm-searchMatch-selected": { backgroundColor: "var(--accent)", color: "#040e12" },
  ".cm-searchMatch-selected *": { color: "#040e12" },
  "&.cm-focused .cm-matchingBracket": { backgroundColor: "var(--pressed)", outline: "1px solid var(--teal)" },
  ".cm-foldPlaceholder": { backgroundColor: "var(--button)", color: "var(--muted)", border: "1px solid var(--border)", padding: "0 6px" },
  ".cm-panels": { backgroundColor: "var(--surface)", color: "var(--text)" },
  ".cm-panels.cm-panels-bottom": { borderTop: "1px solid var(--border)" },
  ".cm-panel.cm-search": { padding: "8px 32px 8px 10px", fontFamily: "var(--sans)" },
  ".cm-panel.cm-search label": { fontSize: "12px" },
  ".cm-textfield": { backgroundColor: "var(--editor)", color: "var(--text)", border: "1px solid var(--outline)", borderRadius: "6px", padding: "4px 8px", fontSize: "12px" },
  ".cm-button": { backgroundColor: "var(--button)", backgroundImage: "none", color: "var(--text)", border: "1px solid var(--border)", borderRadius: "6px", padding: "4px 10px", fontSize: "12px" },
  ".cm-button:active": { backgroundColor: "var(--pressed)", backgroundImage: "none" },
  ".cm-panel.cm-search [name=close]": { color: "var(--text)", fontSize: "18px", right: "10px", top: "6px" },
  ".cm-tooltip": { backgroundColor: "var(--surface)", color: "var(--text)", border: "1px solid var(--border)", borderRadius: "8px", overflow: "hidden" },
});

export const indentation = new Compartment();
export const indentExtension = (unit: string): Extension => [
  indentUnit.of(unit),
  EditorState.tabSize.of(unit === "\t" ? 4 : unit.length),
];

// Undo, redo and find are menu commands, so their key bindings are left out
// here. Otherwise one key press could run them twice.
const findKeys = searchKeymap.filter((binding) => binding.key !== "Mod-f");

export function createState(text: string, unit: string, extra: Extension): EditorState {
  return EditorState.create({
    doc: text,
    extensions: [
      lineNumbers(),
      foldGutter(),
      lintGutter(),
      highlightSpecialChars(),
      history(),
      drawSelection(),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      autocompletion({ activateOnTyping: false }),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      highlightSelectionMatches(),
      search(),
      json(),
      syntaxHighlighting(highlighting),
      theme,
      indentation.of(indentExtension(unit)),
      EditorView.contentAttributes.of({ "aria-label": "JSON text" }),
      keymap.of([...closeBracketsKeymap, ...findKeys, ...foldKeymap, ...defaultKeymap, indentWithTab]),
      extra,
    ],
  });
}
