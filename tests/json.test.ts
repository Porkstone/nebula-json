import { describe, expect, it } from "vitest";
import {
  allContainerIds,
  analyse,
  ancestorIds,
  applyEdits,
  childrenOf,
  detectIndent,
  formatJson,
  formatPath,
  idAtOffset,
  initialExpansion,
  insertChild,
  locate,
  minifyJson,
  propertySource,
  removeChild,
  replaceNode,
  search,
  sortKeys,
  swapWithNext,
  valueSource,
  visibleRows,
} from "../src/json";

const at = (text: string, id = "") => locate(analyse(text).root!, id)!;
const insert = (text: string, id: string, index: number, source: string) =>
  applyEdits(text, insertChild(text, at(text, id).node, index, source, "  "));
const remove = (text: string, id: string) => {
  const { parent, index } = at(text, id);
  return applyEdits(text, removeChild(text, parent!, index));
};

describe("analyse", () => {
  it("accepts strict JSON without problems", () => {
    for (const text of ['{"a":[1,2.5e3,true,null,"x"]}', "0", '"x"', "[]"])
      expect(analyse(text)).toMatchObject({ valid: true, problems: [] });
  });
  it.each([
    ["", "empty"],
    ["  \n", "empty"],
    ['{"a":1', "closing brace"],
    ["[1 2]", "comma"],
    ['{"a" 1}', "colon"],
    ["{a:1}", "symbol"],
    ['{"a":"x}', "closing quote"],
    ["[01]", "comma"],
    ["[1.]", "incomplete"],
    ['["\\x"]', "escape"],
    ['["a\tb"]', "Control"],
    ["{} {}", "after the end"],
    ["NaN", "symbol"],
  ])("rejects %j", (text, message) => {
    const result = analyse(text);
    expect(result.valid).toBe(false);
    expect(result.problems.map((p) => p.message).join()).toContain(message);
  });
  it("accepts comments and trailing commas with a warning", () => {
    const comments = analyse('{\n  // note\n  "a": 1\n}');
    expect(comments).toMatchObject({ valid: true, hasComments: true });
    expect(comments.problems[0].severity).toBe("warning");
    const comma = analyse("[1, 2,]");
    expect(comma).toMatchObject({ valid: true, hasComments: false });
    expect(comma.problems[0]).toMatchObject({ from: 5, severity: "warning" });
  });
  it("warns about duplicate keys at any depth", () => {
    const { valid, problems } = analyse('{"x":[{"a":1,"a":2}]}');
    expect(valid).toBe(true);
    expect(problems).toHaveLength(1);
    expect(problems[0].message).toContain('Duplicate key "a"');
  });
  it("reports extreme nesting instead of crashing", () => {
    const text = "[".repeat(200_000) + "]".repeat(200_000);
    expect(analyse(text)).toMatchObject({ valid: false, root: null });
  });
});

describe("addressing", () => {
  const text = '{"a/b":{"~":[10,{"z":1}]},"d":1,"d":2,"d":3}';
  const root = analyse(text).root!;
  it("round-trips every id, including escaped and duplicate keys", () => {
    const ids: string[] = [];
    const visit = (id: string) => {
      ids.push(id);
      for (const child of childrenOf(locate(root, id)!.node, id)) {
        expect(locate(root, child.id)!.node).toBe(child.node);
        visit(child.id);
      }
    };
    visit("");
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(9);
  });
  it("finds the node under an offset", () => {
    for (const row of visibleRows(root, allContainerIds(root, 1000)))
      expect(idAtOffset(root, row.node.offset)).toBe(row.id);
  });
  it("lists ancestors and returns null for missing nodes", () => {
    expect(ancestorIds("/a/0/b")).toEqual(["", "/a", "/a/0"]);
    expect(ancestorIds("")).toEqual([]);
    expect(locate(root, "/nope")).toBeNull();
    expect(locate(root, "/d/0")).toBeNull();
  });
  it("formats readable paths", () => {
    expect(formatPath(["a", 0, "b c", "$x"])).toBe('$.a[0]["b c"].$x');
  });
});

describe("rows and search", () => {
  it("shows only expanded containers", () => {
    const { root } = analyse('{"a":{"b":1},"c":[1,2]}');
    expect(visibleRows(root!, new Set([""])).map((r) => r.id)).toEqual(["", "/a", "/c"]);
    expect(visibleRows(root!, new Set(["", "/c"]))).toHaveLength(5);
  });
  it("keeps the initial view small for large files", () => {
    const big = analyse(JSON.stringify({ big: Array(5000).fill(1), small: [1, 2] }));
    const expanded = initialExpansion(big.root!);
    expect([...expanded]).toEqual(["", "/small"]);
  });
  it("matches keys and values, not containers or quotes", () => {
    const result = analyse('{"Name":"Ada","n":[123,"name tag"],"x":true}');
    expect(search(result, "NAME")).toEqual(["/Name", "/n/1"]);
    expect(search(result, "23")).toEqual(["/n/0"]);
    expect(search(result, '"')).toEqual([]);
    expect(search(result, "")).toEqual([]);
  });
});

describe("tree edits preserve the rest of the file", () => {
  it("keeps large integers and number spelling", () => {
    const text = '{\n  "id": 12345678901234567890,\n  "v": 1.0,\n  "n": "x"\n}\n';
    const edited = applyEdits(text, replaceNode(at(text, "/n").node, '"y"'));
    expect(edited).toBe(text.replace('"x"', '"y"'));
  });
  it("inserts into multi-line and inline containers", () => {
    expect(insert('{\n    "a": 1\n}', "", 1, '"b": 2')).toBe('{\n    "a": 1,\n    "b": 2\n}');
    expect(insert("[\n  1,\n  3\n]", "", 1, "2")).toBe("[\n  1,\n  2,\n  3\n]");
    expect(insert("[1, 2]", "", 2, "3")).toBe("[1, 2, 3]");
    expect(insert("[1,2]", "", 0, "0")).toBe("[0,1,2]");
    expect(insert('{"a":[1]}', "/a", 1, "2")).toBe('{"a":[1,2]}');
  });
  it("inserts into empty containers", () => {
    expect(insert("{}", "", 0, '"a": 1')).toBe('{\n  "a": 1\n}');
    expect(insert('{"a":[]}', "/a", 0, "1")).toBe('{"a":[1]}');
    expect(insert('{\n  "a": {}\n}', "/a", 0, '"b": 1')).toBe('{\n  "a": {\n    "b": 1\n  }\n}');
    expect(insert("{\n  // empty\n}", "", 0, '"a": 1')).toBe('{\n  // empty\n  "a": 1\n}');
  });
  it("keeps comments and trailing commas when appending", () => {
    expect(insert("[\n  1 // one\n]", "", 1, "2")).toBe("[\n  1, // one\n  2\n]");
    expect(insert("[\n  1, // one\n]", "", 1, "2")).toBe("[\n  1, // one\n  2,\n]");
  });
  it("removes first, middle, last and only children", () => {
    expect(remove("[1, 2, 3]", "/0")).toBe("[2, 3]");
    expect(remove("[1, 2, 3]", "/1")).toBe("[1, 3]");
    expect(remove("[1, 2, 3]", "/2")).toBe("[1, 2]");
    expect(remove("[\n  1\n]", "/0")).toBe("[]");
    expect(remove('{\n  "a": 1,\n  "b": 2\n}', "/b")).toBe('{\n  "a": 1\n}');
    expect(remove('{\n  "a": 1,\n  "b": 2\n}', "/a")).toBe('{\n  "b": 2\n}');
  });
  it("removes only the comment that belongs to the deleted line", () => {
    const text = "[\n  1, // one\n  2, // two\n  3 // three\n]";
    expect(remove(text, "/1")).toBe("[\n  1, // one\n  3 // three\n]");
    expect(remove(text, "/2")).toBe("[\n  1, // one\n  2 // two\n]");
    expect(analyse(remove("[1, // one\n 2]", "/1")).valid).toBe(true);
    expect(remove("[1, 2,]", "/1")).toBe("[1,]");
  });
  it("swaps, sorts and matches colon style", () => {
    const text = '{\n  "b": 1,\n  "a": {"z": 1}\n}';
    const swapped = '{\n  "a": {"z": 1},\n  "b": 1\n}';
    expect(applyEdits(text, swapWithNext(text, at(text).node, 0))).toBe(swapped);
    expect(applyEdits(text, sortKeys(text, at(text).node))).toBe(swapped);
    expect(propertySource('{"a":1}', at('{"a":1}').node, 'q"', "2")).toBe('"q\\"":2');
    expect(propertySource("{}", at("{}").node, "a", "2")).toBe('"a": 2');
  });

  // Every edit at every position, across layouts, must agree with the same
  // operation on plain values and must leave a valid document.
  it("agrees with a plain-value model for every position and layout", () => {
    const layouts = [
      "[]", "[1]", "[1,2,3]", "[1, 2, 3]", "[ 1 , 2 , 3 ]", "[\n\t1,\n\t2,\n\t3\n]",
      "[1,\n 2,\n 3]", "[1,2,3,]", "[\n  1,\n  2,\n]", "[ /* a */ 1, /* b */ 2 /* c */ ]",
      "[ // a\n  1, // b\n  2 // c\n]", "[1, // x\n 2]", "[1 // x\n, 2 // y\n]",
      "[\n  // a\n  1,\n\n  // b\n  2\n  // c\n]", "[\n  // none\n]", "[1, 2 // x\n]",
      "[1 /* x */]", "[1 // x\n]", "[// x\n1]", "[1, /* x */\n 2, /* y */ 3]",
    ];
    const values = (text: string) => {
      const result = analyse(text);
      expect(result.valid, JSON.stringify(text)).toBe(true);
      return (result.root!.children ?? []).map((node) => node.value as number);
    };
    for (const text of layouts) {
      const before = values(text);
      for (let i = 0; i <= before.length; i++)
        expect(values(insert(text, "", i, "9")), text).toEqual(before.toSpliced(i, 0, 9));
      for (let i = 0; i < before.length; i++)
        expect(values(remove(text, `/${i}`)), text).toEqual(before.toSpliced(i, 1));
      for (let i = 0; i < before.length - 1; i++) {
        const swapped = applyEdits(text, swapWithNext(text, at(text).node, i));
        expect(values(swapped), text).toEqual(
          before.toSpliced(i, 2, before[i + 1], before[i]),
        );
      }
      expect(values(formatJson(text, "  ")), text).toEqual(before);
      expect(JSON.parse(minifyJson(text)), text).toEqual(before);
    }
  });
});

describe("values and formatting", () => {
  it("validates numbers and escapes strings", () => {
    for (const ok of ["0", "-1.5", "6.02e23", "1E-2", " 7 "])
      expect(valueSource("number", ok)).toEqual({ source: ok.trim() });
    for (const bad of ["", "01", "1.", ".5", "+1", "NaN", "0x1", "1,5"])
      expect(valueSource("number", bad)).toHaveProperty("error");
    expect(valueSource("string", 'a"\n\\')).toEqual({ source: '"a\\"\\n\\\\"' });
  });
  it("formats and minifies without changing values", () => {
    const text = '{"id":12345678901234567890,"v":[1.0,{"a":"x  y"}]}';
    const pretty = formatJson(text, "    ");
    expect(pretty).toContain('\n    "id": 12345678901234567890');
    expect(minifyJson(pretty)).toBe(text);
    expect(formatJson(pretty, "    ")).toBe(pretty);
    expect(formatJson('{"a":1}', "\t")).toBe('{\n\t"a": 1\n}');
  });
  it("minifies JSONC to strict JSON", () => {
    expect(minifyJson('{ // c\n "a": [1, 2, ], /* d */ }')).toBe('{"a":[1,2]}');
  });
  it("detects indentation", () => {
    expect(detectIndent('{\n\t"a": 1\n}')).toBe("\t");
    expect(detectIndent('{\n    "a": 1\n}')).toBe("    ");
    expect(detectIndent("{}")).toBe("  ");
  });
});
