import fs from "node:fs";
import path from "node:path";
import { expect, test } from "./app";

const edit = async (app: import("./app").App, value: string) => {
  await app.page.locator(".tree .value").first().dblclick();
  await app.page.keyboard.type(value);
  await app.page.keyboard.press("Enter");
  await expect(app.page.getByLabel("Unsaved changes").first()).toBeVisible();
};

test("creates a file and saves it under a new name", async ({ app }) => {
  const { page, folder } = app;
  const target = path.join(folder, "created.json");
  await page.getByRole("button", { name: "New file" }).click();
  await page.keyboard.press("Insert");
  await app.row("{ 0 keys }").click();
  await page.getByRole("button", { name: "Add inside" }).click();
  await page.getByLabel("Key", { exact: true }).fill("hello");
  await page.getByRole("dialog").getByLabel("Value").fill("world");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await app.answerSave(target);
  await app.command("save");
  await expect(page.getByRole("tab", { name: "created.json" })).toBeVisible();
  expect(fs.readFileSync(target, "utf8")).toBe('{\n  "hello": "world"\n}\n');
});

test("keeps BOM, UTF-16 and CRLF when saving", async ({ app }) => {
  const bom = await app.open("bom.json", Buffer.from('\ufeff{\r\n  "a": 1\r\n}\r\n'));
  await edit(app, "2");
  await app.command("save");
  await expect(app.page.getByText("Saved bom.json")).toBeVisible();
  expect(fs.readFileSync(bom).equals(Buffer.from('\ufeff{\r\n  "a": 2\r\n}\r\n'))).toBe(true);
  await expect(app.page.getByText("UTF-8 with BOM")).toBeVisible();
  const wide = await app.open("wide.json", Buffer.from('\ufeff{"é": 1}', "utf16le"));
  await edit(app, "2");
  await app.command("save");
  await expect(app.page.getByText("Saved wide.json")).toBeVisible();
  expect(fs.readFileSync(wide).equals(Buffer.from('\ufeff{"é": 2}', "utf16le"))).toBe(true);
});

test("asks before overwriting a file changed elsewhere", async ({ app }) => {
  const filename = await app.open("shared.json", '{"a": 1}');
  await edit(app, "2");
  fs.writeFileSync(filename, '{"a": 1, "theirs": true}');
  await app.answerMessages(1, 0);
  await app.command("save");
  await expect.poll(app.messages).toHaveLength(1);
  expect(fs.readFileSync(filename, "utf8")).toContain("theirs");
  await app.command("save");
  await expect(app.page.getByLabel("Unsaved changes")).toHaveCount(0);
  expect(fs.readFileSync(filename, "utf8")).toBe('{"a": 2}');
});

test("reloads an unedited file that changed on disk", async ({ app }) => {
  const filename = await app.open("live.json", '{"a": 1}');
  fs.writeFileSync(filename, '{"a": 1, "added": true}');
  await app.electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].emit("focus"));
  await expect(app.row("added")).toBeVisible();
  await expect(app.page.getByLabel("Unsaved changes")).toHaveCount(0);
  await edit(app, "5");
  await app.answerMessages();
  await app.command("save");
  await expect(app.page.getByLabel("Unsaved changes")).toHaveCount(0);
  expect(await app.messages()).toEqual([]);
  expect(fs.readFileSync(filename, "utf8")).toBe('{"a": 5, "added": true}');
});

test("keeps tabs independent and protects unsaved work", async ({ app }) => {
  const { page } = app;
  const first = await app.open("one.json", '{"a": 1}');
  await edit(app, "2");
  await app.open("two.json", '{"b": 1}');
  await expect(app.row("b")).toBeVisible();
  await app.command("previousTab");
  await expect(app.row("a")).toContainText("2");
  await app.answerMessages(2, 1);
  await app.command("closeTab");
  await expect.poll(app.messages).toHaveLength(1);
  await expect(page.getByRole("tab", { name: "one.json" })).toBeVisible();
  await app.command("closeTab");
  await expect(page.getByRole("tab", { name: "one.json" })).toHaveCount(0);
  await expect(app.row("b")).toBeVisible();
  expect(fs.readFileSync(first, "utf8")).toBe('{"a": 1}');
});

test("closing the window offers to save", async ({ app }) => {
  const filename = await app.open("close.json", '{"a": 1}');
  await edit(app, "2");
  await app.answerMessages(2, 0);
  const close = () => app.electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await close();
  await expect.poll(app.messages).toHaveLength(1);
  await expect(app.row("a")).toBeVisible();
  const closed = app.page.waitForEvent("close");
  await close();
  await closed;
  expect(fs.readFileSync(filename, "utf8")).toBe('{"a": 2}');
});

test("cancelling a window close keeps every unsaved edit", async ({ app }) => {
  await app.open("one.json", '{"a": 1}');
  await edit(app, "2");
  await app.open("two.json", '{"b": 1}');
  await edit(app, "3");
  await app.answerMessages(1, 2);
  await app.electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await expect.poll(app.messages).toHaveLength(2);
  await expect(app.page.getByRole("tab")).toHaveCount(2);
  await expect(app.page.getByLabel("Unsaved changes")).toHaveCount(2);
  await app.page.getByRole("tab", { name: "one.json" }).click();
  await expect(app.row("a")).toContainText("2");
});

test("saving applies a value that is still being typed", async ({ app }) => {
  const filename = await app.open("typing.json", '{"a": 1}');
  await app.page.locator(".tree .value").first().dblclick();
  await app.page.keyboard.type("42");
  await app.answerMessages();
  await Promise.all([app.command("save"), app.command("save"), app.command("save")]);
  await expect(app.page.getByText("Saved typing.json")).toBeVisible();
  await expect.poll(() => fs.readFileSync(filename, "utf8")).toBe('{"a": 42}');
  await expect(app.page.getByLabel("Unsaved changes")).toHaveCount(0);
  expect(await app.messages()).toEqual([]);
});

test("explains files it cannot open", async ({ app }) => {
  const { electron, page, folder } = app;
  const bad = path.join(folder, "latin1.json");
  fs.writeFileSync(bad, Buffer.from([0x22, 0xe9, 0x22]));
  await electron.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [file] })) as never;
  }, bad);
  await app.command("open");
  await expect(page.getByRole("alert")).toContainText("Could not open latin1.json. It is not valid UTF-8 text.");
});

test("opens files from the command line and a second launch", async ({ folder, start }) => {
  const first = path.join(folder, "first file.json");
  const second = path.join(folder, "zwei é.json");
  fs.writeFileSync(first, '{"first": 1}');
  fs.writeFileSync(second, '{"second": 1}');
  const app = await start([first]);
  await expect(app.row("first")).toBeVisible();
  // The single-instance hand-off, as the operating system delivers it.
  await app.electron.evaluate(({ app: main }, paths) => {
    main.emit("second-instance", {}, [], "", { paths });
  }, [second, first, second]);
  await expect(app.page.getByRole("tab", { name: "zwei é.json" })).toHaveAttribute("aria-selected", "true");
  await expect(app.page.getByRole("tab")).toHaveCount(2);
});

test("remembers appearance and view", async ({ start }) => {
  let app = await start();
  const background = () => app.page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await app.page.getByRole("button", { name: "Dark" }).click();
  await expect.poll(background).toBe("rgb(4, 14, 18)");
  await app.page.getByRole("button", { name: "Light" }).click();
  await expect.poll(background).toBe("rgb(244, 248, 249)");
  await app.page.getByRole("button", { name: "Dark" }).click();
  await app.page.getByRole("button", { name: "Tree", exact: true }).click();
  await app.close();
  app = await start();
  await expect.poll(background).toBe("rgb(4, 14, 18)");
  await expect(app.page.getByRole("button", { name: "Tree", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("controls keep their names when a narrow window hides the labels", async ({ app }) => {
  await app.electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(800, 600));
  await expect(app.page.locator(".segmented span").first()).toBeHidden();
  for (const name of ["New", "Open", "Save", "Save as", "Undo", "Redo", "Format", "Minify", "Tree", "Split", "Text", "System", "Light", "Dark"])
    await expect(app.page.locator(".toolbar").getByRole("button", { name, exact: true })).toHaveCount(1);
});
