export interface DroppedFileEntry {
  relativePath: string;
  file: File;
}

export type ClassifiedDrop =
  | { kind: 'apk'; file: File }
  | { kind: 'zip'; file: File }
  | { kind: 'ipa'; fileName: string }
  | { kind: 'wasm-folder'; folderName: string; files: DroppedFileEntry[] }
  | { kind: 'gradle-folder'; folderName: string }
  | { kind: 'unsupported'; message: string };

async function readAllDirectoryEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  const entries: FileSystemEntry[] = [];
  while (true) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (!batch.length) break;
    entries.push(...batch);
  }
  return entries;
}

async function traverseEntry(entry: FileSystemEntry, prefix = ''): Promise<DroppedFileEntry[]> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => {
      (entry as FileSystemFileEntry).file(resolve, reject);
    });
    return [{ relativePath: prefix ? `${prefix}/${entry.name}` : entry.name, file }];
  }
  if (entry.isDirectory) {
    const dirReader = (entry as FileSystemDirectoryEntry).createReader();
    const children = await readAllDirectoryEntries(dirReader);
    const out: DroppedFileEntry[] = [];
    for (const child of children) {
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      out.push(...(await traverseEntry(child, nextPrefix)));
    }
    return out;
  }
  return [];
}

export async function classifyDropEvent(dataTransfer: DataTransfer): Promise<ClassifiedDrop> {
  const items = Array.from(dataTransfer.items || []);
  const entries = items
    .map((item) => item.webkitGetAsEntry?.())
    .filter((e): e is FileSystemEntry => Boolean(e));

  // Directory dropped
  if (entries.length === 1 && entries[0].isDirectory) {
    const rootEntry = entries[0] as FileSystemDirectoryEntry;
    const reader = rootEntry.createReader();
    const topChildren = await readAllDirectoryEntries(reader);
    const topNames = new Set(topChildren.map((c) => c.name.toLowerCase()));

    if (
      topNames.has('gradlew') ||
      topNames.has('gradlew.bat') ||
      topNames.has('settings.gradle.kts') ||
      topNames.has('settings.gradle')
    ) {
      return { kind: 'gradle-folder', folderName: rootEntry.name };
    }

    const files = await traverseEntry(rootEntry, '');
    if (files.some((f) => f.relativePath.toLowerCase().endsWith('index.html'))) {
      return { kind: 'wasm-folder', folderName: rootEntry.name, files };
    }

    return {
      kind: 'unsupported',
      message: `Folder "${rootEntry.name}" does not contain index.html (Wasm build) or gradlew (KMP Gradle project).`,
    };
  }

  const file = dataTransfer.files?.[0];
  if (!file) {
    return { kind: 'unsupported', message: 'No file or folder detected in drop.' };
  }

  const lower = file.name.toLowerCase();
  if (lower.endsWith('.apk')) return { kind: 'apk', file };
  if (lower.endsWith('.zip')) return { kind: 'zip', file };
  if (lower.endsWith('.ipa') || lower.endsWith('.app')) return { kind: 'ipa', fileName: file.name };

  return {
    kind: 'unsupported',
    message: `Unsupported file "${file.name}". Drop an .apk (Android), .zip / build folder (iOS Wasm), or KMP Gradle project folder.`,
  };
}
