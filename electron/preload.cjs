const { contextBridge, ipcRenderer, webUtils } = require("electron");

const subscribe = (channel) => (callback) => {
  const listener = (_event, ...args) => callback(...args);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld("nebula", {
  platform: process.platform,
  ready: () => ipcRenderer.invoke("app:ready"),
  openFiles: () => ipcRenderer.invoke("file:open"),
  // Only real dropped File objects resolve to a path, so the page cannot ask
  // the main process to read arbitrary locations.
  openDropped: (files) =>
    ipcRenderer.invoke(
      "file:open-paths",
      files.map((file) => webUtils.getPathForFile(file)).filter(Boolean),
    ),
  save: (request) => ipcRenderer.invoke("file:save", request),
  saveAs: (request) => ipcRenderer.invoke("file:save-as", request),
  closeFile: (id) => ipcRenderer.send("file:close", id),
  acceptChange: (change) => ipcRenderer.send("file:accept-change", change),
  askUnsaved: (name) => ipcRenderer.invoke("ask:unsaved", name),
  askOverwrite: (name) => ipcRenderer.invoke("ask:overwrite", name),
  copy: (text) => ipcRenderer.invoke("clipboard:write", text),
  setDirty: (dirty) => ipcRenderer.send("window:dirty", dirty),
  finishClose: (proceed) => ipcRenderer.send("window:finish-close", proceed),
  savePreferences: (preferences) =>
    ipcRenderer.send("preferences:save", preferences),
  onFile: subscribe("file:opened"),
  onChanged: subscribe("file:changed"),
  onCommand: subscribe("command"),
  onCloseRequest: subscribe("window:close-request"),
});
