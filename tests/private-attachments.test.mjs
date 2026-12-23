import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

// Execute the real route and Drive adapter with synthetic credentials and no network.
function load(file, modules, fetch) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports, require(name) { assert.ok(Object.hasOwn(modules, name)); return modules[name]; },
    URLSearchParams, Headers, fetch,
    process: { env: { GOOGLE_CLIENT_ID: "fake", GOOGLE_CLIENT_SECRET: "fake", GOOGLE_REFRESH_TOKEN: "fake" } },
  });
  return exports;
}

test("large Drive attachments stay private and support authenticated range reads", async () => {
  const chat = "11111111-1111-1111-1111-111111111111";
  let reads = 0;
  const drive = load("../lib/google-drive.ts", { "server-only": {} }, async (url, init) => {
    if (url.startsWith("https://oauth2.googleapis.com/")) {
      return Response.json({ access_token: "test", expires_in: 3600 });
    }
    assert.equal(init.method ?? "GET", "GET");
    reads++;
    if (url.includes("?fields=")) return Response.json({
      name: "video.mp4", mimeType: "video/mp4", size: "9000000",
      appProperties: { conversationId: chat, uploadedBy: "member" },
    });
    assert.equal(init.headers.Range, "bytes=0-2");
    return new Response("abc", { status: 206, headers: { "content-range": "bytes 0-2/9000000" } });
  });
  let member = false;
  const route = load("../app/api/chat-files/route.ts", {
    "next/server": { NextResponse: Response }, "@/lib/chat-attachments": {},
    "@/lib/google-drive": drive, "./participant": { chatParticipant: async () => member },
    "@/lib/auth": { getProfile: async () => null },
  });
  const request = {
    nextUrl: new URL("https://example.invalid/api/chat-files?path=" + chat + "/gdrive/testfile1234.mp4"),
    headers: new Headers({ range: "bytes=0-2" }),
  };
  // Signed out: refused before the upload is read (reading it here would throw).
  assert.equal((await route.POST({})).status, 401);
  assert.equal((await route.GET(request)).status, 403);
  assert.equal(reads, 0);
  member = true;
  assert.equal((await drive.verifyUploadedFile("testfile1234", chat, "member")).size, 9000000);
  assert.equal(reads, 1);
  const res = await route.GET(request);
  assert.equal(res.status, 206);
  assert.equal(res.headers.get("content-range"), "bytes 0-2/9000000");
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.equal(await res.text(), "abc");
});
