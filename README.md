# 🕷️ krawl

Fast, **zero-dependency** website crawler + SEO/link auditor (Node ≥18).

Crawls a site breadth-first, then reports broken links, missing/duplicate
titles & meta descriptions, heading problems, images without alt text —
and can generate a fresh `sitemap.xml` from what it found.

## Install & run

```bash
git clone https://github.com/G0than/krawl.git
cd krawl
node src/cli.js https://example.com --depth 3 --sitemap
```

No `npm install` needed — plain Node, built-in `fetch` only.

## Options

| Flag | Default | Meaning |
|---|---|---|
| `--depth <n>` | 3 | Max crawl depth |
| `--max-pages <n>` | 200 | Hard cap on pages |
| `--concurrency <n>` | 5 | Parallel requests |
| `--delay <ms>` | 150 | Delay between requests (be polite) |
| `--out <dir>` | `./krawl-out` | Output directory |
| `--sitemap` | off | Also write `sitemap.xml` |
| `--external` | off | Status-check external links too (no crawl) |
| `--no-robots` | off | Ignore `robots.txt` |
| `--ua <string>` | `krawl/1.0` | Custom user-agent |

## Output

- `report.json` — full machine-readable results (pages, broken links, SEO issues)
- `report.html` — human-readable report
- `sitemap.xml` — only with `--sitemap`

## Test

```bash
npm test
```

## Example (against a real site)

```bash
node src/cli.js https://bhardwajstudio.in --max-pages 25 --sitemap
```

## License

MIT
