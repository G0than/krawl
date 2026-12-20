#!/usr/bin/env node
/* krawl — zero-dependency multi-feature web crawler + SEO/link auditor */
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const get = (flag, def) => { const i = args.indexOf(flag); return i > -1 && args[i + 1] ? args[i + 1] : def; };
const has = (flag) => args.includes(flag);
const target = args.find((a) => /^https?:\/\//.test(a)) || args.find((a) => !a.startsWith("--") && args.indexOf(a) === 0);
if (!target || has("--help") || has("-h")) {
  console.log(`Usage: krawl <url> [options]
  --depth <n>        max crawl depth (default 3)
  --max-pages <n>    hard page cap (default 200)
  --concurrency <n>  parallel fetches (default 5)
  --delay <ms>       delay between requests (default 150)
  --out <dir>        output dir (default ./krawl-out)
  --no-robots        ignore robots.txt
  --external         also check external links (status only, no crawl)
  --sitemap          write sitemap.xml into out dir
  --ua <string>      custom user agent`);
  process.exit(target ? 0 : 1);
}

const startUrl = new URL(target.startsWith("http") ? target : "https://" + target);
const OPT = {
  depth: parseInt(get("--depth", "3"), 10) || 0,
  maxPages: parseInt(get("--max-pages", "200"), 10) || 200,
  concurrency: Math.max(1, parseInt(get("--concurrency", "5"), 10) || 1),
  delay: parseInt(get("--delay", "150"), 10) || 0,
  out: get("--out", "./krawl-out"),
  robots: !has("--no-robots"),
  external: has("--external"),
  ua: get("--ua", "krawl/1.0 (+https://github.com/G0than/krawl)"),
};
const origin = startUrl.origin;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- robots.txt (basic) ---------- */
async function loadRobots() {
  const rules = [];
  if (!OPT.robots) return rules;
  try {
    const res = await fetch(new URL("/robots.txt", origin), { headers: { "User-Agent": OPT.ua } });
    if (!res.ok) return rules;
    let star = false;
    for (const line of (await res.text()).split(/\r?\n/)) {
      const m = line.match(/^\s*(user-agent|disallow)\s*:\s*(.*)$/i);
      if (!m) continue;
      if (m[1].toLowerCase() === "user-agent") star = m[2].trim() === "*";
      else if (star && m[2].trim()) rules.push(m[2].trim());
    }
  } catch { /* ignore */ }
  return rules;
}
const blocked = (url, rules) => rules.some((r) => url.pathname.startsWith(r));

/* ---------- extraction ---------- */
const decode = (s) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
function parsePage(html, base) {
  const pick = (re) => { const m = html.match(re); return m ? decode(m[1].trim()) : ""; };
  const title = pick(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const metaDesc = pick(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i)
    || pick(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
  const h1 = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => m[1].replace(/<[^>]+>/g, "").trim());
  const links = [...html.matchAll(/<a\s[^>]*href=["']([^"']+)["']/gi)].map((m) => m[1]);
  const images = [...html.matchAll(/<img\s[^>]*>/gi)].map((m) => {
    const tag = m[0];
    const src = (tag.match(/src=["']([^"']+)["']/i) || [])[1] || "";
    const alt = (tag.match(/alt=["']([^"']*)["']/i) || [])[1];
    return { src: src ? new URL(decode(src), base).href : "", alt: alt === undefined ? null : decode(alt) };
  });
  return { title, metaDesc, h1, links, images };
}
const normalize = (href, base) => {
  try {
    const u = new URL(decode(href), base);
    if (!/^https?:$/.test(u.protocol)) return null;
    u.hash = "";
    return u.href;
  } catch { return null; }
};

/* ---------- crawl ---------- */
async function main() {
  const t0 = Date.now();
  const robots = await loadRobots();
  const seen = new Set();
  const queue = [{ url: startUrl.href, depth: 0 }];
  const pages = [];
  const broken = [];
  const externalChecked = new Map();
  const issues = [];
  let titleSeen = new Map();

  async function fetchPage(url) {
    const res = await fetch(url, { headers: { "User-Agent": OPT.ua }, redirect: "follow" });
    const type = res.headers.get("content-type") || "";
    const body = type.includes("text/html") ? await res.text() : "";
    return { status: res.status, finalUrl: res.url, type, body, ms: 0 };
  }

  async function process(item) {
    const started = Date.now();
    let r;
    try { r = await fetchPage(item.url); }
    catch (e) {
      broken.push({ url: item.url, status: "ERR", error: e.message, fromDepth: item.depth });
      return;
    }
    const page = { url: item.url, finalUrl: r.finalUrl, status: r.status, depth: item.depth, ms: Date.now() - started, linksOut: 0 };
    if (r.status >= 400) broken.push({ url: item.url, status: r.status, fromDepth: item.depth });
    if (r.body) {
      const p = parsePage(r.body, r.finalUrl);
      Object.assign(page, { title: p.title, metaDescription: p.metaDesc, h1: p.h1, images: p.images.length });
      if (!p.title) issues.push({ url: item.url, issue: "missing <title>" });
      if (!p.metaDesc) issues.push({ url: item.url, issue: "missing meta description" });
      if (!p.h1.length) issues.push({ url: item.url, issue: "missing <h1>" });
      if (p.h1.length > 1) issues.push({ url: item.url, issue: `multiple <h1> (${p.h1.length})` });
      if (p.title) {
        if (titleSeen.has(p.title)) issues.push({ url: item.url, issue: `duplicate title (also on ${titleSeen.get(p.title)})` });
        else titleSeen.set(p.title, item.url);
      }
      const noAlt = p.images.filter((i) => i.alt === null).length;
      if (noAlt) issues.push({ url: item.url, issue: `${noAlt} image(s) without alt attribute` });
      const emptyAlt = p.images.filter((i) => i.alt === "").length;
      if (emptyAlt) issues.push({ url: item.url, issue: `${emptyAlt} image(s) with empty alt` });
      if (item.depth < OPT.depth) {
        for (const href of p.links) {
          const u = normalize(href, r.finalUrl);
          if (!u) continue;
          if (new URL(u).origin === origin) {
            page.linksOut++;
            if (!seen.has(u) && !blocked(new URL(u), robots) && seen.size < OPT.maxPages) {
              seen.add(u); queue.push({ url: u, depth: item.depth + 1 });
            }
          } else if (OPT.external && !externalChecked.has(u)) {
            externalChecked.set(u, true);
            queue.push({ url: u, depth: item.depth + 1, externalOnly: true });
          }
        }
      }
    }
    pages.push(page);
  }

  seen.add(startUrl.href);
  const workers = Array.from({ length: OPT.concurrency }, async () => {
    while (queue.length && pages.length < OPT.maxPages) {
      const item = queue.shift();
      if (item.externalOnly) {
        try {
          const res = await fetch(item.url, { method: "HEAD", headers: { "User-Agent": OPT.ua }, redirect: "follow" });
          if (res.status >= 400) broken.push({ url: item.url, status: res.status, external: true });
        } catch (e) { broken.push({ url: item.url, status: "ERR", error: e.message, external: true }); }
        pages.push({ url: item.url, status: "external-checked", depth: item.depth });
      } else {
        await process(item);
      }
      if (OPT.delay) await sleep(OPT.delay);
    }
  });
  await Promise.all(workers);

  /* ---------- report ---------- */
  mkdirSync(OPT.out, { recursive: true });
  const report = {
    tool: "krawl 1.0.0", target: startUrl.href, origin,
    crawledAt: new Date().toISOString(), durationMs: Date.now() - t0,
    options: OPT, totals: { pages: pages.length, broken: broken.length, issues: issues.length },
    pages, brokenLinks: broken, seoIssues: issues,
  };
  writeFileSync(join(OPT.out, "report.json"), JSON.stringify(report, null, 2));
  if (has("--sitemap")) {
    const urls = pages.filter((p) => typeof p.status === "number" && p.status < 400)
      .map((p) => `  <url><loc>${p.finalUrl || p.url}</loc></url>`).join("\n");
    writeFileSync(join(OPT.out, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
  }
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const html = `<!doctype html><meta charset=utf-8><title>krawl report — ${esc(origin)}</title>
<style>body{font-family:system-ui;margin:24px;background:#0f1115;color:#e8ecf3}table{border-collapse:collapse;width:100%;margin:12px 0 28px}th,td{border:1px solid #2a3040;padding:6px 10px;text-align:left;font-size:14px}th{background:#171c28}code{color:#9ecbff}</style>
<h1>krawl report — ${esc(origin)}</h1><p>Crawled ${report.totals.pages} pages in ${report.durationMs} ms · ${report.totals.broken} broken · ${report.totals.issues} SEO issues · ${new Date(report.crawledAt).toLocaleString()}</p>
<h2>Broken links</h2><table><tr><th>URL</th><th>Status</th></tr>${broken.map((b) => `<tr><td><code>${esc(b.url)}</code></td><td>${esc(b.status)}</td></tr>`).join("") || "<tr><td colspan=2>None 🎉</td></tr>"}</table>
<h2>SEO issues</h2><table><tr><th>Page</th><th>Issue</th></tr>${issues.map((i) => `<tr><td><code>${esc(i.url)}</code></td><td>${esc(i.issue)}</td></tr>`).join("") || "<tr><td colspan=2>None 🎉</td></tr>"}</table>
<h2>Pages</h2><table><tr><th>Status</th><th>URL</th><th>Title</th><th>Links out</th></tr>${pages.map((p) => `<tr><td>${esc(p.status)}</td><td><code>${esc(p.url)}</code></td><td>${esc(p.title || "")}</td><td>${p.linksOut || 0}</td></tr>`).join("")}</table>`;
  writeFileSync(join(OPT.out, "report.html"), html);

  console.log(`\n🕷️  krawl → ${startUrl.href}`);
  console.log(`   Pages crawled : ${report.totals.pages}`);
  console.log(`   Broken links  : ${report.totals.broken}`);
  console.log(`   SEO issues    : ${report.totals.issues}`);
  console.log(`   Time          : ${report.durationMs} ms`);
  console.log(`   Reports       : ${OPT.out}/report.json · report.html${has("--sitemap") ? " · sitemap.xml" : ""}\n`);
  broken.slice(0, 10).forEach((b) => console.log(`   ✖ ${b.status}  ${b.url}`));
}
main().catch((e) => { console.error("krawl failed:", e.message); process.exit(1); });
