// The document text is the only source of truth. The tree is a view of it, and
// every tree edit is expressed as small text replacements. Nothing is ever
// round-tripped through JSON.parse/stringify, so large integers, number
// spelling (1.0, 1e5), key order, duplicate keys, comments and formatting that
// the user did not touch are preserved exactly.
import {
  createScanner,
  format as jsoncFormat,
  parseTree,
  type Node,
  type ParseError,
} from "jsonc-parser";

export type JsonNode = Node;
export type JsonType =
  | "string"
  | "number"
  | "boolean"
  | "null"
  | "object"
  | "array";

export interface Edit {
  from: number;
  to: number;
  insert: string;
}

export interface Problem {
  from: number;
  to: number;
  message: string;
  severity: "error" | "warning";
}

export interface Analysis {
  text: string;
  root: JsonNode | null;
  /** Errors first, then warnings. */
  problems: Problem[];
  valid: boolean;
  hasComments: boolean;
}

// Values of jsonc-parser's SyntaxKind (an ambient const enum, so not importable).
const COMMA = 5;
const CLOSE_BRACE = 2;
const CLOSE_BRACKET = 4;
const LINE_COMMENT = 12;
const BLOCK_COMMENT = 13;
const LINE_BREAK = 14;
const TRIVIA = 15;
const EOF = 17;

const ERROR_MESSAGES: Record<number, string> = {
  1: "Unexpected symbol",
  2: "This number is not valid JSON",
  3: "Expected a property name in double quotes",
  4: "Expected a value",
  5: "Expected a colon after the property name",
  6: "Expected a comma",
  7: "Expected a closing brace }",
  8: "Expected a closing bracket ]",
  9: "Unexpected content after the end of the document",
  11: "This comment is never closed",
  12: "This text is missing its closing quote",
  13: "This number is incomplete",
  14: "Invalid Unicode escape",
  15: "Invalid escape character",
  16: "Control characters must be escaped inside text",
};

const MAX_PROBLEMS = 200;

/* ------------------------------------------------------------------ parsing */

export function analyse(text: string): Analysis {
  const result: Analysis = {
    text,
    root: null,
    problems: [],
    valid: false,
    hasComments: false,
  };
  if (!text.trim()) {
    result.problems.push({
      from: 0,
      to: 0,
      message: "The document is empty",
      severity: "error",
    });
    return result;
  }
  const errors: ParseError[] = [];
  try {
    result.root =
      parseTree(text, errors, {
        allowTrailingComma: true,
        disallowComments: false,
      }) ?? null;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    result.problems.push({
      from: 0,
      to: 0,
      message: "This document is nested too deeply to check",
      severity: "error",
    });
    return result;
  }
  result.problems = errors.slice(0, MAX_PROBLEMS).map((error) => ({
    from: error.offset,
    to: Math.min(text.length, error.offset + Math.max(1, error.length)),
    message: ERROR_MESSAGES[error.error] ?? "Invalid JSON",
    severity: "error",
  }));
  if (errors.length || !result.root) return result;

  const strictError = strictParseError(text);
  if (strictError) {
    const extension = findExtension(text);
    result.hasComments = extension.comment !== null;
    const at = extension.comment ?? extension.trailingComma;
    if (at === null) {
      result.problems.push({
        from: 0,
        to: 0,
        message: `Invalid JSON: ${strictError}`,
        severity: "error",
      });
      return result;
    }
    result.problems.push({
      from: at,
      to: at + 1,
      message:
        extension.comment !== null
          ? "Contains comments, which strict JSON parsers reject"
          : "Contains a trailing comma, which strict JSON parsers reject",
      severity: "warning",
    });
  }
  result.valid = true;
  result.problems.push(...duplicateKeys(result.root));
  return result;
}

function strictParseError(text: string): string | null {
  try {
    JSON.parse(text);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** Finds the first comment and trailing comma: the JSONC features we accept. */
function findExtension(text: string) {
  const scanner = createScanner(text, false);
  let comment: number | null = null;
  let trailingComma: number | null = null;
  let comma: number | null = null;
  for (let kind = scanner.scan() as number; kind !== EOF; kind = scanner.scan()) {
    if (kind === LINE_COMMENT || kind === BLOCK_COMMENT)
      comment ??= scanner.getTokenOffset();
    else if (kind === COMMA) comma = scanner.getTokenOffset();
    else if (kind !== TRIVIA && kind !== LINE_BREAK) {
      if (comma !== null && (kind === CLOSE_BRACE || kind === CLOSE_BRACKET))
        trailingComma ??= comma;
      comma = null;
    }
  }
  return { comment, trailingComma };
}

function duplicateKeys(root: JsonNode): Problem[] {
  const problems: Problem[] = [];
  const stack = [root];
  while (stack.length && problems.length < MAX_PROBLEMS) {
    const node = stack.pop()!;
    if (node.type === "object") {
      const seen = new Set<string>();
      for (const property of node.children ?? []) {
        const key = property.children![0];
        if (seen.has(key.value))
          problems.push({
            from: key.offset,
            to: key.offset + key.length,
            message: `Duplicate key ${JSON.stringify(key.value)}. Most parsers keep only the last one`,
            severity: "warning",
          });
        seen.add(key.value);
        const value = property.children![1];
        if (value.children?.length) stack.push(value);
      }
    } else
      for (const child of node.children ?? [])
        if (child.children?.length) stack.push(child);
  }
  return problems.sort((a, b) => a.from - b.from);
}

/* --------------------------------------------------------------- addressing */

// A node id is a JSON Pointer (RFC 6901). The second and later occurrences of a
// duplicated key get a "~2", "~3"... suffix, which cannot occur in a pointer.
const escapeSegment = (key: string) =>
  key.replace(/~/g, "~0").replace(/\//g, "~1");

export interface Child {
  id: string;
  key: string | number;
  /** The value node. */
  node: JsonNode;
  /** The property node for object members, otherwise the value node. */
  slot: JsonNode;
}

export function childrenOf(container: JsonNode, id: string): Child[] {
  const slots = container.children ?? [];
  if (container.type === "array")
    return slots.map((node, index) => ({
      id: `${id}/${index}`,
      key: index,
      node,
      slot: node,
    }));
  if (container.type !== "object") return [];
  const counts = new Map<string, number>();
  return slots.map((slot) => {
    const key = slot.children![0].value as string;
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    const suffix = count > 1 ? `~${count}` : "";
    return {
      id: `${id}/${escapeSegment(key)}${suffix}`,
      key,
      node: slot.children![1],
      slot,
    };
  });
}

export interface Located {
  id: string;
  node: JsonNode;
  slot: JsonNode;
  key: string | number | null;
  index: number;
  parent: JsonNode | null;
  parentId: string | null;
  path: (string | number)[];
}

export function locate(root: JsonNode, id: string): Located | null {
  let current: Located = {
    id: "",
    node: root,
    slot: root,
    key: null,
    index: 0,
    parent: null,
    parentId: null,
    path: [],
  };
  if (id === "") return current;
  for (const segment of id.slice(1).split("/")) {
    const nextId = `${current.id}/${segment}`;
    let index: number;
    let child: Child | undefined;
    if (current.node.type === "array") {
      index = Number(segment);
      const node = current.node.children?.[index];
      child = node && { id: nextId, key: index, node, slot: node };
    } else {
      const children = childrenOf(current.node, current.id);
      index = children.findIndex((item) => item.id === nextId);
      child = children[index];
    }
    if (!child) return null;
    current = {
      ...child,
      index,
      parent: current.node,
      parentId: current.id,
      path: [...current.path, child.key],
    };
  }
  return current;
}

/** The ids of every container around a node, outermost first. */
export function ancestorIds(id: string): string[] {
  if (id === "") return [];
  const ids = [""];
  for (let i = id.indexOf("/", 1); i !== -1; i = id.indexOf("/", i + 1))
    ids.push(id.slice(0, i));
  return ids;
}

export function idAtOffset(root: JsonNode, offset: number): string {
  let id = "";
  let node = root;
  for (;;) {
    const slots = node.type === "property" ? [] : (node.children ?? []);
    let low = 0;
    let high = slots.length - 1;
    let found = -1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const slot = slots[middle];
      if (offset < slot.offset) high = middle - 1;
      else if (offset > slot.offset + slot.length) low = middle + 1;
      else {
        found = middle;
        break;
      }
    }
    if (found === -1) return id;
    if (node.type === "array") {
      id = `${id}/${found}`;
      node = slots[found];
    } else {
      const child = childrenOf(node, id)[found];
      id = child.id;
      node = child.node;
    }
  }
}

export function formatPath(path: (string | number)[]): string {
  return path.reduce<string>(
    (result, key) =>
      typeof key === "number"
        ? `${result}[${key}]`
        : /^[A-Za-z_$][\w$]*$/.test(key)
          ? `${result}.${key}`
          : `${result}[${JSON.stringify(key)}]`,
    "$",
  );
}

/* --------------------------------------------------------------------- rows */

export interface Row {
  id: string;
  key: string | number | null;
  node: JsonNode;
  depth: number;
  index: number;
  siblings: number;
}

export const isContainer = (node: JsonNode) =>
  node.type === "object" || node.type === "array";

export function visibleRows(
  root: JsonNode,
  expanded: ReadonlySet<string>,
): Row[] {
  const rows: Row[] = [];
  const visit = (row: Row) => {
    rows.push(row);
    if (!isContainer(row.node) || !expanded.has(row.id)) return;
    const children = childrenOf(row.node, row.id);
    children.forEach((child, index) =>
      visit({
        id: child.id,
        key: child.key,
        node: child.node,
        depth: row.depth + 1,
        index,
        siblings: children.length,
      }),
    );
  };
  visit({ id: "", key: null, node: root, depth: 0, index: 0, siblings: 1 });
  return rows;
}

/** Opens containers breadth-first until the tree would exceed `budget` rows. */
export function initialExpansion(root: JsonNode, budget = 120): Set<string> {
  const expanded = new Set<string>([""]);
  let rows = 1 + (root.children?.length ?? 0);
  let level = isContainer(root) && rows <= budget ? childrenOf(root, "") : [];
  while (level.length) {
    const next: Child[] = [];
    for (const child of level) {
      const count = isContainer(child.node)
        ? (child.node.children?.length ?? 0)
        : 0;
      if (!count || rows + count > budget) continue;
      rows += count;
      expanded.add(child.id);
      next.push(...childrenOf(child.node, child.id));
    }
    level = next;
  }
  return expanded;
}

export function allContainerIds(root: JsonNode, limit: number): Set<string> {
  const ids = new Set<string>([""]);
  const stack: Child[] = [{ id: "", key: 0, node: root, slot: root }];
  let rows = 1;
  while (stack.length) {
    const { node, id } = stack.pop()!;
    const count = node.children?.length ?? 0;
    if (rows + count > limit) continue;
    rows += count;
    ids.add(id);
    for (const child of childrenOf(node, id))
      if (isContainer(child.node)) stack.push(child);
  }
  return ids;
}

/** Case-insensitive search over keys and scalar values, in document order. */
export function search(
  { root, text }: Analysis,
  query: string,
  limit = 5000,
): string[] {
  const needle = query.toLowerCase();
  const found: string[] = [];
  if (!root || !needle) return found;
  const visit = (id: string, key: string | number | null, node: JsonNode) => {
    if (found.length >= limit) return;
    if (
      (typeof key === "string" && key.toLowerCase().includes(needle)) ||
      (!isContainer(node) &&
        displayValue(node, text).toLowerCase().includes(needle))
    )
      found.push(id);
    if (node.children?.length)
      for (const child of childrenOf(node, id))
        visit(child.id, child.key, child.node);
  };
  visit("", null, root);
  return found;
}

export const rawText = (node: JsonNode, text: string) =>
  text.slice(node.offset, node.offset + node.length);

/** Strings without quotes; other scalars exactly as written in the file. */
export const displayValue = (node: JsonNode, text: string): string =>
  node.type === "string" ? (node.value as string) : rawText(node, text);

/* ------------------------------------------------------------------- values */

export const isJsonNumber = (value: string) =>
  /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(value);

/** Builds JSON source for a value entered by the user, or explains the problem. */
export function valueSource(
  type: JsonType,
  input: string,
): { source: string } | { error: string } {
  switch (type) {
    case "string":
      return { source: JSON.stringify(input) };
    case "number":
      return isJsonNumber(input.trim())
        ? { source: input.trim() }
        : { error: "Enter a number such as 42, -1.5 or 6.02e23." };
    case "boolean":
      return { source: input === "true" ? "true" : "false" };
    case "null":
      return { source: "null" };
    case "object":
      return { source: "{}" };
    case "array":
      return { source: "[]" };
  }
}

/* -------------------------------------------------------------------- edits */

const isSpace = (char: string | undefined) => char === " " || char === "\t";
const isWhitespace = (char: string | undefined) =>
  isSpace(char) || char === "\n" || char === "\r";

/** End of the comment starting at `pos`, or null when there is none. */
function commentEnd(text: string, pos: number): number | null {
  if (text[pos] !== "/") return null;
  const end = text[pos + 1] === "/" ? text.indexOf("\n", pos) : -1;
  if (text[pos + 1] === "/") return end === -1 ? text.length : end;
  if (text[pos + 1] !== "*") return null;
  const close = text.indexOf("*/", pos + 2);
  return close === -1 ? text.length : close + 2;
}

function skipTrivia(text: string, pos: number): number {
  for (;;) {
    while (isWhitespace(text[pos])) pos++;
    const end = commentEnd(text, pos);
    if (end === null) return pos;
    pos = end;
  }
}

/** Moves past comments that finish the current line, if there are any. */
function afterLineComments(text: string, pos: number): number {
  let end = pos;
  let cursor = pos;
  for (;;) {
    while (isSpace(text[cursor])) cursor++;
    if (cursor >= text.length || text[cursor] === "\n") return end;
    const next = commentEnd(text, cursor);
    if (next === null) return pos;
    end = cursor = next;
  }
}

/** True when `pos` directly follows a // comment, so a newline is required. */
function followsLineComment(text: string, from: number, pos: number): boolean {
  let cursor = from;
  while (cursor < pos) {
    while (cursor < pos && isWhitespace(text[cursor])) cursor++;
    const end = commentEnd(text, cursor);
    if (end === null) return false;
    if (end >= pos) return text[cursor + 1] === "/";
    cursor = end;
  }
  return false;
}

const endOf = (node: JsonNode) => node.offset + node.length;

function lineIndent(text: string, offset: number): string {
  const start = text.lastIndexOf("\n", offset - 1) + 1;
  return /^[ \t]*/.exec(text.slice(start, offset))![0];
}

export function detectIndent(text: string): string {
  const match = /\n([ \t]+)\S/.exec(text.slice(0, 100_000));
  if (!match) return "  ";
  return match[1][0] === "\t" ? "\t" : " ".repeat(Math.min(8, match[1].length));
}

/** `"key": value`, matching the colon spacing already used in the object. */
export function propertySource(
  text: string,
  object: JsonNode,
  key: string,
  source: string,
): string {
  const first = object.children?.[0];
  let separator = text.includes("\n") || text.trim().length <= 2 ? ": " : ":";
  if (first) {
    const existing = text.slice(
      endOf(first.children![0]),
      first.children![1].offset,
    );
    if (/^[ \t]*:[ \t]*$/.test(existing)) separator = existing;
  }
  return JSON.stringify(key) + separator + source;
}

export function insertChild(
  text: string,
  container: JsonNode,
  index: number,
  source: string,
  indent: string,
): Edit[] {
  const open = container.offset + 1;
  const close = endOf(container) - 1;
  const slots = container.children ?? [];
  const outer = lineIndent(text, container.offset);

  if (!slots.length) {
    const inner = text.slice(open, close);
    if (inner.trim()) {
      // Only comments inside: keep them and add the child on its own line.
      const at = open + inner.trimEnd().length;
      return [
        { from: at, to: close, insert: `\n${outer}${indent}${source}\n${outer}` },
      ];
    }
    const inline = !text.includes("\n") && container.parent !== undefined;
    return [
      {
        from: open,
        to: close,
        insert: inline ? source : `\n${outer}${indent}${source}\n${outer}`,
      },
    ];
  }

  const multiline = text.slice(open, slots[0].offset).includes("\n");
  const before = text.slice(
    text.lastIndexOf("\n", slots[0].offset - 1) + 1,
    slots[0].offset,
  );
  const childIndent = multiline && !before.trim() ? before : outer + indent;
  let separator = `\n${childIndent}`;
  if (!multiline) {
    const comma = slots[1] && skipTrivia(text, endOf(slots[0]));
    const gap = slots[1] ? text.slice(comma! + 1, slots[1].offset) : " ";
    separator = /^[ \t]*$/.test(gap) ? gap : " ";
    if (!slots[1] && !text.includes("\n") && !/[:,] /.test(text)) separator = "";
  }

  if (index < slots.length) {
    const at = slots[index].offset;
    return [{ from: at, to: at, insert: `${source},${separator}` }];
  }

  const end = endOf(slots[slots.length - 1]);
  const comma = skipTrivia(text, end);
  const trailing = text[comma] === ",";
  const tail = afterLineComments(text, trailing ? comma + 1 : end);
  const hasComment = tail !== (trailing ? comma + 1 : end);
  const gap = hasComment && !multiline ? `\n${childIndent}` : separator;
  if (trailing) return [{ from: tail, to: tail, insert: `${gap}${source},` }];
  if (!hasComment) return [{ from: end, to: end, insert: `,${gap}${source}` }];
  return [
    { from: end, to: end, insert: "," },
    { from: tail, to: tail, insert: gap + source },
  ];
}

export function removeChild(
  text: string,
  container: JsonNode,
  index: number,
): Edit[] {
  const slots = container.children!;
  const slot = slots[index];
  const end = endOf(slot);
  const next = skipTrivia(text, end);
  const hasComma = text[next] === ",";
  const open = container.offset + 1;
  const close = endOf(container) - 1;

  if (slots.length === 1) {
    const to = hasComma ? next + 1 : end;
    const rest = text.slice(open, slot.offset) + text.slice(to, close);
    return rest.trim()
      ? [{ from: slot.offset, to, insert: "" }]
      : [{ from: open, to: close, insert: "" }];
  }

  if (index < slots.length - 1) {
    let to = afterLineComments(text, next + 1);
    while (isWhitespace(text[to])) to++;
    return [{ from: slot.offset, to, insert: "" }];
  }

  // Last child: also drop the comma before it, unless one trails it.
  const comma = skipTrivia(text, endOf(slots[index - 1]));
  const to = afterLineComments(text, hasComma ? next + 1 : end);
  let from = slot.offset;
  while (from > comma + 1 && isWhitespace(text[from - 1])) from--;
  if (followsLineComment(text, comma + 1, from) && text[to] !== "\n")
    from = slot.offset;
  const removal = { from, to, insert: "" };
  return hasComma
    ? [removal]
    : [{ from: comma, to: comma + 1, insert: "" }, removal];
}

/** Swaps a child with its next sibling. */
export function swapWithNext(
  text: string,
  container: JsonNode,
  index: number,
): Edit[] {
  const first = container.children![index];
  const second = container.children![index + 1];
  return [
    { from: first.offset, to: endOf(first), insert: rawText(second, text) },
    { from: second.offset, to: endOf(second), insert: rawText(first, text) },
  ];
}

export function replaceNode(node: JsonNode, source: string): Edit[] {
  return [{ from: node.offset, to: endOf(node), insert: source }];
}

/** Reorders properties by key. Gaps between properties stay where they are. */
export function sortKeys(text: string, object: JsonNode): Edit[] {
  const slots = object.children ?? [];
  const key = (slot: JsonNode) => slot.children![0].value as string;
  const sorted = [...slots].sort((a, b) =>
    key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0,
  );
  return slots.flatMap((slot, index) =>
    slot === sorted[index] ? [] : replaceNode(slot, rawText(sorted[index], text)),
  );
}

export function applyEdits(text: string, edits: Edit[]): string {
  const parts: string[] = [];
  let position = 0;
  for (const edit of [...edits].sort((a, b) => a.from - b.from)) {
    parts.push(text.slice(position, edit.from), edit.insert);
    position = edit.to;
  }
  parts.push(text.slice(position));
  return parts.join("");
}

/* --------------------------------------------------------------- formatting */

export function formatJson(text: string, indent: string): string {
  const edits = jsoncFormat(text, undefined, {
    insertSpaces: indent !== "\t",
    tabSize: indent === "\t" ? 1 : indent.length,
    eol: "\n",
    insertFinalNewline: text.endsWith("\n"),
  });
  return applyEdits(
    text,
    edits.map(({ offset, length, content }) => ({
      from: offset,
      to: offset + length,
      insert: content,
    })),
  );
}

/** Removes whitespace, comments and trailing commas. Values are untouched. */
export function minifyJson(text: string): string {
  const scanner = createScanner(text, true);
  const parts: string[] = [];
  let comma = false;
  for (let kind = scanner.scan() as number; kind !== EOF; kind = scanner.scan()) {
    if (kind === COMMA) {
      comma = true;
      continue;
    }
    if (comma && kind !== CLOSE_BRACE && kind !== CLOSE_BRACKET) parts.push(",");
    comma = false;
    const start = scanner.getTokenOffset();
    parts.push(text.slice(start, start + scanner.getTokenLength()));
  }
  return parts.join("");
}
