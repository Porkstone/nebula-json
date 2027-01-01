import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const files = createRequire(import.meta.url)("../electron/files.cjs");
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "nebula-json-"));
afterAll(() => fs.rmSync(folder, { recursive: true }));
const file = (name: string, content?: string | Buffer) => {
  const filename = path.join(folder, name);
  if (content !== undefined) fs.writeFileSync(filename, content);
  return filename;
};

describe("encoding", () => {
  it.each([
    ["UTF-8", Buffer.from('{"é":"😀"}\n')],
    ["UTF-8 with BOM", Buffer.from('\ufeff{"é":1}\n')],
    ["UTF-16", Buffer.from('\ufeff{"é":1}\r\n', "utf16le")],
    ["CRLF", Buffer.from('{\r\n  "a": 1\r\n}')],
    ["empty", Buffer.alloc(0)],
  ])("round-trips %s byte for byte", (_name, bytes) => {
    const decoded = files.decode(bytes);
    expect(decoded.text).not.toMatch(/[\r\ufeff]/);
    expect(files.encode(decoded.text, decoded).equals(bytes)).toBe(true);
  });
  it("refuses files it could not save back safely", () => {
    expect(() => files.decode(Buffer.from([0x22, 0xe9, 0x22]))).toThrow("UTF-8");
    expect(() => files.decode(Buffer.from([0xfe, 0xff, 0, 0x31]))).toThrow("big-endian");
  });
  it("flags mixed line endings", () => {
    expect(files.decode(Buffer.from("1\r\n2\r\n3\n"))).toMatchObject({ eol: "crlf", mixedEol: true });
  });
});

describe("disk", () => {
  it("writes and detects outside changes", async () => {
    const filename = file("a b é.json", "{}");
    const read = await files.readJsonFile(filename);
    expect(await files.fileStamp(filename)).toBe(read.stamp);
    const saved = await files.writeJsonFile(filename, '{"a":1}\n', read);
    expect(fs.readFileSync(filename, "utf8")).toBe('{"a":1}\n');
    expect(await files.fileStamp(filename)).toBe(saved);
    fs.writeFileSync(filename, '{"other":true}');
    expect(await files.fileStamp(filename)).not.toBe(saved);
    expect(await files.fileStamp(file("missing.json"))).toBeNull();
  });
  it("rejects oversized files and folders", async () => {
    const big = file("big.json", "");
    fs.truncateSync(big, files.MAX_FILE_SIZE + 1);
    await expect(files.readJsonFile(big)).rejects.toThrow("50 MB");
    await expect(files.readJsonFile(folder)).rejects.toThrow();
  });
  it("reads paths from a command line", () => {
    const real = file("data.txt", "{}");
    expect(
      files.pathsFromArguments(["--flag", ".", "data.txt", "gone.json", "gone.txt", ""], folder),
    ).toEqual([real, path.join(folder, "gone.json")]);
  });
});
