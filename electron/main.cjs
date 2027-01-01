const {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
} = require("electron");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const {
  EXTENSIONS,
  explain,
  fileStamp,
  pathsFromArguments,
  readJsonFile,
  writeJsonFile,
} = require("./files.cjs");
const { buildMenu } = require("./menu.cjs");

// Lets tests run beside each other, and beside an installed copy.
if (process.env.NEBULA_JSON_USER_DATA)
  app.setPath("userData", path.resolve(process.env.NEBULA_JSON_USER_DATA));

const preferencesFile = path.join(app.getPath("userData"), "preferences.json");
const filters = [
  { name: "JSON files", extensions: EXTENSIONS },
  { name: "All files", extensions: ["*"] },
];

/** Files open in the window: id -> { path, encoding, eol, stamp }. */
const openFiles = new Map();
const pendingPaths = [];
let preferences = { theme: "system", view: "split" };
let mainWindow = null;
let pageReady = false;
let dirty = false;
let closeConfirmed = false;
let quitting = false;

/* -------------------------------------------------------------- preferences */

function loadPreferences() {
  try {
    const saved = JSON.parse(fs.readFileSync(preferencesFile, "utf8"));
    updatePreferences(saved);
    if (Number.isInteger(saved.width) && Number.isInteger(saved.height))
      Object.assign(preferences, { width: saved.width, height: saved.height });
    preferences.maximized = saved.maximized === true;
  } catch {
    // First run, or an unreadable file: the defaults apply.
  }
}

function updatePreferences(next) {
  if (["system", "light", "dark"].includes(next?.theme)) preferences.theme = next.theme;
  if (["tree", "split", "text"].includes(next?.view)) preferences.view = next.view;
}

function writePreferences() {
  try {
    fs.mkdirSync(path.dirname(preferencesFile), { recursive: true });
    fs.writeFileSync(preferencesFile, JSON.stringify(preferences, null, 2));
  } catch (error) {
    console.error("Could not save preferences:", error.message);
  }
}

/* -------------------------------------------------------------------- files */

const samePath = (a, b) =>
  process.platform === "linux" ? a === b : a.toLowerCase() === b.toLowerCase();

const realPath = (filename) => {
  try {
    return fs.realpathSync.native(filename);
  } catch {
    return path.resolve(filename);
  }
};

const findOpen = (filename) =>
  [...openFiles].find(([, file]) => samePath(file.path, filename))?.[0];

const describe = (id, file) => ({
  id,
  name: path.basename(file.path),
  path: file.path,
  encoding: file.encoding,
  eol: file.eol,
});

async function openPath(filename) {
  const resolved = realPath(filename);
  const existing = findOpen(resolved);
  if (existing) return send("file:opened", { id: existing, alreadyOpen: true });
  try {
    const { text, mixedEol, ...file } = await readJsonFile(resolved);
    const raced = findOpen(resolved);
    if (raced) return send("file:opened", { id: raced, alreadyOpen: true });
    const id = crypto.randomUUID();
    openFiles.set(id, { path: resolved, ...file });
    app.addRecentDocument(resolved);
    send("file:opened", { ...describe(id, openFiles.get(id)), mixedEol, text });
  } catch (error) {
    send("file:opened", {
      error: `Could not open ${path.basename(filename)}. ${explain(error)}`,
    });
  }
}

async function openPaths(filenames) {
  for (const filename of filenames) await openPath(filename);
}

function queuePaths(filenames) {
  pendingPaths.push(...filenames);
  if (app.isReady() && !mainWindow) createWindow();
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
  if (pageReady) void openPaths(pendingPaths.splice(0));
}

/** Tells the page about files that another program changed. */
async function checkForOutsideChanges() {
  for (const [id, file] of openFiles) {
    try {
      const current = await fileStamp(file.path);
      if (!current || current === file.stamp || current === file.announced) continue;
      file.announced = current;
      const { text, mixedEol, ...latest } = await readJsonFile(file.path);
      if (openFiles.get(id) !== file) continue;
      send("file:changed", { ...describe(id, { ...file, ...latest }), mixedEol, text, stamp: latest.stamp });
    } catch {
      // Unreadable right now. Saving still detects the difference.
    }
  }
}

/** Saves run one at a time, so a save never mistakes another for a conflict. */
let saves = Promise.resolve();
function save(request) {
  const result = saves.then(() => writeOpenFile(request));
  saves = result.catch(() => {});
  return result;
}

async function writeOpenFile({ id, text, force }) {
  const file = openFiles.get(id);
  if (!file) return { error: "This file is no longer open." };
  try {
    const current = await fileStamp(file.path);
    if (!force && current && current !== file.stamp) return { conflict: true };
    file.stamp = await writeJsonFile(file.path, text, file);
    return { file: describe(id, file) };
  } catch (error) {
    return { error: `Could not save ${path.basename(file.path)}. ${explain(error)}` };
  }
}

async function saveAs({ id, name, text }) {
  const previous = openFiles.get(id);
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: "Save JSON file",
    defaultPath: previous?.path ?? path.join(app.getPath("documents"), name),
    filters,
  });
  if (canceled || !filePath) return { canceled: true };
  const target = realPath(filePath);
  const other = findOpen(target);
  if (other && other !== id)
    return { error: `${path.basename(target)} is open in another tab. Close it first, or choose another name.` };
  const file = {
    path: target,
    encoding: previous?.encoding ?? "utf8",
    eol: previous?.eol ?? "lf",
  };
  try {
    file.stamp = await writeJsonFile(target, text, file);
  } catch (error) {
    return { error: `Could not save ${path.basename(target)}. ${explain(error)}` };
  }
  const nextId = previous ? id : crypto.randomUUID();
  openFiles.set(nextId, file);
  app.addRecentDocument(target);
  return { file: describe(nextId, file) };
}

async function ask(options, answers) {
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: "warning",
    title: "Nebula JSON",
    noLink: true,
    defaultId: 0,
    cancelId: answers.length - 1,
    ...options,
  });
  return answers[response];
}

/* ------------------------------------------------------------------- window */

function send(channel, ...args) {
  if (mainWindow && !mainWindow.isDestroyed())
    mainWindow.webContents.send(channel, ...args);
}

function createWindow() {
  pageReady = false;
  dirty = false;
  closeConfirmed = false;
  openFiles.clear();
  const window = new BrowserWindow({
    width: preferences.width ?? 1280,
    height: preferences.height ?? 840,
    minWidth: 720,
    minHeight: 480,
    show: false,
    title: "Nebula JSON",
    ...(process.platform === "linux" && { icon: path.join(__dirname, "../build/icon.png") }),
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#040e12" : "#f4f8f9",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  mainWindow = window;
  if (preferences.maximized) window.maximize();
  window.once("ready-to-show", () => window.show());
  window.on("focus", () => void checkForOutsideChanges());
  window.on("close", (event) => {
    if (dirty && !closeConfirmed) {
      event.preventDefault();
      send("window:close-request");
      return;
    }
    const { width, height } = window.getNormalBounds();
    Object.assign(preferences, { width, height, maximized: window.isMaximized() });
    writePreferences();
  });
  window.on("closed", () => {
    if (mainWindow === window) mainWindow = null;
    pageReady = false;
    openFiles.clear();
  });
  const { webContents } = window;
  // A crashed page cannot answer the unsaved-changes question.
  webContents.on("render-process-gone", () => (dirty = false));
  webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  webContents.on("will-navigate", (event) => event.preventDefault());
  webContents.session.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false),
  );
  if (!app.isPackaged && process.env.NEBULA_DEV_URL)
    void window.loadURL(process.env.NEBULA_DEV_URL);
  else void window.loadFile(path.join(__dirname, "../dist/index.html"));
}

/* ---------------------------------------------------------------- messaging */

function registerIpc() {
  const trusted = (event) =>
    mainWindow &&
    event.sender === mainWindow.webContents &&
    event.senderFrame === mainWindow.webContents.mainFrame;
  const handle = (channel, handler) =>
    ipcMain.handle(channel, (event, ...args) => {
      if (!trusted(event)) throw new Error("Untrusted sender");
      return handler(...args);
    });
  const on = (channel, handler) =>
    ipcMain.on(channel, (event, ...args) => {
      if (trusted(event)) handler(...args);
    });

  handle("app:ready", () => {
    pageReady = true;
    openFiles.clear();
    setImmediate(() => void openPaths(pendingPaths.splice(0)));
    return { version: app.getVersion(), theme: preferences.theme, view: preferences.view };
  });
  handle("file:open", async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: "Open JSON files",
      properties: ["openFile", "multiSelections"],
      filters,
    });
    if (!canceled) await openPaths(filePaths);
  });
  handle("file:open-paths", (filenames) => openPaths(filenames));
  handle("file:save", save);
  handle("file:save-as", saveAs);
  on("file:close", (id) => openFiles.delete(id));
  // The page now shows what is on disk, so saving no longer conflicts.
  on("file:accept-change", ({ id, encoding, eol, stamp }) => {
    const file = openFiles.get(id);
    if (file) Object.assign(file, { encoding, eol, stamp });
  });
  handle("ask:unsaved", (name) =>
    ask(
      {
        message: `Save the changes to ${name}?`,
        detail: "Your changes will be lost if you do not save them.",
        buttons: ["Save", "Don't save", "Cancel"],
      },
      ["save", "discard", "cancel"],
    ),
  );
  handle("ask:overwrite", (name) =>
    ask(
      {
        message: `${name} was changed by another program.`,
        detail: "Saving now replaces those changes with yours.",
        buttons: ["Overwrite", "Cancel"],
        defaultId: 1,
      },
      ["overwrite", "cancel"],
    ),
  );
  handle("clipboard:write", (text) => clipboard.writeText(String(text)));
  on("window:dirty", (value) => (dirty = value === true));
  on("window:finish-close", (proceed) => {
    if (!proceed) {
      quitting = false;
      return;
    }
    closeConfirmed = true;
    mainWindow.close();
  });
  on("preferences:save", (next) => {
    updatePreferences(next);
    nativeTheme.themeSource = preferences.theme;
    writePreferences();
  });
}

/* ------------------------------------------------------------------ startup */

const startupPaths = pathsFromArguments(process.argv.slice(1), process.cwd());

if (!app.requestSingleInstanceLock({ paths: startupPaths })) app.quit();
else {
  pendingPaths.push(...startupPaths);
  if (process.platform === "win32") app.setAppUserModelId("com.porkstone.nebulajson");
  app.on("second-instance", (_event, _args, _directory, data) => queuePaths(data?.paths ?? []));
  app.on("open-file", (event, filename) => {
    event.preventDefault();
    queuePaths([filename]);
  });
  app.on("before-quit", () => (quitting = true));
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin" || quitting) app.quit();
  });
  void app.whenReady().then(() => {
    loadPreferences();
    nativeTheme.themeSource = preferences.theme;
    registerIpc();
    Menu.setApplicationMenu(buildMenu((command) => send("command", command)));
    app.setAboutPanelOptions({
      applicationName: "Nebula JSON",
      applicationVersion: app.getVersion(),
      copyright: "Copyright © 2027 Porkstone",
    });
    if (!mainWindow) createWindow();
    app.on("activate", () => {
      if (!mainWindow) createWindow();
    });
  });
}
