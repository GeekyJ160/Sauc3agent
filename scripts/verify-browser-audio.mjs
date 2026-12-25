#!/usr/bin/env node
import { build } from "vite";
import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve, join } from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const manual = args.includes("--manual");
const headed = args.includes("--headed");
const option = (name) =>
  args
    .find((v) => v.startsWith(`--${name}=`))
    ?.split("=")
    .slice(1)
    .join("=");
const allowed = /^(--manual|--headed|--channel=(chrome|msedge)|--executable=.+|--port=\d+)$/;
if (args.some((v) => !allowed.test(v)))
  throw new Error("Unknown argument. See docs/browser-audio-verification.md");
const out = join(root, ".audio-verification");
await mkdir(out, { recursive: true });
let server, browser;
const reportPath = join(out, "results.json");
const startedAt = new Date().toISOString();
const sourceHashes = {};
for (const file of [
  "engine.ts",
  "gain.ts",
  "stage-meter.ts",
  "analyze.ts",
  "model.ts",
  "presets.ts",
  "store.ts",
  "prompt.ts",
]) {
  sourceHashes[`src/lib/sauc3/${file}`] = createHash("sha256")
    .update(await readFile(join(root, "src/lib/sauc3", file)))
    .digest("hex");
}
const metadata = {
  startedAt,
  host: { platform: os.platform(), arch: os.arch(), node: process.version },
  sourceHashes,
  expectedBrowserCases: 14,
  requestedChannel: option("channel") || "playwright-chromium",
  hardware: { microphone: "NOT RUN", listening: "NOT RUN", windowsDevices: "NOT RUN" },
};
try {
  await build({
    configFile: false,
    root,
    logLevel: "warn",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    resolve: { alias: { "@": resolve(root, "src") } },
    build: {
      outDir: join(out, "web"),
      emptyOutDir: true,
      minify: false,
      lib: {
        entry: join(root, "tests/browser-audio/manual.js"),
        formats: ["es"],
        fileName: () => "harness.js",
      },
    },
  });
  const html = await readFile(join(root, "tests/browser-audio/index.html"));
  const js = await readFile(join(out, "web/harness.js"));
  server = createServer((req, res) => {
    const pathname = new URL(req.url, "http://localhost").pathname;
    if (req.method !== "GET" || !["/", "/harness.js", "/favicon.ico"].includes(pathname)) {
      res.writeHead(404).end();
      return;
    }
    if (pathname === "/favicon.ico") {
      res.writeHead(204).end();
      return;
    }
    res.setHeader("cache-control", "no-store");
    res.setHeader(
      "content-type",
      pathname === "/harness.js" ? "text/javascript" : "text/html; charset=utf-8",
    );
    res.end(pathname === "/harness.js" ? js : html);
  });
  // Loopback only: this diagnostic server does not expose the repository.
  await new Promise((yes, no) => {
    server.once("error", no);
    server.listen(Number(option("port") || 0), "127.0.0.1", yes);
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  if (manual) {
    console.log(
      `Manual audio verification: ${url}\nOpen this address in Edge or Chrome on this computer. Ctrl+C stops the server.\nNo device or listening result is marked passed automatically.`,
    );
    await new Promise((resolve) => {
      process.once("SIGINT", resolve);
      process.once("SIGTERM", resolve);
    });
  } else {
    browser = await chromium.launch({
      headless: !headed,
      ...(option("channel") ? { channel: option("channel") } : {}),
      ...(option("executable") ? { executablePath: option("executable") } : {}),
      args: ["--autoplay-policy=no-user-gesture-required"],
    });
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    await page.goto(url);
    await page.waitForFunction(() => window.audioVerification);
    await page.getByRole("button", { name: "Run automated DSP checks", exact: true }).click();
    await page.waitForFunction(() => window.audioVerificationResult, {}, { timeout: 180_000 });
    const result = await page.evaluate(() => window.audioVerificationResult);
    const report = {
      ...metadata,
      browserVersion: browser.version(),
      ...result,
      consoleErrors: errors,
      status: result.failed || errors.length ? "failed" : "passed",
    };
    await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n");
    console.log(
      JSON.stringify(
        {
          status: report.status,
          passed: result.passed,
          failed: result.failed,
          consoleErrors: errors,
          report: reportPath,
        },
        null,
        2,
      ),
    );
    process.exitCode = report.status === "passed" ? 0 : 1;
  }
} catch (error) {
  const report = { ...metadata, status: "blocked", error: String(error.stack || error) };
  await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n");
  console.error(
    `Audio verification blocked. No browser pass is claimed.\n${error.message}\nReport: ${reportPath}`,
  );
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
}
