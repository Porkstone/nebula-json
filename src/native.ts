export type Theme = "system" | "light" | "dark";
export type View = "tree" | "split" | "text";
export type Encoding = "utf8" | "utf8bom" | "utf16le";

export interface FileInfo {
  id: string;
  name: string;
  path: string;
  encoding: Encoding;
  eol: "lf" | "crlf";
}
export interface FileContent extends FileInfo {
  mixedEol: boolean;
  text: string;
}
export interface ChangedFile extends FileContent {
  stamp: string;
}
export type OpenedFile =
  | FileContent
  | { id: string; alreadyOpen: true }
  | { error: string };
export type SaveResult =
  | { file: FileInfo }
  | { conflict: true }
  | { canceled: true }
  | { error: string };

export interface Native {
  platform: string;
  ready(): Promise<{ version: string; theme: Theme; view: View }>;
  openFiles(): Promise<void>;
  openDropped(files: File[]): Promise<void>;
  save(request: { id: string; text: string; force?: boolean }): Promise<SaveResult>;
  saveAs(request: { id: string | null; name: string; text: string }): Promise<SaveResult>;
  closeFile(id: string): void;
  acceptChange(change: Omit<ChangedFile, "text">): void;
  askUnsaved(name: string): Promise<"save" | "discard" | "cancel">;
  askOverwrite(name: string): Promise<"overwrite" | "cancel">;
  copy(text: string): Promise<void>;
  setDirty(dirty: boolean): void;
  finishClose(proceed: boolean): void;
  savePreferences(preferences: { theme: Theme; view: View }): void;
  onFile(callback: (file: OpenedFile) => void): () => void;
  onChanged(callback: (file: ChangedFile) => void): () => void;
  onCommand(callback: (command: string) => void): () => void;
  onCloseRequest(callback: () => void): () => void;
}

declare global {
  interface Window {
    nebula: Native;
  }
}

export const native = window.nebula;
