const count = process.argv[2];
const iterations = count === undefined ? 30 : Number(count);
if ((count !== undefined && !/^[0-9]+$/.test(count)) || !Number.isSafeInteger(iterations) || iterations < 1) {
  console.error("Usage: node repro.cjs [positive safe integer trial count]");
  process.exit(1);
}

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const http = require("node:http");
const { firefox } = require("playwright");

const bytes = Buffer.alloc(457, 42);
const digest = crypto.createHash("sha256").update(bytes).digest("base64");

const html = `<!doctype html><button>Download</button><script>
const release = Promise.withResolvers();
window.releaseHeldResponse = release.resolve;
window.trace = [];
document.querySelector("button").onclick = async () => {
  const response = await fetch("/fixture", { method: "POST" });
  trace.push("native-response");
  if (new URL(location.href).searchParams.has("native")) await release.promise;
  const bytes = await response.arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  if (response.status !== 200 || btoa(String.fromCharCode(...hash)) !== response.headers.get("content-digest")) {
    throw new Error("Binary response failed verification");
  }
  trace.push("verified-bytes");
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "fixture.bin";
  anchor.hidden = true;
  document.body.append(anchor);
  anchor.click();
  trace.push("anchor-click-returned");
  anchor.remove();
  // Deliberately never revoke the URL while this page is open.
};
</script>`;

const server = http.createServer((request, response) => {
  if (request.url === "/fixture" && request.method === "POST") {
    response.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Length": bytes.length,
      "Content-Digest": digest,
    });
    response.end(bytes);
  } else {
    response.writeHead(200, { "Content-Type": "text/html;charset=utf-8" });
    response.end(html);
  }
});

(async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  const browser = await firefox.launch({ headless: true });
  const counts = { "one-shot": 0, persistent: 0, native: 0 };
  try {
    console.log("Firefox:", browser.version(), "Playwright:", require("playwright/package.json").version);
    for (let index = 0; index < iterations; index++) {
      for (const mode of Object.keys(counts)) {
        const page = await browser.newPage({ acceptDownloads: true });
        const held = Promise.withResolvers();
        const release = Promise.withResolvers();
        try {
          if (mode !== "native") {
            await page.route("**/fixture", async route => {
              const reply = await route.fetch({ maxRedirects: 0 });
              assert.equal(reply.status(), 200);
              assert.deepEqual(await reply.body(), bytes);
              held.resolve();
              await release.promise;
              await route.fulfill({ response: reply });
            }, mode === "one-shot" ? { times: 1 } : undefined);
          }
          await page.goto(origin + "/" + (mode === "native" ? "?native" : ""));
          const delivery = page.waitForEvent("download", { timeout: 5000 }).catch(error => {
            if (error.name === "TimeoutError") return null;
            throw error;
          });
          const button = page.getByRole("button");
          await button.focus();
          await page.keyboard.press("Enter");
          if (mode === "native") {
            await page.waitForFunction(() => window.trace.includes("native-response"));
            await page.evaluate(() => window.releaseHeldResponse());
          } else {
            await held.promise;
            release.resolve();
          }
          const download = await delivery;
          const trace = await page.evaluate(() => window.trace);
          assert.deepEqual(trace, ["native-response", "verified-bytes", "anchor-click-returned"]);
          if (download === null) {
            console.log("Miss:", { index, mode, trace });
          } else {
            assert.equal(download.suggestedFilename(), "fixture.bin");
            assert.deepEqual(await fs.readFile(await download.path()), bytes);
            counts[mode]++;
          }
        } finally {
          release.resolve();
          await page.close();
        }
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log({ counts, iterations });
  if (Object.values(counts).some(count => count !== iterations)) process.exitCode = 1;
})().catch(error => {
  console.error(error);
  server.close();
  process.exitCode = 1;
});
