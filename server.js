// server.js
const http = require("http");
const fetch = require("node-fetch");
const cheerio = require("cheerio");
const { CookieJar } = require("tough-cookie");
const fetchCookie = require("fetch-cookie");

const PORT = 8080;

// Cookie jar por sessão simples (memória)
const sessions = new Map();

function getSession(id) {
  if (!sessions.has(id)) {
    sessions.set(id, new CookieJar());
  }
  return sessions.get(id);
}

function rewriteUrl(target, base) {
  try {
    return `/proxy?url=${encodeURIComponent(new URL(target, base).href)}`;
  } catch {
    return target;
  }
}

function rewriteHtml(html, baseUrl) {
  const $ = cheerio.load(html);

  const ATTRS = [
    ["a", "href"],
    ["link", "href"],
    ["script", "src"],
    ["img", "src"],
    ["iframe", "src"],
    ["form", "action"]
  ];

  for (const [tag, attr] of ATTRS) {
    $(tag).each((_, el) => {
      const val = $(el).attr(attr);
      if (!val) return;

      // NÃO reescrever Google / reCAPTCHA
      if (/google\.com|gstatic\.com/.test(val)) return;

      const rewritten = rewriteUrl(val, baseUrl);
      $(el).attr(attr, rewritten);
    });
  }

  // CSS url()
  $("style").each((_, el) => {
    const css = $(el).html();
    if (!css) return;
    $(el).html(
      css.replace(/url\((.*?)\)/g, (m, p) => {
        const clean = p.replace(/['"]/g, "");
        if (/google\.com|gstatic\.com/.test(clean)) return m;
        return `url("${rewriteUrl(clean, baseUrl)}")`;
      })
    );
  });

  return $.html();
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (!url.pathname.startsWith("/proxy")) {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(`
      <form action="/proxy">
        <input name="url" style="width:400px" placeholder="https://example.com"/>
        <button>Acessar</button>
      </form>
    `);
    return;
  }

  const target = url.searchParams.get("url");
  if (!target) {
    res.writeHead(400);
    res.end("Missing url");
    return;
  }

  const sessionId =
    req.headers.cookie?.match(/SID=([^;]+)/)?.[1] ||
    Math.random().toString(36).slice(2);

  res.setHeader("Set-Cookie", `SID=${sessionId}; Path=/; HttpOnly`);

  const jar = getSession(sessionId);
  const client = fetchCookie(fetch, jar);

  try {
    const upstream = await client(target, {
      headers: {
        "User-Agent": req.headers["user-agent"] || "Mozilla/5.0"
      }
    });

    const contentType = upstream.headers.get("content-type") || "";

    // HTML → reescrever
    if (contentType.includes("text/html")) {
      const html = await upstream.text();
      const rewritten = rewriteHtml(html, target);

      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8"
      });
      res.end(rewritten);
      return;
    }

    // Outros assets → passthrough
    res.writeHead(upstream.status, {
      "Content-Type": contentType
    });
    upstream.body.pipe(res);
  } catch (err) {
    res.writeHead(500);
    res.end("Proxy error: " + err.message);
  }
}).listen(PORT, () => {
  console.log(`Proxy rodando em http://localhost:${PORT}`);
});
