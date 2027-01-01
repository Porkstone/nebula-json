import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ChevronUp,
  Plus,
  Search,
  X,
} from "lucide-react";
import {
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import { EntryDialog, type DialogRequest } from "./EntryDialog";
import {
  displayValue,
  formatPath,
  isContainer,
  isJsonNumber,
  locate,
  rawText,
  search,
  visibleRows,
  type Analysis,
  type Row,
} from "./json";
import { native } from "./native";
import { workspace, type Tab } from "./workspace";

const ROW_HEIGHT = 28;
const OVERSCAN = 12;
const LONG_TEXT = 200;
const MOD = native.platform === "darwin" ? "⌘" : "Ctrl+";
const ALT = native.platform === "darwin" ? "⌥" : "Alt+";

type Editing = { id: string; part: "key" | "value" } | null;
type MenuState = { id: string; x: number; y: number } | null;

const rowId = (id: string) => `row-${id}`;
const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString()} ${count === 1 ? one : many}`;

export function TreeView({ tab, analysis }: { tab: Tab; analysis: Analysis }) {
  const root = analysis.root!;
  const readOnly = !analysis.valid;
  const expanded = tab.expanded!;
  const rows = useMemo(() => visibleRows(root, expanded), [root, expanded]);
  const scroller = useRef<HTMLDivElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const [viewport, setViewport] = useState({ top: 0, height: 600 });
  const [editing, setEditing] = useState<Editing>(null);
  const [dialog, setDialog] = useState<DialogRequest | null>(null);
  const [menu, setMenu] = useState<MenuState>(null);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const matches = useMemo(() => search(analysis, deferredQuery), [analysis, deferredQuery]);
  const matchSet = useMemo(() => new Set(matches), [matches]);
  const selectedIndex = rows.findIndex((row) => row.id === tab.selected);

  useLayoutEffect(() => {
    const element = scroller.current!;
    const observer = new ResizeObserver(() =>
      setViewport({ top: element.scrollTop, height: element.clientHeight }),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Keep the selected row on screen when it changes, from here or the editor.
  useLayoutEffect(() => {
    const element = scroller.current!;
    if (selectedIndex < 0) return;
    const top = selectedIndex * ROW_HEIGHT;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + ROW_HEIGHT > element.scrollTop + element.clientHeight)
      element.scrollTop = top + ROW_HEIGHT - element.clientHeight;
  }, [tab.key, tab.selected, selectedIndex]);

  useEffect(() => {
    if (!workspace.findRequest) return;
    searchBox.current?.focus();
    searchBox.current?.select();
  }, [workspace.findRequest]);

  const focusTree = () => scroller.current?.focus({ preventScroll: true });
  const stopEditing = () => {
    setEditing(null);
    focusTree();
  };

  const goToMatch = (by: 1 | -1) => {
    if (!matches.length) return;
    const current = matches.indexOf(tab.selected);
    const next =
      current === -1 ? (by === 1 ? 0 : matches.length - 1) : current + by;
    workspace.select(matches[(next + matches.length) % matches.length]);
  };

  const editValue = (row: Row) => {
    if (readOnly) return;
    workspace.select(row.id);
    const text = displayValue(row.node, analysis.text);
    const simple =
      row.node.type === "number" ||
      row.node.type === "boolean" ||
      (row.node.type === "string" && text.length <= LONG_TEXT && !/[\n\r]/.test(text));
    if (simple) setEditing({ id: row.id, part: "value" });
    else setDialog({ mode: "edit", id: row.id });
  };
  const editKey = (row: Row) => {
    if (readOnly || typeof row.key !== "string") return;
    workspace.select(row.id);
    setEditing({ id: row.id, part: "key" });
  };
  const addTo = (row: Row) => {
    if (readOnly) return;
    if (isContainer(row.node))
      return setDialog({ mode: "add", containerId: row.id, index: null });
    const at = locate(root, row.id)!;
    if (at.parent) setDialog({ mode: "add", containerId: at.parentId!, index: at.index + 1 });
  };
  const copyValue = (row: Row) =>
    void workspace.copy(displayValue(row.node, analysis.text), "value");

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target !== scroller.current) return;
    const row = rows[selectedIndex];
    if (!row) return;
    const open = isContainer(row.node) && expanded.has(row.id);
    const to = (index: number) => rows[index] && workspace.select(rows[index].id);
    const page = Math.max(1, Math.floor(viewport.height / ROW_HEIGHT) - 1);
    const modifier = event.ctrlKey || event.metaKey;
    const actions: Record<string, () => void> = event.altKey
      ? {
          ArrowUp: () => workspace.move(row.id, -1),
          ArrowDown: () => workspace.move(row.id, 1),
        }
      : modifier
        ? { d: () => workspace.duplicate(row.id) }
        : {
            ArrowUp: () => to(selectedIndex - 1),
            ArrowDown: () => to(selectedIndex + 1),
            PageUp: () => to(Math.max(0, selectedIndex - page)),
            PageDown: () => to(Math.min(rows.length - 1, selectedIndex + page)),
            Home: () => to(0),
            End: () => to(rows.length - 1),
            ArrowRight: () => {
              if (open) {
                if (rows[selectedIndex + 1]?.depth > row.depth) to(selectedIndex + 1);
              } else if (isContainer(row.node)) workspace.toggle(row.id, true);
            },
            ArrowLeft: () => {
              if (open) workspace.toggle(row.id, false);
              else if (row.id) workspace.select(row.id.slice(0, row.id.lastIndexOf("/")));
            },
            " ": () => isContainer(row.node) && workspace.toggle(row.id),
            Enter: () => (isContainer(row.node) ? workspace.toggle(row.id) : editValue(row)),
            F2: () => editKey(row),
            Insert: () => addTo(row),
            Delete: () => !readOnly && workspace.remove(row.id),
            Backspace: () => !readOnly && workspace.remove(row.id),
            ContextMenu: () => openMenuAtRow(row),
          };
    if (event.shiftKey && event.key === "F10") actions.F10 = () => openMenuAtRow(row);
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };

  const openMenuAtRow = (row: Row) => {
    const box = document.getElementById(rowId(row.id))?.getBoundingClientRect();
    if (box) setMenu({ id: row.id, x: box.left + 60, y: box.bottom });
  };

  const onCopy = (event: ClipboardEvent) => {
    const row = rows[selectedIndex];
    if (event.target !== scroller.current || !row) return;
    event.preventDefault();
    copyValue(row);
  };

  const first = Math.max(0, Math.floor(viewport.top / ROW_HEIGHT) - OVERSCAN);
  const last = Math.ceil((viewport.top + viewport.height) / ROW_HEIGHT) + OVERSCAN;
  const position = matches.indexOf(tab.selected);

  return (
    <section className="pane tree-pane" aria-label="Tree">
      <div className="pane-bar">
        <div className="search" role="search">
          <Search size={14} aria-hidden />
          <input
            ref={searchBox}
            type="text"
            placeholder="Find a key or value"
            aria-label="Find a key or value"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") goToMatch(event.shiftKey ? -1 : 1);
              if (event.key === "Escape") {
                setQuery("");
                focusTree();
              }
            }}
          />
          {query && (
            <>
              <span className="count" role="status">
                {matches.length
                  ? `${position + 1 ? `${position + 1} of ` : ""}${matches.length >= 5000 ? "5,000+" : matches.length.toLocaleString()}`
                  : "No matches"}
              </span>
              <button className="icon" title="Previous match (Shift+Enter)" aria-label="Previous match" onClick={() => goToMatch(-1)}>
                <ChevronUp size={14} />
              </button>
              <button className="icon" title="Next match (Enter)" aria-label="Next match" onClick={() => goToMatch(1)}>
                <ChevronDown size={14} />
              </button>
              <button className="icon" title="Clear (Esc)" aria-label="Clear search" onClick={() => setQuery("")}>
                <X size={14} />
              </button>
            </>
          )}
        </div>
        <button className="icon" title="Expand all" aria-label="Expand all" onClick={() => workspace.expandAll()}>
          <ChevronsUpDown size={16} />
        </button>
        <button className="icon" title="Collapse all" aria-label="Collapse all" onClick={() => workspace.collapseAll()}>
          <ChevronsDownUp size={16} />
        </button>
      </div>
      <div
        ref={scroller}
        className="tree"
        role="tree"
        tabIndex={0}
        aria-label="JSON tree"
        aria-readonly={readOnly}
        aria-activedescendant={selectedIndex >= 0 ? rowId(tab.selected) : undefined}
        onScroll={(event) =>
          setViewport({
            top: event.currentTarget.scrollTop,
            height: event.currentTarget.clientHeight,
          })
        }
        onKeyDown={onKeyDown}
        onCopy={onCopy}
      >
        <div role="presentation" style={{ height: rows.length * ROW_HEIGHT, position: "relative" }}>
          {rows.slice(first, last).map((row, offset) => {
            const container = isContainer(row.node);
            const open = container && expanded.has(row.id);
            const selected = row.id === tab.selected;
            const count = row.node.children?.length ?? 0;
            return (
              <div
                key={row.id}
                id={rowId(row.id)}
                role="treeitem"
                aria-level={row.depth + 1}
                aria-posinset={row.index + 1}
                aria-setsize={row.siblings}
                aria-selected={selected}
                aria-expanded={container ? open : undefined}
                className={`row${selected ? " selected" : ""}${matchSet.has(row.id) ? " match" : ""}`}
                style={{
                  top: (first + offset) * ROW_HEIGHT,
                  height: ROW_HEIGHT,
                  paddingLeft: 8 + Math.min(row.depth, 40) * 18,
                }}
                onMouseDown={(event) => {
                  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
                  workspace.select(row.id);
                }}
                onContextMenu={(event) => {
                  event.preventDefault();
                  workspace.select(row.id);
                  setMenu({ id: row.id, x: event.clientX, y: event.clientY });
                }}
              >
                {container ? (
                  <button
                    className="twisty"
                    tabIndex={-1}
                    aria-label={open ? "Collapse" : "Expand"}
                    onClick={() => {
                      workspace.toggle(row.id);
                      focusTree();
                    }}
                  >
                    {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </button>
                ) : (
                  <span className="twisty" />
                )}
                {editing?.id === row.id && editing.part === "key" ? (
                  <InlineInput
                    label="Key"
                    initial={row.key as string}
                    check={(value) =>
                      workspace.keyProblem(row.id.slice(0, row.id.lastIndexOf("/")), value, row.id)
                    }
                    onCommit={(value) => workspace.rename(row.id, value)}
                    onDone={stopEditing}
                  />
                ) : (
                  row.key !== null && (
                    <span
                      className={typeof row.key === "number" ? "index" : "key"}
                      onDoubleClick={() => editKey(row)}
                    >
                      {row.key === "" ? '""' : row.key}
                    </span>
                  )
                )}
                {row.key !== null && <span className="colon">:</span>}
                {container ? (
                  <span
                    className="summary"
                    onDoubleClick={() => workspace.toggle(row.id)}
                  >
                    {row.node.type === "object"
                      ? `{ ${plural(count, "key", "keys")} }`
                      : `[ ${plural(count, "item", "items")} ]`}
                  </span>
                ) : editing?.id === row.id && editing.part === "value" ? (
                  <ValueEditor row={row} text={analysis.text} onDone={stopEditing} />
                ) : (
                  <span
                    className={`value ${row.node.type}`}
                    onDoubleClick={() => editValue(row)}
                  >
                    {row.node.type === "string"
                      ? `"${displayValue(row.node, analysis.text).slice(0, 500)}"`
                      : rawText(row.node, analysis.text)}
                  </span>
                )}
                {selected && !readOnly && !editing && (
                  <button
                    className="icon row-add"
                    tabIndex={-1}
                    title={container ? "Add inside (Insert)" : "Add after (Insert)"}
                    aria-label={container ? "Add inside" : "Add after"}
                    hidden={!container && row.key === null}
                    onClick={() => addTo(row)}
                  >
                    <Plus size={14} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {menu && (
        <RowMenu
          menu={menu}
          analysis={analysis}
          readOnly={readOnly}
          onClose={() => {
            setMenu(null);
            focusTree();
          }}
          actions={{ addTo, copyValue, editKey, editValue, editDialog: (id) => setDialog({ mode: "edit", id }) }}
        />
      )}
      {dialog && (
        <EntryDialog
          request={dialog}
          onClose={() => {
            setDialog(null);
            requestAnimationFrame(focusTree);
          }}
        />
      )}
    </section>
  );
}

function ValueEditor({ row, text, onDone }: { row: Row; text: string; onDone(): void }) {
  const { type } = row.node;
  if (type === "boolean")
    return (
      <select
        autoFocus
        className="inline-edit mono"
        aria-label="Value"
        defaultValue={rawText(row.node, text)}
        onChange={(event) => {
          workspace.setValue(row.id, event.target.value);
          onDone();
        }}
        onBlur={onDone}
        onKeyDown={(event) => {
          if (event.key === "Escape" || event.key === "Enter") {
            event.preventDefault();
            onDone();
          }
        }}
      >
        <option>true</option>
        <option>false</option>
      </select>
    );
  const initial = displayValue(row.node, text);
  return (
    <InlineInput
      label="Value"
      initial={initial}
      check={(value) =>
        type === "number" && !isJsonNumber(value.trim())
          ? "Enter a number, or change the type from the right-click menu."
          : null
      }
      onCommit={(value) =>
        workspace.setValue(row.id, type === "number" ? value.trim() : JSON.stringify(value))
      }
      onDone={onDone}
    />
  );
}

function InlineInput(props: {
  label: string;
  initial: string;
  check(value: string): string | null;
  onCommit(value: string): void;
  onDone(): void;
}) {
  const [value, setValue] = useState(props.initial);
  const [error, setError] = useState<string | null>(null);
  const finished = useRef(false);
  const finish = (commit: boolean, leaving = false) => {
    if (finished.current) return;
    const changed = commit && value !== props.initial;
    const problem = changed ? props.check(value) : null;
    if (problem && !leaving) return setError(problem);
    finished.current = true;
    if (problem) workspace.notify(`Change not applied. ${problem}`, "error");
    else if (changed) props.onCommit(value);
    props.onDone();
  };
  return (
    <span className="inline-wrap">
      <input
        autoFocus
        className="inline-edit mono"
        aria-label={props.label}
        aria-invalid={!!error}
        value={value}
        onFocus={(event) => event.target.select()}
        onChange={(event) => {
          setValue(event.target.value);
          setError(null);
        }}
        onBlur={() => finish(true, true)}
        onKeyDown={(event) => {
          if (event.key === "Enter") finish(true);
          if (event.key === "Escape") finish(false);
        }}
      />
      {error && (
        <span className="inline-error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}

function RowMenu({
  menu,
  analysis,
  readOnly,
  onClose,
  actions,
}: {
  menu: NonNullable<MenuState>;
  analysis: Analysis;
  readOnly: boolean;
  onClose(): void;
  actions: {
    addTo(row: Row): void;
    copyValue(row: Row): void;
    editKey(row: Row): void;
    editValue(row: Row): void;
    editDialog(id: string): void;
  };
}) {
  const element = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: menu.x, top: menu.y });
  const at = locate(analysis.root!, menu.id);

  useLayoutEffect(() => {
    const box = element.current!.getBoundingClientRect();
    setPlace({
      left: Math.max(4, Math.min(menu.x, innerWidth - box.width - 4)),
      top: Math.max(4, Math.min(menu.y, innerHeight - box.height - 4)),
    });
    element.current!.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
  }, [menu]);

  if (!at) return null;
  const row: Row = { id: at.id, key: at.key, node: at.node, depth: 0, index: at.index, siblings: 1 };
  const container = isContainer(at.node);
  const siblings = at.parent?.children?.length ?? 1;
  const edit = !readOnly;
  const range = rawText(at.node, analysis.text);
  const items: ([string, string, boolean, () => void] | null)[] = [
    container
      ? ["Add inside…", "Insert", edit, () => actions.addTo(row)]
      : ["Edit value", "Enter", edit, () => actions.editValue(row)],
    ...(!container && at.parent
      ? [["Add after…", "Insert", edit, () => actions.addTo(row)] as [string, string, boolean, () => void]]
      : []),
    ["Change type…", "", edit, () => actions.editDialog(row.id)],
    ["Rename key", "F2", edit && typeof at.key === "string", () => actions.editKey(row)],
    null,
    ["Duplicate", `${MOD}D`, edit && !!at.parent, () => workspace.duplicate(row.id)],
    ["Move up", `${ALT}Up`, edit && at.index > 0, () => workspace.move(row.id, -1)],
    ["Move down", `${ALT}Down`, edit && at.index < siblings - 1, () => workspace.move(row.id, 1)],
    ...(at.node.type === "object"
      ? [[
          "Sort keys",
          "",
          // Comments sit between properties and would end up beside the wrong one.
          edit && !(analysis.hasComments && /\/[/*]/.test(range)),
          () => workspace.sort(row.id),
        ] as [string, string, boolean, () => void]]
      : []),
    null,
    ["Copy value", `${MOD}C`, true, () => actions.copyValue(row)],
    ["Copy path", "", true, () => void workspace.copy(formatPath(at.path), "path")],
    null,
    ["Delete", "Del", edit && !!at.parent, () => workspace.remove(row.id)],
  ];

  const moveFocus = (by: number) => {
    const buttons = [...element.current!.querySelectorAll<HTMLElement>("button:not(:disabled)")];
    const index = buttons.indexOf(document.activeElement as HTMLElement);
    buttons[(index + by + buttons.length) % buttons.length]?.focus();
  };

  return (
    <div className="menu-backdrop" onMouseDown={onClose} onContextMenu={(event) => event.preventDefault()}>
      <div
        ref={element}
        className="menu"
        role="menu"
        style={place}
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "Escape" || event.key === "Tab") onClose();
          else if (event.key === "ArrowDown") moveFocus(1);
          else if (event.key === "ArrowUp") moveFocus(-1);
          else return;
          event.preventDefault();
        }}
      >
        {items.map((item, index) =>
          item ? (
            <button
              key={item[0]}
              role="menuitem"
              disabled={!item[2]}
              onClick={() => {
                onClose();
                item[3]();
              }}
            >
              <span>{item[0]}</span>
              <kbd>{item[1]}</kbd>
            </button>
          ) : (
            <hr key={index} />
          ),
        )}
      </div>
    </div>
  );
}
