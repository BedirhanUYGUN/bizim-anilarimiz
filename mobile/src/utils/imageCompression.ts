import { Image } from "react-native";
import * as ImageManipulator from "expo-image-manipulator";

const MAX_DIMENSION = 1920;
const QUALITY = 0.85;

const SKIP_COMPRESSION_TYPES = new Set([
  "image/gif",
  "image/webp",
]);

const PRESERVE_TRANSPARENCY_TYPES = new Set([
  "image/png",
]);

export type CompressedImage = {
  uri: string;
  width: number;
  height: number;
  mimeType: string;
};

function getImageSize(uri: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    Image.getSize(
      uri,
      (width, height) => resolve({ width, height }),
      (err) => reject(err),
    );
  });
}

export async function compressImage(uri: string, sourceMimeType: string): Promise<CompressedImage> {
  if (SKIP_COMPRESSION_TYPES.has(sourceMimeType)) {
    let width = 0;
    let height = 0;
    try {
      ({ width, height } = await getImageSize(uri));
    } catch {
      // best effort — dimensions unknown, still upload original
    }
    return { uri, width, height, mimeType: sourceMimeType };
  }

  const { width: srcW, height: srcH } = await getImageSize(uri);
  const longerSide = Math.max(srcW, srcH);

  const preserveTransparency = PRESERVE_TRANSPARENCY_TYPES.has(sourceMimeType);
  const outputFormat = preserveTransparency
    ? ImageManipulator.SaveFormat.PNG
    : ImageManipulator.SaveFormat.JPEG;
  const outputMime = preserveTransparency ? "image/png" : "image/jpeg";

  const actions: ImageManipulator.Action[] = [];
  if (longerSide > MAX_DIMENSION) {
    if (srcW >= srcH) {
      actions.push({ resize: { width: MAX_DIMENSION } });
    } else {
      actions.push({ resize: { height: MAX_DIMENSION } });
    }
  }

  if (actions.length === 0 && sourceMimeType === outputMime) {
    return { uri, width: srcW, height: srcH, mimeType: sourceMimeType };
  }

  const saveOptions: ImageManipulator.SaveOptions = preserveTransparency
    ? { format: outputFormat }
    : { compress: QUALITY, format: outputFormat };

  const result = await ImageManipulator.manipulateAsync(uri, actions, saveOptions);
  return { uri: result.uri, width: result.width, height: result.height, mimeType: outputMime };
}
