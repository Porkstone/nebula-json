const { app, Menu, shell } = require("electron");

/** Every shortcut lives here; the page receives the command by name. */
function buildMenu(send) {
  const mac = process.platform === "darwin";
  const separator = { type: "separator" };
  const command = (id, label, accelerator) => ({
    id,
    label,
    accelerator,
    click: () => send(id),
  });
  return Menu.buildFromTemplate([
    ...(mac ? [{ role: "appMenu" }] : []),
    {
      label: "&File",
      submenu: [
        command("new", "New", "CmdOrCtrl+N"),
        command("open", "Open…", "CmdOrCtrl+O"),
        ...(mac ? [{ role: "recentDocuments", submenu: [{ role: "clearRecentDocuments" }] }] : []),
        separator,
        command("save", "Save", "CmdOrCtrl+S"),
        command("saveAs", "Save as…", "CmdOrCtrl+Shift+S"),
        separator,
        command("closeTab", "Close tab", "CmdOrCtrl+W"),
        ...(mac ? [] : [separator, { role: "quit", label: "Exit" }]),
      ],
    },
    {
      label: "&Edit",
      submenu: [
        command("undo", "Undo", "CmdOrCtrl+Z"),
        command("redo", "Redo", mac ? "Cmd+Shift+Z" : "Ctrl+Y"),
        separator,
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
        separator,
        command("find", "Find", "CmdOrCtrl+F"),
        separator,
        command("format", "Format document", "Shift+Alt+F"),
        command("minify", "Minify document"),
      ],
    },
    {
      label: "&View",
      submenu: [
        command("viewTree", "Tree", "CmdOrCtrl+1"),
        command("viewSplit", "Tree and text", "CmdOrCtrl+2"),
        command("viewText", "Text", "CmdOrCtrl+3"),
        separator,
        command("nextTab", "Next tab", "Ctrl+Tab"),
        command("previousTab", "Previous tab", "Ctrl+Shift+Tab"),
        separator,
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { role: "togglefullscreen" },
        ...(app.isPackaged ? [] : [{ role: "toggleDevTools" }]),
      ],
    },
    ...(mac ? [{ role: "windowMenu" }] : []),
    {
      role: "help",
      submenu: [
        {
          label: "Nebula JSON on GitHub",
          click: () => shell.openExternal("https://github.com/Porkstone/nebula-json"),
        },
        ...(mac ? [] : [{ role: "about" }]),
      ],
    },
  ]);
}

module.exports = { buildMenu };
