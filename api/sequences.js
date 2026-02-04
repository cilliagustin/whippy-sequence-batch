function setCors(req, res) {
  const origin = req.headers.origin || "*";
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-WHIPPY-KEY");
}

module.exports = async (req, res) => {
  setCors(req, res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });

  const key = req.headers["x-whippy-key"];
  if (!key) return res.status(400).json({ error: "Missing X-WHIPPY-KEY header" });

  const limit = req.query.limit || "50";
  const offset = req.query.offset || "0";
  const title = req.query.title ? `&title=${encodeURIComponent(req.query.title)}` : "";

  const url = `https://api.whippy.co/v1/sequences?limit=${encodeURIComponent(limit)}&offset=${encodeURIComponent(offset)}${title}`;

  try {
    const r = await fetch(url, {
      method: "GET",
      headers: {
        accept: "application/json",
        "X-WHIPPY-KEY": key
      }
    });

    const text = await r.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }

    return res.status(r.status).json(json ?? { raw: text });
  } catch (err) {
    return res.status(500).json({ error: "Proxy error", detail: String(err) });
  }
};
