import * as FileSystem from "expo-file-system/legacy";
import { Platform } from "react-native";
import { secureStorage } from "./secureStorage";
import { subscribePrivateCacheEpoch } from "./relationshipCache";
import { createMemoryDraftStore } from "../utils/memoryDraftStore";
import { captureException } from "./observability";
import { pruneDraftFiles } from "../utils/draftFileRetention";

const directory = `${FileSystem.documentDirectory ?? ""}memory-drafts/`;
const ownsFile = (uri: string) => !!FileSystem.documentDirectory && uri.startsWith(directory) && /^[a-zA-Z0-9-]+\.(image|mp4|mov)$/.test(uri.slice(directory.length));
export const memoryDrafts = createMemoryDraftStore({
  storage: secureStorage,
  onError: (error) => captureException(error, { area: "memory-draft-cleanup" }),
  files: {
    async prune(all, retained) {
      if (!FileSystem.documentDirectory || Platform.OS === "web") return;
      const info = await FileSystem.getInfoAsync(directory);
      if (!info.exists) return;
      await pruneDraftFiles({
        names: () => FileSystem.readDirectoryAsync(directory),
        modifiedAt: async (name) => {
          const file = await FileSystem.getInfoAsync(`${directory}${name}`);
          return file.exists && !file.isDirectory && file.modificationTime != null ? file.modificationTime * 1000 : null;
        },
        remove: (name) => FileSystem.deleteAsync(`${directory}${name}`, { idempotent: true }),
      }, all, Date.now(), new Set([...retained].filter(ownsFile).map((uri) => uri.slice(directory.length))));
    },
    async retain(asset) {
      if (Platform.OS === "web" || !FileSystem.documentDirectory) throw new Error("Kalıcı medya taslağı bu cihazda kullanılamıyor.");
      if (ownsFile(asset.uri)) return asset;
      await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
      const suffix = asset.type === "video" ? (asset.mimeType === "video/quicktime" ? ".mov" : ".mp4") : ".image";
      const uri = `${directory}${asset.id.replace(/[^a-zA-Z0-9-]/g, "")}${suffix}`;
      await FileSystem.copyAsync({ from: asset.uri, to: uri });
      return { ...asset, uri };
    },
    async remove(uri) {
      if (ownsFile(uri)) {
        await FileSystem.deleteAsync(uri, { idempotent: true });
      }
    },
    async exists(uri) { return ownsFile(uri) && (await FileSystem.getInfoAsync(uri)).exists; },
  },
});

// A mounted screen is not required to close a private write generation.
subscribePrivateCacheEpoch(() => { memoryDrafts.invalidateScope(); });
