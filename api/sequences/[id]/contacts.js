function setCors(req, res) {
  const origin = req.headers.origin || "*";
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-WHIPPY-KEY");
}

function safeJsonBody(req) {
  if (!req.body) return null;
  if (typeof req.body === "object") return req.body;
  try {
    return JSON.parse(req.body);
  } catch {
    return null;
  }
}

module.exports = async (req, res) => {
  setCors(req, res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const key = req.headers["x-whippy-key"];
  if (!key) return res.status(400).json({ error: "Missing X-WHIPPY-KEY header" });

  const sequenceId = req.query.id;
  if (!sequenceId) return res.status(400).json({ error: "Missing sequence id" });

  const body = safeJsonBody(req);
  if (!body) return res.status(400).json({ error: "Invalid JSON body" });

  if (!body.from || typeof body.from !== "string") {
    return res.status(400).json({ error: "Body must include from (string)" });
  }
  if (!Array.isArray(body.to)) {
    return res.status(400).json({ error: "Body must include to (array)" });
  }
  if (body.to.length < 1 || body.to.length > 4000) {
    return res.status(400).json({ error: "to must have length 1..4000" });
  }

  for (const item of body.to) {
    if (!item || typeof item !== "object") return res.status(400).json({ error: "Each to item must be an object" });
    if (!item.phone || typeof item.phone !== "string") return res.status(400).json({ error: "Each to item must include phone (string)" });
    if (item.name && typeof item.name !== "string") return res.status(400).json({ error: "If provided, name must be a string" });
    if ("default_channel_id" in item) return res.status(400).json({ error: "Do not send default_channel_id in this tool" });
  }

  const url = `https://api.whippy.co/v1/sequences/${encodeURIComponent(sequenceId)}/contacts`;

  try {
    const r = await fetch(url, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "X-WHIPPY-KEY": key
      },
      body: JSON.stringify(body)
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
