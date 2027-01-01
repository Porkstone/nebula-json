const fs = require("node:fs");
const path = require("node:path");

const MAX_FILE_SIZE = 50 * 1024 * 1024;
const EXTENSIONS = [
  "json", "jsonc", "geojson", "topojson", "jsonld", "webmanifest",
  "har", "ipynb", "map", "code-workspace",
];

/** Picks file paths out of a command line, ignoring flags and the app folder. */
function pathsFromArguments(args, workingDirectory) {
  return args
    .filter((arg) => typeof arg === "string" && arg && !arg.startsWith("-"))
    .map((arg) => path.resolve(workingDirectory, arg))
    .filter((filename) => {
      const stat = fs.statSync(filename, { throwIfNoEntry: false });
      if (stat) return stat.isFile();
      return EXTENSIONS.includes(path.extname(filename).slice(1).toLowerCase());
    });
}

/**
 * Decodes a file to text with \n line endings, remembering what is needed to
 * write it back the same way. Refuses anything it could not save losslessly.
 */
function decode(buffer) {
  let encoding = "utf8";
  let text;
  if (buffer[0] === 0xff && buffer[1] === 0xfe) {
    encoding = "utf16le";
    if (buffer.length % 2) throw new Error("It is not valid UTF-16 text.");
    text = buffer.subarray(2).toString("utf16le");
  } else if (buffer[0] === 0xfe && buffer[1] === 0xff) {
    throw new Error("UTF-16 big-endian files are not supported.");
  } else {
    if (buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
      encoding = "utf8bom";
      buffer = buffer.subarray(3);
    }
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buffer);
    } catch {
      throw new Error("It is not valid UTF-8 text.");
    }
  }
  const crlf = text.split("\r\n").length - 1;
  const lf = text.split("\n").length - 1 - crlf;
  const eol = crlf > lf ? "crlf" : "lf";
  return {
    text: text.replace(/\r\n?/g, "\n"),
    encoding,
    eol,
    mixedEol: crlf > 0 && lf > 0,
  };
}

function encode(text, { encoding, eol }) {
  const body = eol === "crlf" ? text.replace(/\n/g, "\r\n") : text;
  if (encoding === "utf16le") return Buffer.from("\ufeff" + body, "utf16le");
  return Buffer.from((encoding === "utf8bom" ? "\ufeff" : "") + body, "utf8");
}

const stamp = (stat) => `${stat.mtimeMs}:${stat.size}`;

async function readJsonFile(filename) {
  const handle = await fs.promises.open(filename, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error("It is not a regular file.");
    if (stat.size > MAX_FILE_SIZE) throw new Error("It is larger than the 50 MB limit.");
    return { ...decode(await handle.readFile()), stamp: stamp(stat) };
  } finally {
    await handle.close();
  }
}

/** The file's current stamp, or null when it no longer exists. */
async function fileStamp(filename) {
  try {
    return stamp(await fs.promises.stat(filename));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function writeJsonFile(filename, text, format) {
  // Written in place so permissions, links and ownership are kept.
  const handle = await fs.promises.open(filename, "w");
  try {
    await handle.writeFile(encode(text, format));
    await handle.sync();
    return stamp(await handle.stat());
  } finally {
    await handle.close();
  }
}

function explain(error) {
  switch (error.code) {
    case "ENOENT":
      return "The file or folder no longer exists.";
    case "EACCES":
    case "EPERM":
      return "Check that you have permission to use it and that it is not read-only.";
    case "EBUSY":
      return "Another program is using it.";
    case "ENOSPC":
      return "The disk is full.";
    case "EISDIR":
      return "It is a folder.";
    default:
      return error.message;
  }
}

module.exports = {
  EXTENSIONS,
  MAX_FILE_SIZE,
  decode,
  encode,
  explain,
  fileStamp,
  pathsFromArguments,
  readJsonFile,
  writeJsonFile,
};
