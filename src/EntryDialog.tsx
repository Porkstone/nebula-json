import { useEffect, useRef, useState, type FormEvent } from "react";
import { displayValue, isContainer, locate, valueSource, type JsonType } from "./json";
import { workspace } from "./workspace";

export type DialogRequest =
  | { mode: "add"; containerId: string; index: number | null }
  | { mode: "edit"; id: string };

const TYPES: [JsonType, string][] = [
  ["string", "Text"],
  ["number", "Number"],
  ["boolean", "True or false"],
  ["null", "Null"],
  ["object", "Object { }"],
  ["array", "Array [ ]"],
];

/** Adds an entry, or edits a value together with its type. */
export function EntryDialog({ request, onClose }: { request: DialogRequest; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { root, text } = workspace.analysis!;
  const target = locate(root!, request.mode === "add" ? request.containerId : request.id)!;
  const needsKey = request.mode === "add" && target.node.type === "object";
  const initialType: JsonType = request.mode === "add" ? "string" : (target.node.type as JsonType);
  const [key, setKey] = useState("");
  const [type, setType] = useState(initialType);
  const [value, setValue] = useState(
    request.mode === "edit" && !isContainer(target.node) && target.node.type !== "null"
      ? displayValue(target.node, text)
      : "",
  );
  const [error, setError] = useState<{ field: "key" | "value"; text: string } | null>(null);

  useEffect(() => dialog.current!.showModal(), []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (request.mode === "edit" && isContainer(target.node) && type === target.node.type)
      return onClose();
    const clash = needsKey && workspace.keyProblem(target.id, key);
    if (clash) return setError({ field: "key", text: clash });
    const result = valueSource(type, value);
    if ("error" in result) return setError({ field: "value", text: result.error });
    onClose();
    if (request.mode === "add")
      workspace.addChild(request.containerId, request.index, needsKey ? key : null, result.source);
    else if (type !== "string" || initialType !== "string" || value !== target.node.value)
      workspace.setValue(request.id, result.source);
  };

  const title =
    request.mode === "edit" ? "Edit value" : needsKey ? "Add property" : "Add item";
  const replaces =
    request.mode === "edit" &&
    isContainer(target.node) &&
    !!target.node.children?.length &&
    type !== target.node.type;

  return (
    <dialog ref={dialog} className="entry" onClose={onClose} aria-labelledby="entry-title">
      <form onSubmit={submit}>
        <h2 id="entry-title">{title}</h2>
        {needsKey && (
          <label>
            Key
            <input
              autoFocus
              className="mono"
              value={key}
              aria-invalid={error?.field === "key"}
              onChange={(event) => {
                setKey(event.target.value);
                setError(null);
              }}
            />
          </label>
        )}
        <label>
          Type
          <select
            value={type}
            autoFocus={!needsKey && initialType !== "string"}
            onChange={(event) => {
              setType(event.target.value as JsonType);
              setError(null);
            }}
          >
            {TYPES.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {type === "string" && (
          <label>
            Value
            <textarea
              className="mono"
              rows={6}
              autoFocus={!needsKey}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.ctrlKey || event.metaKey))
                  event.currentTarget.form!.requestSubmit();
              }}
            />
          </label>
        )}
        {type === "number" && (
          <label>
            Value
            <input
              className="mono"
              inputMode="decimal"
              value={value}
              aria-invalid={error?.field === "value"}
              onChange={(event) => {
                setValue(event.target.value);
                setError(null);
              }}
            />
          </label>
        )}
        {type === "boolean" && (
          <label>
            Value
            <select
              value={value === "true" ? "true" : "false"}
              onChange={(event) => setValue(event.target.value)}
            >
              <option value="true">true</option>
              <option value="false">false</option>
            </select>
          </label>
        )}
        {replaces && (
          <p className="hint">This replaces everything inside it. You can undo the change.</p>
        )}
        {error && (
          <p className="field-error" role="alert">
            {error.text}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button primary">
            {request.mode === "add" ? "Add" : "Apply"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
