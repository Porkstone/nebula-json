import { test as base, _electron, expect, type ElectronApplication, type Page } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");

export interface App {
  electron: ElectronApplication;
  page: Page;
  folder: string;
  errors: string[];
  /** Runs a menu command, as its keyboard shortcut would. */
  command(id: string): Promise<void>;
  /** Writes a file and opens it as if picked in the Open dialog. */
  open(name: string, content: string | Buffer): Promise<string>;
  answerSave(filename: string): Promise<void>;
  /** Queues message box answers by button index and records the messages. */
  answerMessages(...responses: number[]): Promise<void>;
  messages(): Promise<string[]>;
  row(name: string | RegExp): ReturnType<Page["locator"]>;
  text(): Promise<string>;
  close(): Promise<void>;
}

async function launch(folder: string, args: string[] = []): Promise<App> {
  // NEBULA_TEST_EXECUTABLE points at a packaged build; otherwise run the source.
  const packaged = process.env.NEBULA_TEST_EXECUTABLE;
  // An unpacked Electron on Linux has no setuid sandbox helper; an installed app does.
  const sandbox = process.platform === "linux" && !packaged ? ["--no-sandbox"] : [];
  const env = { ...process.env, NEBULA_JSON_USER_DATA: path.join(folder, "profile") } as Record<string, string>;
  delete env.ELECTRON_RUN_AS_NODE;
  const electron = await _electron.launch({
    executablePath: packaged,
    args: [...sandbox, ...(packaged ? [] : [root]), ...args],
    cwd: folder,
    env,
    // Otherwise Playwright forces light mode and hides the app's own setting.
    colorScheme: null,
    timeout: 15_000,
  });
  const page = await electron.firstWindow();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await expect(page.getByText(/^Version \d|Valid JSON|problem|empty/i).first()).toBeVisible();

  const app: App = {
    electron,
    page,
    folder,
    errors,
    command: (id) =>
      electron.evaluate(({ Menu }, item) => Menu.getApplicationMenu()!.getMenuItemById(item)!.click(), id),
    async open(name, content) {
      const filename = path.join(folder, name);
      fs.writeFileSync(filename, content);
      await electron.evaluate(({ dialog }, file) => {
        dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [file] })) as never;
      }, filename);
      await app.command("open");
      await expect(page.getByRole("tab", { name })).toHaveAttribute("aria-selected", "true");
      return filename;
    },
    answerSave: (filename) =>
      electron.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = (async () => ({ canceled: !filePath, filePath })) as never;
      }, filename),
    answerMessages: (...responses) =>
      electron.evaluate(({ dialog }, queue) => {
        const log: string[] = ((globalThis as any).messageLog = []);
        dialog.showMessageBox = (async (_window: unknown, options: { message: string; cancelId: number }) => {
          log.push(options.message);
          return { response: queue.shift() ?? options.cancelId };
        }) as never;
      }, responses),
    messages: () => electron.evaluate(() => (globalThis as any).messageLog ?? []),
    row: (name) => page.getByRole("treeitem").filter({ hasText: name }).first(),
    text: () => page.evaluate(() => (document.querySelector(".cm-content") as HTMLElement).innerText),
    async close() {
      // Skip the unsaved-changes question when a test leaves edits behind.
      await electron
        .evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((window) => window.destroy()))
        .catch(() => {});
      await electron.close();
    },
  };
  return app;
}

type Start = (args?: string[]) => Promise<App>;

export const test = base.extend<{ folder: string; start: Start; app: App }>({
  folder: async ({}, use) => {
    // The real path, because macOS and Windows temp folders are often aliases.
    const folder = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "nebula-json-e2e-")));
    await use(folder);
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  },
  /** Launches the app, and always closes it, even when the test fails. */
  start: async ({ folder }, use) => {
    const apps: App[] = [];
    await use(async (args) => {
      const app = await launch(folder, args);
      apps.push(app);
      return app;
    });
    await Promise.all(apps.map((app) => app.close()));
    expect(apps.flatMap((app) => app.errors)).toEqual([]);
  },
  app: async ({ start }, use) => use(await start()),
});
export { expect };
