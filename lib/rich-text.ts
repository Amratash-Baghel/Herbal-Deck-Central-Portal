/**
 * Tiny, dependency-free rich-text sanitiser for task descriptions.
 *
 * The editor only produces basic inline formatting (bold / italic / underline /
 * strikethrough) and lists, so we keep a strict allowlist of tags and strip
 * EVERYTHING else — all attributes, all other tags (including <script>, <img>,
 * <a>, event handlers, styles). Whatever survives is safe to render with
 * dangerouslySetInnerHTML. Runs on the server (on save) so the stored value is
 * always clean, regardless of what the client sent.
 */

const ALLOWED = new Set([
  "b", "strong", "i", "em", "u", "s", "strike", "br", "p", "div",
  "ul", "ol", "li",
]);

// Normalise a couple of legacy tags the editor may emit.
const TAG_ALIAS: Record<string, string> = { strike: "s" };

// A tag can't contain another `<`, so markup can never be assembled across a
// removed tag (`<<img>img onerror=…>` used to collapse into a live <img>).
const TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^<>]*>/g;
// Text between tags: every stray < and > becomes an entity, so nothing left
// over can be parsed as markup. `&` is left alone: an entity in text content
// decodes to a character, never to a tag.
const escapeText = (s: string) => s.replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function sanitizeRichText(input: string | null | undefined): string {
  if (!input) return "";
  // Drop script/style blocks with their contents, then rebuild in one pass:
  // allowlisted tags become bare tags (attributes always removed), other tags
  // are dropped, and the text between them is escaped.
  const source = input
    .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .slice(0, 20000); // hard length cap

  let out = "";
  let last = 0;
  for (const m of source.matchAll(TAG)) {
    out += escapeText(source.slice(last, m.index));
    const tag = m[2].toLowerCase();
    if (ALLOWED.has(tag)) out += `<${m[1]}${TAG_ALIAS[tag] ?? tag}>`;
    last = m.index + m[0].length;
  }
  out += escapeText(source.slice(last));
  return out.trim();
}

/**
 * Plain-text preview of rich content (for line-clamped card previews and any
 * place that shouldn't render markup). Strips tags and collapses whitespace.
 */
export function richTextToPlain(input: string | null | undefined): string {
  if (!input) return "";
  return input
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

/** True if the (sanitised) content actually contains formatting markup. */
export function hasMarkup(input: string | null | undefined): boolean {
  return Boolean(input && /<[a-z]/i.test(input));
}
