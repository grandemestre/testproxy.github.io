const fetch = require("node-fetch");
const cheerio = require("cheerio");

function rewriteUrl(target, base) {
  try {
    return `/api/proxy?url=${encodeURIComponent(new URL(target, base).href)}`;
  } catch {
    return target;
  }
}

function rewriteHtml(html, baseUrl) {
  const $ = cheerio.load(html);

  const MAP = [
    ["a", "href"],
    ["link", "href"],
    ["script", "src"],
    ["img", "src"],
    ["iframe", "src"],
    ["form", "action"]
  ];

  for (const [tag, attr] of MAP) {
    $(tag).each((_, el) => {
      const val = $(el).attr(attr);
      if (!val) return;

      if (/google\.com|gstatic\.com/.test(val)) return;

      $(el).attr(attr, rewriteUrl(val, baseUrl));
    });
  }

  return $.html();
}

module.exports = async (req, res) => {
  const target = req.query.url;

  if (!target) {
    res.setHeader("Content-Type", "text/html");
    res.status(200).send(`
      <form>
        <input name="url" style="width:400px" placeholder="https://example.com" />
        <button>Acessar</button>
      </form>
    `);
    return;
  }

  try {
    const upstream = await fetch(target, {
      headers: {
        "User-Agent": req.headers["user-agent"] || "Mozilla/5.0"
      }
    });

    const type = upstream.headers.get("content-type") || "";

    if (type.includes("text/html")) {
      const html = await upstream.text();
      const rewritten = rewriteHtml(html, target);

      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.status(200).send(rewritten);
      return;
    }

    // passthrough de assets simples
    const buffer = await upstream.buffer();
    res.setHeader("Content-Type", type);
    res.status(200).send(buffer);

  } catch (err) {
    res.status(500).send("Proxy error: " + err.message);
  }
};
