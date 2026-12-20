/* krawl smoke test: serves a tiny fixture site, crawls it, asserts findings. */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, rmSync } from "node:fs";

const site = createServer((req, res) => {
  const html = (body) => { res.writeHead(200, { "Content-Type": "text/html" }); res.end(body); };
  if (req.url === "/") return html(`<html><head><title>Home</title><meta name="description" content="home"></head><body><h1>Home</h1><a href="/a">A</a><a href="/missing">Broken</a><img src="/x.png"></body></html>`);
  if (req.url === "/a") return html(`<html><head><title>Home</title></head><body><p>no h1, dup title, no meta</p><a href="/">home</a></body></html>`);
  res.writeHead(404, { "Content-Type": "text/html" }); res.end("nope");
});

await new Promise((r) => site.listen(8798, r));
const proc = spawn("node", ["src/cli.js", "http://127.0.0.1:8798/", "--depth", "2", "--out", "./krawl-test-out", "--sitemap"], { stdio: "pipe" });
let out = "";
proc.stdout.on("data", (d) => (out += d));
proc.stderr.on("data", (d) => (out += d));
const code = await new Promise((r) => proc.on("close", r));
site.close();
console.log("--- crawler output (exit " + code + ") ---\n" + out);
if (code !== 0) process.exit(1);

const report = JSON.parse(readFileSync("./krawl-test-out/report.json", "utf8"));
rmSync("./krawl-test-out", { recursive: true, force: true });
const checks = [
  ["crawled >=3 pages", report.totals.pages >= 3],
  ["broken link detected", report.brokenLinks.some((b) => b.url.endsWith("/missing") && b.status === 404)],
  ["missing title/h1 issues", report.seoIssues.length >= 2],
  ["alt issue detected", report.seoIssues.some((i) => i.issue.includes("without alt"))],
];
let failed = 0;
for (const [name, ok] of checks) { console.log(ok ? "✓" : "✗", name); if (!ok) failed++; }
console.log(out.trim().split("\n").slice(-7).join("\n"));
process.exit(failed ? 1 : 0);
