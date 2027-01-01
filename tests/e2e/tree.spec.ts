import fs from "node:fs";
import { expect, test } from "./app";

const SAMPLE = `{
  "id": 12345678901234567890,
  "price": 1.0,
  "name": "Ada",
  "active": true,
  "nothing": null,
  "tags": ["a", "b", "c"]
}
`;

test("edits a value inline and saves only that change", async ({ app }) => {
  const filename = await app.open("sample.json", SAMPLE);
  await app.row("name").getByText('"Ada"').dblclick();
  await app.page.getByRole("textbox", { name: "Value", exact: true }).fill('Grace "G"');
  await app.page.keyboard.press("Enter");
  await expect(app.row("name")).toContainText('Grace "G"');
  await expect(app.page.getByLabel("Unsaved changes")).toBeVisible();
  await app.page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(app.page.getByLabel("Unsaved changes")).toHaveCount(0);
  expect(fs.readFileSync(filename, "utf8")).toBe(SAMPLE.replace('"Ada"', '"Grace \\"G\\""'));
});

test("works by keyboard alone", async ({ app }) => {
  await app.open("sample.json", SAMPLE);
  const { page } = app;
  await page.getByRole("tree").focus();
  await page.keyboard.press("End");
  await expect(app.row("2:")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Delete");
  await expect(page.getByText("[ 2 items ]")).toBeVisible();
  await page.keyboard.press("Alt+ArrowUp");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("F2");
  await page.keyboard.type("labels");
  await page.keyboard.press("Enter");
  await expect(app.row("labels")).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(app.row("labels")).toHaveAttribute("aria-expanded", "false");
  await expect.poll(app.text).toContain('"labels": ["b", "a"]');
  for (let i = 0; i < 3; i++) await app.command("undo");
  await expect.poll(app.text).toContain('"tags": ["a", "b", "c"]');
  await expect(page.getByLabel("Unsaved changes")).toHaveCount(0);
});

test("adds, retypes, duplicates and deletes from the menu", async ({ app }) => {
  await app.open("sample.json", SAMPLE);
  const { page } = app;
  const choose = async (row: string, item: string) => {
    await app.row(row).click({ button: "right", position: { x: 60, y: 10 } });
    await page.getByRole("menuitem", { name: item }).click();
  };
  await choose("tags", "Add inside…");
  await page.getByLabel("Type").selectOption("number");
  await page.getByLabel("Value", { exact: true }).fill("abc");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Enter a number");
  await page.getByLabel("Value", { exact: true }).fill("9007199254740993");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(app.row("3:")).toContainText("9007199254740993");

  await choose("nothing", "Change type…");
  await page.getByLabel("Type").selectOption("object");
  await page.getByRole("button", { name: "Apply" }).click();
  await choose("nothing", "Add inside…");
  await page.getByLabel("Key", { exact: true }).fill("note");
  await page.getByRole("dialog").getByLabel("Value").fill("line one\nline two");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await choose("name", "Duplicate");
  await choose("active", "Delete");
  await choose("price", "Move up");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByLabel("Unsaved changes")).toHaveCount(0);
  expect(fs.readFileSync(`${app.folder}/sample.json`, "utf8")).toBe(`{
  "price": 1.0,
  "id": 12345678901234567890,
  "name": "Ada",
  "name copy": "Ada",
  "nothing": {
    "note": "line one\\nline two"
  },
  "tags": ["a", "b", "c", 9007199254740993]
}
`);
});

test("refuses duplicate keys and bad numbers without losing data", async ({ app }) => {
  await app.open("sample.json", SAMPLE);
  const { page } = app;
  await app.row("name").locator(".key").dblclick();
  await page.getByRole("textbox", { name: "Key", exact: true }).fill("id");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("already exists");
  await page.keyboard.press("Escape");
  await app.row("price").locator(".value").dblclick();
  await page.getByRole("textbox", { name: "Value", exact: true }).fill("01");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("Enter a number");
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Unsaved changes")).toHaveCount(0);
});

test("finds keys and values inside collapsed branches", async ({ app }) => {
  await app.open("deep.json", JSON.stringify({ list: Array.from({ length: 3000 }, (_, i) => ({ code: `item-${i}` })) }));
  const { page } = app;
  await app.command("viewTree");
  await app.command("find");
  await page.keyboard.type("ITEM-2999");
  await expect(page.locator(".count")).toHaveText("1");
  await page.keyboard.press("Enter");
  await expect(app.row("item-2999")).toBeVisible();
  await expect(app.row("item-2999")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".status .path")).toHaveText("$.list[2999].code");
});
