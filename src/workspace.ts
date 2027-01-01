import { isolateHistory, redo, redoDepth, undo, undoDepth } from "@codemirror/commands";
import { setDiagnostics } from "@codemirror/lint";
import { openSearchPanel } from "@codemirror/search";
import { type EditorState, type StateEffect, type Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useSyncExternalStore } from "react";
import { createState, indentation, indentExtension } from "./editor";
import {
  allContainerIds,
  analyse,
  ancestorIds,
  childrenOf,
  detectIndent,
  formatJson,
  idAtOffset,
  initialExpansion,
  insertChild,
  isContainer,
  locate,
  minifyJson,
  propertySource,
  rawText,
  removeChild,
  replaceNode,
  sortKeys,
  swapWithNext,
  type Analysis,
  type Edit,
  type Located,
} from "./json";
import {
  native,
  type ChangedFile,
  type Encoding,
  type FileContent,
  type FileInfo,
  type OpenedFile,
  type Theme,
  type View,
} from "./native";

/** Above this size the document is re-checked after a pause, not per key. The
    pause grows with the cost of a check so typing in huge files stays smooth. */
const LIVE_LIMIT = 200_000;
const EXPAND_LIMIT = 50_000;

export interface Tab {
  key: number;
  fileId: string | null;
  name: string;
  path: string | null;
  encoding: Encoding;
  eol: "lf" | "crlf";
  mixedEol: boolean;
  indent: string;
  savedDoc: Text;
  dirty: boolean;
  expanded: ReadonlySet<string> | null;
  selected: string;
}

export interface Notice {
  key: number;
  kind: "info" | "error";
  text: string;
}

type Mutation = (context: { text: string; at: Located; tab: Tab }) => {
  edits: Edit[];
  /** Selection after the edit. Defaults to the same id. */
  select?: string;
  /** Renames ids under a moved, removed or renamed node. */
  remap?: (id: string) => string | null;
} | null;

class Workspace {
  tabs: Tab[] = [];
  activeKey: number | null = null;
  view: View = "split";
  theme: Theme = "system";
  version = "";
  notice: Notice | null = null;
  /** Analysis of the active document. Behind `doc` while a check is pending. */
  analysis: Analysis | null = null;
  checking = false;
  canUndo = false;
  canRedo = false;
  cursor = { line: 1, column: 1 };
  /** Increases when the tree's own search box should take focus. */
  findRequest = 0;

  private editor: EditorView | null = null;
  private states = new Map<number, { state: EditorState; scroll?: StateEffect<unknown> }>();
  private analyses = new WeakMap<Text, Analysis>();
  private nextKey = 1;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private listeners = new Set<() => void>();
  private revision = 0;
  private closing = false;
  private lastCheckTime = 0;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  snapshot = () => this.revision;
  private emit() {
    this.revision++;
    for (const listener of this.listeners) listener();
  }

  get tab(): Tab | null {
    return this.tabs.find((tab) => tab.key === this.activeKey) ?? null;
  }
  private get doc(): Text {
    return this.editor!.state.doc;
  }

  /* ------------------------------------------------------------- lifecycle */

  attach(parent: HTMLElement) {
    this.editor ??= new EditorView();
    parent.append(this.editor.dom);
  }

  async start() {
    native.onFile((file) => this.receive(file));
    native.onChanged((file) => this.changedOutside(file));
    native.onCommand((command) => this.run(command));
    native.onCloseRequest(() => void this.closeWindow());
    const { version, theme, view } = await native.ready();
    Object.assign(this, { version, theme, view });
    this.emit();
  }

  run(command: string) {
    if (document.querySelector("dialog[open]") && !["undo", "redo"].includes(command)) return;
    // Leaving an inline edit applies it, so a shortcut never misses a value
    // that is still being typed. Undo and redo act inside the field instead.
    const focused = document.activeElement;
    if (!["undo", "redo"].includes(command) && focused?.classList.contains("inline-edit"))
      (focused as HTMLElement).blur();
    const actions: Record<string, () => unknown> = {
      new: () => this.newFile(),
      open: () => native.openFiles(),
      save: () => this.tab && this.save(this.tab),
      saveAs: () => this.tab && this.saveAs(this.tab),
      closeTab: () => this.tab && this.close(this.tab),
      undo: () => this.history("undo"),
      redo: () => this.history("redo"),
      find: () => this.find(),
      format: () => this.format(),
      minify: () => this.minify(),
      viewTree: () => this.setView("tree"),
      viewSplit: () => this.setView("split"),
      viewText: () => this.setView("text"),
      nextTab: () => this.step(1),
      previousTab: () => this.step(-1),
    };
    void actions[command]?.();
  }

  notify(text: string, kind: Notice["kind"] = "info") {
    const notice = { key: this.nextKey++, kind, text };
    this.notice = notice;
    this.emit();
    if (kind === "info")
      setTimeout(() => this.notice === notice && this.dismissNotice(), 5000);
  }
  dismissNotice() {
    this.notice = null;
    this.emit();
  }

  /* ------------------------------------------------------------------ tabs */

  newFile() {
    const taken = new Set(this.tabs.map((tab) => tab.name));
    let name = "untitled.json";
    for (let i = 2; taken.has(name); i++) name = `untitled-${i}.json`;
    this.add("{}\n", { name });
  }

  private receive(file: OpenedFile) {
    if ("error" in file) return this.notify(file.error, "error");
    if ("alreadyOpen" in file) {
      const tab = this.tabs.find((item) => item.fileId === file.id);
      if (tab) this.activate(tab.key);
      return;
    }
    this.add(file.text, file);
  }

  private add(text: string, file: Partial<FileContent> & { name: string }) {
    const indent = detectIndent(text);
    const state = createState(text, indent, this.listener);
    const tab: Tab = {
      key: this.nextKey++,
      fileId: file.id ?? null,
      name: file.name,
      path: file.path ?? null,
      encoding: file.encoding ?? "utf8",
      eol: file.eol ?? "lf",
      mixedEol: file.mixedEol ?? false,
      indent,
      savedDoc: state.doc,
      dirty: false,
      expanded: null,
      selected: "",
    };
    this.states.set(tab.key, { state });
    this.tabs = [...this.tabs, tab];
    this.activate(tab.key);
  }

  activate(key: number) {
    if (key === this.activeKey) return;
    this.stash();
    this.activeKey = key;
    const { state, scroll } = this.states.get(key)!;
    this.editor!.setState(state);
    if (scroll) this.editor!.dispatch({ effects: scroll });
    this.documentChanged();
  }

  private stash() {
    if (this.activeKey !== null && this.states.has(this.activeKey))
      this.states.set(this.activeKey, {
        state: this.editor!.state,
        scroll: this.editor!.scrollSnapshot(),
      });
  }

  private step(by: number) {
    if (this.tabs.length < 2) return;
    const index = this.tabs.findIndex((tab) => tab.key === this.activeKey);
    this.activate(this.tabs[(index + by + this.tabs.length) % this.tabs.length].key);
  }

  /** Returns false when the user keeps the tab open. */
  async close(tab: Tab): Promise<boolean> {
    if (tab.dirty) {
      this.activate(tab.key);
      const answer = await native.askUnsaved(tab.name);
      if (answer === "cancel") return false;
      if (answer === "save" && !(await this.save(tab))) return false;
    }
    const index = this.tabs.indexOf(tab);
    if (index === -1) return true;
    if (tab.fileId) native.closeFile(tab.fileId);
    this.tabs = this.tabs.filter((item) => item !== tab);
    this.states.delete(tab.key);
    if (this.activeKey === tab.key) {
      this.activeKey = null;
      this.analysis = null;
      const next = this.tabs[Math.min(index, this.tabs.length - 1)];
      if (next) this.activate(next.key);
    }
    this.reportDirty();
    this.emit();
    return true;
  }

  private async closeWindow() {
    if (this.closing) return;
    this.closing = true;
    try {
      // Nothing is discarded until every file has an answer, so cancelling
      // part-way keeps all unsaved edits.
      for (const tab of this.tabs.filter((item) => item.dirty)) {
        this.activate(tab.key);
        const answer = await native.askUnsaved(tab.name);
        if (answer === "cancel" || (answer === "save" && !(await this.save(tab))))
          return native.finishClose(false);
      }
      native.finishClose(true);
    } finally {
      this.closing = false;
    }
  }

  private reportDirty() {
    native.setDirty(this.tabs.some((tab) => tab.dirty));
  }

  /* ---------------------------------------------------------------- saving */

  private docOf(tab: Tab): Text {
    return tab.key === this.activeKey ? this.doc : this.states.get(tab.key)!.state.doc;
  }

  async save(tab: Tab, force = false): Promise<boolean> {
    if (!tab.fileId) return this.saveAs(tab);
    const doc = this.docOf(tab);
    const result = await native.save({ id: tab.fileId, text: doc.toString(), force });
    if ("conflict" in result)
      return (await native.askOverwrite(tab.name)) === "overwrite" && this.save(tab, true);
    if ("error" in result) {
      this.notify(result.error, "error");
      return false;
    }
    return "file" in result && this.saved(tab, doc, result.file);
  }

  async saveAs(tab: Tab): Promise<boolean> {
    const doc = this.docOf(tab);
    const result = await native.saveAs({ id: tab.fileId, name: tab.name, text: doc.toString() });
    if ("error" in result) this.notify(result.error, "error");
    return "file" in result && this.saved(tab, doc, result.file);
  }

  private saved(tab: Tab, doc: Text, file: FileInfo) {
    Object.assign(tab, {
      fileId: file.id,
      name: file.name,
      path: file.path,
      encoding: file.encoding,
      eol: file.eol,
      mixedEol: false,
      savedDoc: doc,
      dirty: !this.docOf(tab).eq(doc),
    });
    this.reportDirty();
    this.notify(`Saved ${file.name}`);
    return true;
  }

  private changedOutside(file: ChangedFile) {
    const tab = this.tabs.find((item) => item.fileId === file.id);
    if (!tab) return;
    if (tab.dirty)
      return this.notify(
        `${tab.name} was changed by another program. Saving will ask before replacing it.`,
        "error",
      );
    const { text: _text, ...change } = file;
    native.acceptChange(change);
    Object.assign(tab, { encoding: file.encoding, eol: file.eol, mixedEol: file.mixedEol });
    if (this.docOf(tab).toString() === file.text) return this.emit();
    const changes = { from: 0, to: this.docOf(tab).length, insert: file.text };
    if (tab.key === this.activeKey) {
      tab.savedDoc = this.editor!.state.toText(file.text);
      this.editor!.dispatch({ changes });
    } else {
      const state = this.states.get(tab.key)!.state.update({ changes }).state;
      tab.savedDoc = state.doc;
      this.states.set(tab.key, { state });
    }
    this.notify(`Reloaded ${tab.name} because it changed on disk`);
  }

  /* -------------------------------------------------------------- document */

  private listener = EditorView.updateListener.of((update) => {
    if (update.docChanged) this.documentChanged();
    else if (update.selectionSet) this.updateCursor();
    if (update.selectionSet && update.view.hasFocus) {
      this.selectFromCursor();
      this.emit();
    } else if (update.selectionSet && !update.docChanged) this.emit();
  });

  private updateCursor() {
    const { head } = this.editor!.state.selection.main;
    const line = this.doc.lineAt(head);
    this.cursor = { line: line.number, column: head - line.from + 1 };
  }

  private documentChanged() {
    const tab = this.tab;
    if (!tab) return;
    const dirty = !this.doc.eq(tab.savedDoc);
    if (dirty !== tab.dirty) {
      tab.dirty = dirty;
      this.reportDirty();
    }
    this.canUndo = undoDepth(this.editor!.state) > 0;
    this.canRedo = redoDepth(this.editor!.state) > 0;
    this.updateCursor();
    clearTimeout(this.timer);
    if (this.doc.length <= LIVE_LIMIT || this.analyses.has(this.doc)) this.check();
    else {
      if (this.analysis && !this.analyses.has(this.doc)) this.checking = true;
      this.timer = setTimeout(() => this.check(), Math.max(300, this.lastCheckTime));
    }
    this.emit();
  }

  /** Brings `analysis` up to date with the active document. */
  private check(): Analysis {
    const tab = this.tab!;
    const doc = this.doc;
    let analysis = this.analyses.get(doc);
    if (!analysis) {
      const started = performance.now();
      analysis = analyse(doc.toString());
      this.lastCheckTime = performance.now() - started;
      this.analyses.set(doc, analysis);
    }
    clearTimeout(this.timer);
    this.checking = false;
    this.analysis = analysis;
    if (analysis.valid && analysis.root) {
      tab.expanded ??= initialExpansion(analysis.root);
      while (tab.selected && !locate(analysis.root, tab.selected))
        tab.selected = tab.selected.slice(0, tab.selected.lastIndexOf("/"));
    }
    const diagnostics = analysis.problems.map((problem) => ({ ...problem }));
    // Dispatching is not allowed inside an update, so wait for it to finish.
    queueMicrotask(() => {
      if (this.editor && this.doc === doc)
        this.editor.dispatch(setDiagnostics(this.editor.state, diagnostics));
      this.emit();
    });
    return analysis;
  }

  private history(direction: "undo" | "redo") {
    const focused = document.activeElement;
    if (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement) {
      document.execCommand(direction);
      return;
    }
    if (this.tab) (direction === "undo" ? undo : redo)(this.editor!);
  }

  undo = () => this.tab && undo(this.editor!);
  redo = () => this.tab && redo(this.editor!);

  find() {
    if (!this.tab) return;
    if (this.view === "text" || (this.view === "split" && this.editor!.hasFocus))
      openSearchPanel(this.editor!);
    else {
      this.findRequest++;
      this.emit();
    }
  }

  private replaceAll(text: string) {
    if (text === this.doc.toString()) return false;
    this.editor!.dispatch({
      changes: { from: 0, to: this.doc.length, insert: text },
      selection: { anchor: 0 },
      annotations: isolateHistory.of("full"),
    });
    return true;
  }

  private requireValid(action: string): Analysis | null {
    if (!this.tab) return null;
    const analysis = this.check();
    if (analysis.valid) return analysis;
    this.notify(`Fix the errors in ${this.tab.name} before ${action}.`, "error");
    return null;
  }

  format() {
    const analysis = this.requireValid("formatting it");
    if (analysis && !this.replaceAll(formatJson(analysis.text, this.tab!.indent)))
      this.notify("The document is already formatted");
  }

  minify() {
    const analysis = this.requireValid("minifying it");
    if (!analysis) return;
    if (!this.replaceAll(minifyJson(analysis.text)))
      this.notify("The document is already minified");
    else if (analysis.hasComments)
      this.notify("Minifying removed the comments. Undo brings them back.");
  }

  setIndent(unit: string) {
    const analysis = this.requireValid("changing its indentation");
    if (!analysis) return this.emit();
    this.tab!.indent = unit;
    this.editor!.dispatch({ effects: indentation.reconfigure(indentExtension(unit)) });
    this.replaceAll(formatJson(analysis.text, unit));
    this.emit();
  }

  /** Writes an opening container into an empty document. */
  startWith(source: "{}" | "[]") {
    this.replaceAll(`${source}\n`);
  }

  goTo(offset: number) {
    if (this.view === "tree") this.setView("split");
    requestAnimationFrame(() => {
      this.editor!.dispatch({
        selection: { anchor: Math.min(offset, this.doc.length) },
        effects: EditorView.scrollIntoView(Math.min(offset, this.doc.length), { y: "center" }),
      });
      this.editor!.focus();
    });
  }

  /* ------------------------------------------------------------------ tree */

  private selectFromCursor() {
    const tab = this.tab;
    const analysis = this.analyses.get(this.doc);
    if (!tab || !analysis?.valid || !analysis.root) return;
    const id = idAtOffset(analysis.root, this.editor!.state.selection.main.head);
    if (id !== tab.selected) this.reveal(tab, id);
  }

  private reveal(tab: Tab, id: string) {
    tab.selected = id;
    const hidden = ancestorIds(id).filter((item) => !tab.expanded?.has(item));
    if (hidden.length) tab.expanded = new Set([...(tab.expanded ?? []), ...hidden]);
  }

  select(id: string) {
    const tab = this.tab;
    if (!tab) return;
    this.reveal(tab, id);
    const analysis = this.analyses.get(this.doc);
    const at = analysis?.root && locate(analysis.root, id);
    if (at)
      this.editor!.dispatch({
        selection: { anchor: at.slot.offset },
        effects: EditorView.scrollIntoView(at.slot.offset, { y: "nearest", yMargin: 60 }),
      });
    this.emit();
  }

  toggle(id: string, open?: boolean) {
    const tab = this.tab;
    if (!tab) return;
    const expanded = new Set(tab.expanded);
    if (open ?? !expanded.has(id)) expanded.add(id);
    else expanded.delete(id);
    tab.expanded = expanded;
    this.emit();
  }

  expandAll() {
    const root = this.analysis?.root;
    if (!this.tab || !root) return;
    this.tab.expanded = allContainerIds(root, EXPAND_LIMIT);
    this.emit();
  }

  collapseAll() {
    if (!this.tab) return;
    this.tab.expanded = new Set([""]);
    this.tab.selected = "";
    this.emit();
  }

  private mutate(id: string, mutation: Mutation) {
    const tab = this.tab;
    const analysis = this.requireValid("editing the tree");
    const at = analysis?.root && locate(analysis.root, id);
    if (!tab || !analysis || !at) return;
    const result = mutation({ text: analysis.text, at, tab });
    if (!result || !result.edits.length) return;
    const { remap } = result;
    if (remap)
      tab.expanded = new Set(
        [...(tab.expanded ?? [])].map(remap).filter((item) => item !== null),
      );
    tab.selected = result.select ?? id;
    this.editor!.dispatch({
      changes: result.edits,
      userEvent: "input.tree",
      // Each action is its own undo step, however quickly they follow.
      annotations: isolateHistory.of("full"),
    });
    this.select(tab.selected);
  }

  setValue(id: string, source: string) {
    this.mutate(id, ({ text, at }) =>
      rawText(at.node, text) === source ? null : { edits: replaceNode(at.node, source) },
    );
  }

  /** Explains why a key cannot be used, or returns null when it can. */
  keyProblem(objectId: string, key: string, currentId?: string): string | null {
    const object = this.analysis?.root && locate(this.analysis.root, objectId);
    if (!object) return null;
    const clash = childrenOf(object.node, objectId).find(
      (child) => child.key === key && child.id !== currentId,
    );
    return clash ? `${JSON.stringify(key)} already exists in this object.` : null;
  }

  rename(id: string, key: string) {
    this.mutate(id, ({ at }) => {
      if (at.key === key || at.slot.type !== "property") return null;
      const edits = replaceNode(at.slot.children![0], JSON.stringify(key));
      const select = childId(at.parentId!, key);
      return { edits, select, remap: (item) => replacePrefix(item, id, select) };
    });
  }

  addChild(containerId: string, index: number | null, key: string | null, source: string) {
    this.mutate(containerId, ({ text, at, tab }) => {
      if (!isContainer(at.node)) return null;
      const position = index ?? at.node.children?.length ?? 0;
      const isArray = at.node.type === "array";
      const child = isArray ? source : propertySource(text, at.node, key!, source);
      const select = isArray ? `${containerId}/${position}` : childId(containerId, key!);
      return {
        edits: insertChild(text, at.node, position, child, tab.indent),
        select,
        remap: isArray
          ? (item) => shiftIndex(item, containerId, (i) => (i >= position ? i + 1 : i))
          : undefined,
      };
    });
  }

  duplicate(id: string) {
    this.mutate(id, ({ text, at, tab }) => {
      if (!at.parent) return null;
      const source = rawText(at.node, text);
      if (at.parent.type === "array")
        return {
          edits: insertChild(text, at.parent, at.index + 1, source, tab.indent),
          select: `${at.parentId}/${at.index + 1}`,
          remap: (item) =>
            shiftIndex(item, at.parentId!, (i) => (i > at.index ? i + 1 : i)),
        };
      const taken = new Set(childrenOf(at.parent, at.parentId!).map((child) => child.key));
      let key = `${at.key} copy`;
      for (let i = 2; taken.has(key); i++) key = `${at.key} copy ${i}`;
      return {
        edits: insertChild(
          text,
          at.parent,
          at.index + 1,
          propertySource(text, at.parent, key, source),
          tab.indent,
        ),
        select: childId(at.parentId!, key),
      };
    });
  }

  remove(id: string) {
    this.mutate(id, ({ text, at }) => {
      if (!at.parent) return null;
      const siblings = childrenOf(at.parent, at.parentId!);
      const neighbour = siblings[at.index + 1] ?? siblings[at.index - 1];
      const isArray = at.parent.type === "array";
      const select = !neighbour
        ? at.parentId!
        : isArray
          ? `${at.parentId}/${Math.min(at.index, siblings.length - 2)}`
          : neighbour.id;
      return {
        edits: removeChild(text, at.parent, at.index),
        select,
        remap: (item) => {
          if (item === id || item.startsWith(`${id}/`)) return null;
          return isArray
            ? shiftIndex(item, at.parentId!, (i) => (i > at.index ? i - 1 : i))
            : item;
        },
      };
    });
  }

  move(id: string, by: 1 | -1) {
    this.mutate(id, ({ text, at }) => {
      const target = at.index + by;
      if (!at.parent || target < 0 || target >= at.parent.children!.length) return null;
      const isArray = at.parent.type === "array";
      return {
        edits: swapWithNext(text, at.parent, Math.min(at.index, target)),
        select: isArray ? `${at.parentId}/${target}` : id,
        remap: isArray
          ? (item) =>
              shiftIndex(item, at.parentId!, (i) =>
                i === at.index ? target : i === target ? at.index : i,
              )
          : undefined,
      };
    });
  }

  sort(id: string) {
    this.mutate(id, ({ text, at }) => {
      const edits = sortKeys(text, at.node);
      if (!edits.length) this.notify("These keys are already sorted");
      return { edits };
    });
  }

  async copy(text: string, label: string) {
    await native.copy(text);
    this.notify(`Copied ${label}`);
  }

  /* ----------------------------------------------------------- preferences */

  setView(view: View) {
    this.view = view;
    this.savePreferences();
    requestAnimationFrame(() => this.editor?.requestMeasure());
  }
  setTheme(theme: Theme) {
    this.theme = theme;
    this.savePreferences();
  }
  private savePreferences() {
    native.savePreferences({ theme: this.theme, view: this.view });
    this.emit();
  }
}

const childId = (parentId: string, key: string) =>
  `${parentId}/${key.replace(/~/g, "~0").replace(/\//g, "~1")}`;

function replacePrefix(id: string, from: string, to: string): string {
  return id === from || id.startsWith(`${from}/`) ? to + id.slice(from.length) : id;
}

/** Renumbers ids below an array after its items moved. */
function shiftIndex(id: string, arrayId: string, map: (index: number) => number): string {
  if (!id.startsWith(`${arrayId}/`)) return id;
  const [segment, ...rest] = id.slice(arrayId.length + 1).split("/");
  return [arrayId, map(Number(segment)), ...rest].join("/");
}

export const workspace = new Workspace();

export function useWorkspace(): Workspace {
  useSyncExternalStore(workspace.subscribe, workspace.snapshot);
  return workspace;
}
