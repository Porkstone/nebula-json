import fs from "node:fs";
import { expect, test } from "./app";

test("reports errors, blocks tree edits, and recovers", async ({ app }) => {
  await app.open("broken.json", '{\n  "a": 1\n  "b": 2\n}');
  const { page } = app;
  await expect(page.getByText("The tree needs valid JSON")).toBeVisible();
  await page.getByRole("button", { name: /Line 3: Expected a comma/ }).click();
  await expect(page.locator(".cm-content")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("End");
  await page.keyboard.type(",");
  await expect(page.getByText("Valid JSON", { exact: true })).toBeVisible();
  await expect(page.getByText("{ 2 keys }")).toBeVisible();
});

test("keeps the tree selection in step with the text cursor", async ({ app }) => {
  await app.open("sync.json", '{\n  "a": 1,\n  "b": {\n    "c": [10, 20]\n  }\n}');
  const { page } = app;
  await page.locator(".cm-line").filter({ hasText: '"c"' }).getByText("20").click();
  await expect(page.locator(".status .path")).toHaveText("$.b.c[1]");
  await app.row("a").click();
  await expect(page.getByText("Ln 2, Col 3")).toBeVisible();
});

test("formats, minifies and changes indentation with undo", async ({ app }) => {
  const original = '{"big":12345678901234567890,"list":[1.0]}';
  await app.open("min.json", original);
  await app.command("format");
  await expect.poll(app.text).toContain('\n  "big": 12345678901234567890,');
  await app.page.getByLabel("Indent").selectOption("    ");
  await expect.poll(app.text).toContain('\n    "big"');
  await app.command("minify");
  await expect.poll(app.text).toBe(original);
  await expect(app.page.getByLabel("Unsaved changes")).toHaveCount(0);
  await app.command("undo");
  await expect.poll(app.text).toContain('\n    "big"');
});

test("accepts comments with a warning and keeps them on save", async ({ app }) => {
  const filename = await app.open("settings.jsonc", '{\n  // keep me\n  "a": 1, // and me\n}\n');
  const { page } = app;
  await expect(page.getByText(/Contains comments/).first()).toBeVisible();
  await app.row("a").locator(".value").dblclick();
  await page.keyboard.type("2");
  await page.keyboard.press("Enter");
  await app.command("save");
  await expect(page.getByLabel("Unsaved changes")).toHaveCount(0);
  expect(fs.readFileSync(filename, "utf8")).toBe('{\n  // keep me\n  "a": 2, // and me\n}\n');
});

test("shows hostile content as plain text", async ({ app }) => {
  await app.open("html.json", JSON.stringify({ "<b>k</b>": "<img src=x onerror=alert(1)>", __proto__x: 1, ["__proto__"]: { polluted: 1 } }));
  await expect(app.row("<b>k</b>")).toContainText("<img src=x onerror=alert(1)>");
  await expect(app.row("__proto__:")).toBeVisible();
  expect(await app.page.evaluate(() => ({} as any).polluted)).toBeUndefined();
});

test("find in text and typing undo work together", async ({ app }) => {
  await app.open("t.json", "[1, 2, 3]");
  const { page } = app;
  await app.command("viewText");
  await page.locator(".cm-content").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Unsaved changes")).toBeVisible();
  await app.command("undo");
  await expect(page.getByLabel("Unsaved changes")).toHaveCount(0);
  await app.command("find");
  await expect(page.locator(".cm-search")).toBeVisible();
});
