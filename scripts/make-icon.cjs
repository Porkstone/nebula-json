// Renders build/icon.svg to build/icon.png. electron-builder derives the .ico
// and .icns files from it. Run with: pnpm icon
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const folder = path.join(__dirname, "../build");
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false });
  await window.loadURL("about:blank");
  const svg = fs.readFileSync(path.join(folder, "icon.svg")).toString("base64");
  const png = await window.webContents.executeJavaScript(`new Promise((resolve, reject) => {
    const image = new Image();
    image.onerror = () => reject(new Error("Could not load the SVG"));
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1024;
      canvas.getContext("2d").drawImage(image, 0, 0, 1024, 1024);
      resolve(canvas.toDataURL("image/png").split(",")[1]);
    };
    image.src = "data:image/svg+xml;base64,${svg}";
  })`);
  fs.writeFileSync(path.join(folder, "icon.png"), Buffer.from(png, "base64"));
  app.quit();
});
