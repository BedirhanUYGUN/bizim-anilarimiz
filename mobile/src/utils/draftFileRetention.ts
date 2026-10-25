type Files = { names: () => Promise<string[]>; modifiedAt: (name: string) => Promise<number | null>; remove: (name: string) => Promise<void> };
export async function pruneDraftFiles(files: Files, all: boolean, now = Date.now(), retained = new Set<string>()) {
  for (const name of await files.names()) {
    if (!/^[a-zA-Z0-9-]+\.(image|mp4|mov)$/.test(name)) continue;
    if (retained.has(name)) continue;
    const modifiedAt = await files.modifiedAt(name);
    if (all || (modifiedAt !== null && now - modifiedAt > 7 * 86400000)) await files.remove(name);
  }
}
