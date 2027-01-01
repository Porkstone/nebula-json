import {
  AlignLeft,
  Braces,
  Columns2,
  FilePlus2,
  FileText,
  FolderOpen,
  ListTree,
  Minimize2,
  Monitor,
  Moon,
  Redo2,
  Save,
  SaveAll,
  Sun,
  TriangleAlert,
  CircleAlert,
  CircleCheck,
  Undo2,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { formatPath, locate } from "./json";
import { native, type Theme, type View } from "./native";
import { TreeView } from "./TreeView";
import { useWorkspace, type Tab } from "./workspace";

const mod = native.platform === "darwin" ? "⌘" : "Ctrl+";
const THEMES: [Theme, string, typeof Sun][] = [
  ["system", "System", Monitor],
  ["light", "Light", Sun],
  ["dark", "Dark", Moon],
];
const VIEWS: [View, string, typeof Sun, number][] = [
  ["tree", "Tree", ListTree, 1],
  ["split", "Split", Columns2, 2],
  ["text", "Text", FileText, 3],
];
const ENCODINGS = { utf8: "UTF-8", utf8bom: "UTF-8 with BOM", utf16le: "UTF-16" };

export function App() {
  const workspace = useWorkspace();
  const editorHost = useRef<HTMLDivElement>(null);
  const [dropping, setDropping] = useState(false);
  const { tab, analysis, view } = workspace;

  useLayoutEffect(() => workspace.attach(editorHost.current!), [workspace]);
  useEffect(() => void workspace.start(), [workspace]);
  useEffect(() => {
    document.title = tab ? `${tab.dirty ? "• " : ""}${tab.name} - Nebula JSON` : "Nebula JSON";
  }, [tab, tab?.name, tab?.dirty]);

  const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");

  return (
    <div
      className="app"
      onDragOver={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(event) => {
        if (!event.relatedTarget) setDropping(false);
      }}
      onDropCapture={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        event.stopPropagation();
        setDropping(false);
        void native.openDropped([...event.dataTransfer.files]);
      }}
    >
      <header className="toolbar">
        <div className="brand">
          <Braces size={20} aria-hidden />
          <span>Nebula JSON</span>
        </div>
        <div className="group">
          <Tool label="New" shortcut={`${mod}N`} icon={<FilePlus2 size={16} />} onClick={() => workspace.newFile()} />
          <Tool label="Open" shortcut={`${mod}O`} icon={<FolderOpen size={16} />} text onClick={() => void native.openFiles()} />
          <button
            className="button primary"
            title={`Save (${mod}S)`}
            disabled={!tab || (!tab.dirty && !!tab.fileId)}
            onClick={() => void workspace.save(tab!)}
          >
            <Save size={16} /> Save
          </button>
          <Tool label="Save as" shortcut={`${mod}Shift+S`} icon={<SaveAll size={16} />} disabled={!tab} onClick={() => void workspace.saveAs(tab!)} />
        </div>
        <div className="group">
          <Tool label="Undo" shortcut={`${mod}Z`} icon={<Undo2 size={16} />} disabled={!tab || !workspace.canUndo} onClick={workspace.undo} />
          <Tool label="Redo" shortcut={native.platform === "darwin" ? "⌘Shift+Z" : "Ctrl+Y"} icon={<Redo2 size={16} />} disabled={!tab || !workspace.canRedo} onClick={workspace.redo} />
          <Tool label="Format" shortcut="Shift+Alt+F" icon={<AlignLeft size={16} />} text disabled={!tab} onClick={() => workspace.format()} />
          <Tool label="Minify" icon={<Minimize2 size={16} />} text disabled={!tab} onClick={() => workspace.minify()} />
        </div>
        <div className="spacer" />
        <div className="segmented" role="group" aria-label="View">
          {VIEWS.map(([id, label, Icon, number]) => (
            <button key={id} aria-pressed={view === id} aria-label={label} title={`${label} (${mod}${number})`} onClick={() => workspace.setView(id)}>
              <Icon size={15} aria-hidden /> <span>{label}</span>
            </button>
          ))}
        </div>
        <div className="segmented compact" role="group" aria-label="Appearance">
          {THEMES.map(([id, label, Icon]) => (
            <button key={id} aria-pressed={workspace.theme === id} aria-label={label} title={`${label} appearance`} onClick={() => workspace.setTheme(id)}>
              <Icon size={15} aria-hidden />
            </button>
          ))}
        </div>
      </header>

      {workspace.tabs.length > 0 && <Tabs />}

      <main className={`panes ${tab ? view : "empty"}`}>
        {tab && view !== "text" && (
          <TreePane key={tab.key} tab={tab} />
        )}
        <section className="pane text-pane" aria-label="Text" ref={editorHost} hidden={!tab || view === "tree"} />
        {!tab && <Welcome />}
      </main>

      {tab && <StatusBar tab={tab} />}

      {workspace.notice && (
        <div key={workspace.notice.key} className={`notice ${workspace.notice.kind}`} role={workspace.notice.kind === "error" ? "alert" : "status"}>
          {workspace.notice.kind === "error" ? <CircleAlert size={16} /> : <CircleCheck size={16} />}
          <span>{workspace.notice.text}</span>
          <button className="icon" aria-label="Dismiss" onClick={() => workspace.dismissNotice()}>
            <X size={14} />
          </button>
        </div>
      )}
      {dropping && <div className="drop">Drop to open</div>}
      {analysis === null && tab && <div className="sr-only" role="status">Checking</div>}
    </div>
  );
}

function Tool(props: {
  label: string;
  icon: ReactNode;
  onClick(): void;
  shortcut?: string;
  disabled?: boolean;
  text?: boolean;
}) {
  return (
    <button
      className={props.text ? "button" : "button square"}
      title={props.shortcut ? `${props.label} (${props.shortcut})` : props.label}
      aria-label={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.icon}
      {props.text && <span>{props.label}</span>}
    </button>
  );
}

function Tabs() {
  const workspace = useWorkspace();
  return (
    <nav className="tabs" role="tablist" aria-label="Open files">
      {workspace.tabs.map((tab) => {
        const active = tab.key === workspace.activeKey;
        return (
          <div
            key={tab.key}
            className={`tab${active ? " active" : ""}`}
            onAuxClick={(event) => event.button === 1 && void workspace.close(tab)}
          >
            <button role="tab" aria-selected={active} title={tab.path ?? "Not saved yet"} onClick={() => workspace.activate(tab.key)}>
              {tab.name}
              {tab.dirty && (
                <span className="dot" role="img" aria-label="Unsaved changes" title="Unsaved changes" />
              )}
            </button>
            <button className="icon" aria-label={`Close ${tab.name}`} title={`Close (${mod}W)`} onClick={() => void workspace.close(tab)}>
              <X size={13} />
            </button>
          </div>
        );
      })}
    </nav>
  );
}

/** Shows the tree, or explains why there is none and what to do about it. */
function TreePane({ tab }: { tab: Tab }) {
  const workspace = useWorkspace();
  const { analysis } = workspace;
  if (!analysis) return <section className="pane tree-pane" aria-label="Tree" />;
  if (!analysis.text.trim())
    return (
      <section className="pane tree-pane message" aria-label="Tree">
        <h2>This document is empty</h2>
        <p>Start with an object for named values, or an array for a list.</p>
        <div className="actions">
          <button className="button" onClick={() => workspace.startWith("{}")}>Start with an object</button>
          <button className="button" onClick={() => workspace.startWith("[]")}>Start with an array</button>
        </div>
      </section>
    );
  if (!analysis.valid) {
    const errors = analysis.problems.filter((problem) => problem.severity === "error");
    const line = (offset: number) => analysis.text.slice(0, offset).split("\n").length;
    return (
      <section className="pane tree-pane message" aria-label="Tree">
        <TriangleAlert size={26} aria-hidden />
        <h2>The tree needs valid JSON</h2>
        <p>Fix {errors.length === 1 ? "this problem" : "these problems"} in the text and the tree comes back.</p>
        <ul>
          {errors.slice(0, 5).map((error, index) => (
            <li key={index}>
              <button className="link" onClick={() => workspace.goTo(error.from)}>
                Line {line(error.from)}: {error.message}
              </button>
            </li>
          ))}
        </ul>
        {errors.length > 5 && <p>and {errors.length - 5} more</p>}
      </section>
    );
  }
  return <TreeView tab={tab} analysis={analysis} />;
}

function Welcome() {
  const workspace = useWorkspace();
  return (
    <section className="welcome">
      <Braces size={44} aria-hidden />
      <h1>Open a JSON file</h1>
      <p>Browse it as a tree, edit it as text, or use both side by side. You can also drop files here.</p>
      <div className="actions">
        <button className="button primary large" onClick={() => void native.openFiles()}>
          <FolderOpen size={17} /> Open files
        </button>
        <button className="button large" onClick={() => workspace.newFile()}>
          <FilePlus2 size={17} /> New file
        </button>
      </div>
      <p className="version">{workspace.version && `Version ${workspace.version}`}</p>
    </section>
  );
}

function StatusBar({ tab }: { tab: Tab }) {
  const workspace = useWorkspace();
  const { analysis, checking, cursor } = workspace;
  const errors = analysis?.problems.filter((problem) => problem.severity === "error") ?? [];
  const warnings = analysis?.problems.filter((problem) => problem.severity === "warning") ?? [];
  const problem = errors[0] ?? warnings[0];
  const at = analysis?.valid && analysis.root ? locate(analysis.root, tab.selected) : null;
  const path = at && formatPath(at.path);
  return (
    <footer className="status">
      {checking ? (
        <span>Checking…</span>
      ) : problem ? (
        <button
          className={`link ${problem.severity}`}
          title="Go to the problem"
          onClick={() => workspace.goTo(problem.from)}
        >
          {errors.length ? <CircleAlert size={14} /> : <TriangleAlert size={14} />}
          {problem.message}
          {errors.length + warnings.length > 1 && ` (+${errors.length + warnings.length - 1} more)`}
        </button>
      ) : (
        <span className="valid">
          <CircleCheck size={14} /> Valid JSON
        </span>
      )}
      {path && (
        <button className="link path mono" title={`${path}\nClick to copy this path`} onClick={() => void workspace.copy(path, "path")}>
          {path}
        </button>
      )}
      <span className="spacer" />
      {workspace.view !== "tree" && (
        <span>
          Ln {cursor.line}, Col {cursor.column}
        </span>
      )}
      <label>
        Indent
        <select value={tab.indent} onChange={(event) => workspace.setIndent(event.target.value)}>
          {![`  `, `    `, `\t`].includes(tab.indent) && (
            <option value={tab.indent}>{tab.indent.length} spaces</option>
          )}
          <option value="  ">2 spaces</option>
          <option value="    ">4 spaces</option>
          <option value={"\t"}>Tabs</option>
        </select>
      </label>
      <span title={tab.mixedEol ? "This file mixes line endings. Saving makes them all the same." : "Line endings"}>
        {tab.eol.toUpperCase()}
        {tab.mixedEol && " (mixed)"}
      </span>
      <span title="Text encoding">{ENCODINGS[tab.encoding]}</span>
    </footer>
  );
}
