import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

const bytes = {
  jpeg: [0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1],
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13],
  gif: [..."GIF89a"].map((c) => c.charCodeAt(0)).concat([1, 0, 1, 0, 0, 0]),
  webp: [0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50],
  heic: [0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63],
};

/** `files` maps a uri to its bytes kind and real size; `put` answers the upload. */
function setup({ files, put = () => ({ status: 200, body: "" }), dimensions = [800, 600] }) {
  const calls = { presign: [], put: [], manipulate: 0 };
  const FileSystem = {
    EncodingType: { Base64: "base64" }, FileSystemUploadType: { BINARY_CONTENT: 0 },
    readAsStringAsync: async (uri, options) => {
      assert.deepEqual(options, { encoding: "base64", position: 0, length: 12 });
      return Buffer.from(bytes[files[uri].kind]).toString("base64");
    },
    getInfoAsync: async (uri) => ({ exists: true, size: files[uri].size }),
  };
  class Xhr {
    upload = {};
    open(_method, url) { this.url = url; }
    setRequestHeader(_name, value) { this.type = value; }
    send(blob) {
      calls.put.push({ url: this.url, type: this.type, size: blob.size });
      const answer = put(calls.put.length);
      this.status = answer.status; this.responseText = answer.body;
      queueMicrotask(() => this.onload());
    }
  }
  const cache = new Map();
  const load = (name) => {
    if (cache.has(name)) return cache.get(name);
    const module = { exports: {} };
    cache.set(name, module.exports);
    const code = ts.transpileModule(readFileSync(new URL(`./${name}.ts`, import.meta.url), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    vm.runInThisContext(`(function(require,module,exports,fetch,XMLHttpRequest){${code}\n})`)((specifier) => {
      if (specifier === "expo-file-system/legacy") return FileSystem;
      if (specifier === "react-native") return { Image: { getSize: (_uri, done) => done(...dimensions) } };
      if (specifier === "expo-image-manipulator") return {
        SaveFormat: { PNG: "png", JPEG: "jpeg" },
        manipulateAsync: async () => { calls.manipulate++; return { uri: "file:///compressed", width: 1, height: 1 }; },
      };
      if (specifier.endsWith("/api/client")) return { api: { createUploadPresign: async (payload) => {
        calls.presign.push(payload); return { upload_url: "https://unit.test/put?token=signed", storage_path: "memories/x" };
      } } };
      return load(specifier.replace("./", ""));
    }, module, module.exports, async (uri) => ({ blob: async () => ({ size: files[uri].size }) }), Xhr);
    cache.set(name, module.exports);
    return module.exports;
  };
  const upload = (asset) => load("uploadMemoryAsset").uploadMemoryAsset(
    { id: "a", type: "photo", ...asset }, () => "scope", () => {},
  );
  return { calls, upload, format: load("uploadFormat") };
}

test("a compressed photo declares the size, type and extension of the file that is actually sent", async () => {
  const s = setup({ dimensions: [4000, 3000], files: {
    "file:///big": { kind: "heic", size: 9_000_000 }, "file:///compressed": { kind: "jpeg", size: 420_000 },
  } });
  await s.upload({ uri: "file:///big", fileName: "IMG 0001.HEIC", mimeType: "image/heic", fileSize: 9_000_000 });
  assert.deepEqual(s.calls.presign, [{ file_name: "IMG-0001.jpg", content_type: "image/jpeg", folder: "memories", content_length: 420_000 }]);
  assert.deepEqual(s.calls.put, [{ url: "https://unit.test/put?token=signed", type: "image/jpeg", size: 420_000 }]);
});

for (const kind of ["webp", "gif"]) {
  test(`a ${kind} the Android picker rewrote as JPEG is uploaded as the JPEG it is`, async () => {
    const s = setup({ files: { "file:///draft": { kind: "jpeg", size: 1234 } } });
    await s.upload({ uri: "file:///draft", fileName: `resim.${kind}`, mimeType: `image/${kind}` });
    assert.equal(s.calls.presign[0].file_name, "resim.jpg");
    assert.equal(s.calls.presign[0].content_type, "image/jpeg");
    assert.equal(s.calls.put[0].type, "image/jpeg");
  });
  test(`a genuine ${kind} keeps its type`, async () => {
    const s = setup({ files: { "file:///draft": { kind, size: 1234 } } });
    await s.upload({ uri: "file:///draft", fileName: `resim.${kind}`, mimeType: `image/${kind}` });
    assert.equal(s.calls.presign[0].file_name, `resim.${kind}`);
    assert.equal(s.calls.presign[0].content_type, `image/${kind}`);
    assert.equal(s.calls.manipulate, 0);
  });
}

test("a video keeps its bytes and gets the extension of its content type", async () => {
  const s = setup({ files: { "file:///clip": { kind: "heic", size: 5000 } } });
  await s.upload({ uri: "file:///clip", type: "video", fileName: "Tatil videosu (1).MOV", mimeType: "video/quicktime" });
  assert.deepEqual(s.calls.presign[0], { file_name: "Tatil-videosu-1-.mov", content_type: "video/quicktime", folder: "memories", content_length: 5000 });
});

test("upload names satisfy the server's file name rule for every allowed type", () => {
  const { uploadFileName } = setup({ files: {} }).format;
  const serverRule = /^(?![.-])[A-Za-z0-9._-]{1,200}(?<![.-])$/;
  const extensions = { "image/jpeg": /\.jpe?g$/, "image/png": /\.png$/, "image/gif": /\.gif$/, "image/webp": /\.webp$/,
    "image/heic": /\.heic$/, "image/heif": /\.heif$/, "video/mp4": /\.mp4$/, "video/quicktime": /\.mov$/ };
  for (const [mime, extension] of Object.entries(extensions)) {
    for (const name of ["a.jpg", "media_123", "İğde ağacı.png", "..", "-.x", "a..b.jpeg", "çğş", "x".repeat(400), "foto.jfif"]) {
      const result = uploadFileName(name, mime);
      assert.match(result, serverRule); assert.match(result, extension); assert.ok(!result.includes(".."));
    }
  }
});

for (const [status, detail] of [
  [413, "Depolama alanın doldu. Yer açmak için eski anılarından bazılarını silebilirsin."],
  [429, "Çok fazla istek gönderildi. Lütfen biraz bekleyin."],
  [507, "Şu an yükleme yapılamıyor. Lütfen daha sonra tekrar dene."],
  [400, "Dosya içeriği bildirilen türle eşleşmiyor."],
]) {
  test(`an upload rejected with ${status} reports the server's Turkish text without retrying`, async () => {
    const s = setup({ files: { "file:///draft": { kind: "jpeg", size: 10 } }, put: () => ({ status, body: JSON.stringify({ detail }) }) });
    await assert.rejects(s.upload({ uri: "file:///draft", fileName: "a.jpg", mimeType: "image/jpeg" }), { message: detail, status });
    assert.equal(s.calls.put.length, 1);
  });
}

test("a proxy's non-JSON rejection never shows raw HTML for the known limits", async () => {
  for (const [status, pattern] of [[413, /çok büyük/], [429, /daha sonra/], [507, /daha sonra/]]) {
    const s = setup({ files: { "file:///draft": { kind: "jpeg", size: 10 } }, put: () => ({ status, body: "<html>limit</html>" }) });
    await assert.rejects(s.upload({ uri: "file:///draft", fileName: "a.jpg", mimeType: "image/jpeg" }), pattern);
  }
});
