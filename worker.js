// Cloudflare Worker: hämtar en receptsida och plockar ut namn, ingredienser och instruktioner.
// Returnerar bara receptdata (inte hela sidan), och svarar bara appen på GitHub Pages.
const ALLOWED_ORIGINS = ["https://pontusdaahl.github.io"];

export default {
  async fetch(request) {
    const origin = request.headers.get("Origin") || "";
    const cors = {
      "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Content-Type": "application/json; charset=utf-8",
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: cors });

    if (!ALLOWED_ORIGINS.includes(origin)) return reply({ error: "Inte tillåtet" }, 403);

    let target;
    try { target = new URL(new URL(request.url).searchParams.get("url")); } catch { return reply({ error: "Ogiltig länk" }, 400); }
    if (!/^https?:$/.test(target.protocol)) return reply({ error: "Ogiltig länk" }, 400);

    let html;
    try {
      const res = await fetch(target.toString(), {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; ReceptImport/1.0)", "Accept": "text/html", "Accept-Language": "sv-SE,sv;q=0.9,en;q=0.8" },
        redirect: "follow",
      });
      if (!res.ok) return reply({ error: `Sidan svarade ${res.status}` }, 502);
      html = await res.text();
    } catch { return reply({ error: "Kunde inte hämta sidan" }, 502); }

    const recipe = fromJsonLd(html) || fromMicrodata(html);
    if (!recipe || !recipe.ingredients.length) return reply({ error: "Hittade inget recept på sidan" }, 404);
    return reply(recipe);
  },
};

const decode = s => String(s ?? "")
  .replace(/<[^>]*>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/\s+/g, " ").trim();

function findRecipe(node) {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) { for (const n of node) { const r = findRecipe(n); if (r) return r; } return null; }
  const t = node["@type"];
  if (t === "Recipe" || (Array.isArray(t) && t.includes("Recipe"))) return node;
  return findRecipe(node["@graph"]) || findRecipe(node.mainEntity) || null;
}

function steps(ins) {
  if (!ins) return [];
  if (typeof ins === "string") return decode(ins) ? [decode(ins)] : [];
  if (Array.isArray(ins)) return ins.flatMap(steps);
  if (ins.itemListElement) return steps(ins.itemListElement);
  return ins.text ? [decode(ins.text)] : ins.name ? [decode(ins.name)] : [];
}

function fromJsonLd(html) {
  const blocks = html.match(/<script[^>]*type=["']?application\/ld(?:\+|&#x2B;|&#43;)json["']?[^>]*>[\s\S]*?<\/script>/gi) || [];
  for (const b of blocks) {
    let data;
    try { data = JSON.parse(b.replace(/^<script[^>]*>/i, "").replace(/<\/script>$/i, "").trim()); } catch { continue; }
    const r = findRecipe(data);
    if (!r) continue;
    const ingredients = [].concat(r.recipeIngredient || r.ingredients || []).map(decode).filter(Boolean);
    const yieldV = [].concat(r.recipeYield || [])[0];
    return {
      name: decode(r.name),
      ingredients,
      instructions: steps(r.recipeInstructions).map((s, i, a) => (a.length > 1 ? `${i + 1}. ` : "") + s).join("\n"),
      servings: yieldV ? decode(yieldV) : "",
    };
  }
  return null;
}

function fromMicrodata(html) {
  const ingredients = [...html.matchAll(/itemprop=["'](?:recipeIngredient|ingredients)["'][^>]*>([\s\S]*?)<\/(?:li|span|p|div)>/gi)]
    .map(m => decode(m[1])).filter(Boolean);
  if (!ingredients.length) return null;
  const name = decode((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1]);
  return { name, ingredients, instructions: "", servings: "" };
}
