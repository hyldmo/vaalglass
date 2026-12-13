import { z } from "zod";
import keywords from "./data/poe2-keywords.json";
import { blockStart, filterLines } from "./filter";

const repository = "NeverSinkDev/NeverSink-Filter-for-PoE2";
const api = `https://api.github.com/repos/${repository}`;
const raw = `https://raw.githubusercontent.com/${repository}`;
const ttl = 6 * 60 * 60;
const userAgent = "vaalglass";
const releaseSchema = z.object({
  tag_name: z.string(),
  name: z.string().nullable(),
  published_at: z.string(),
  html_url: z.string(),
});
const contentsSchema = z.array(
  z.object({ name: z.string(), type: z.string() }),
);

export const fetchArguments = z.object({
  strictness: z.string().default("4-VERY-STRICT"),
  base_style: z.string().default("NORMAL"),
  ref: z.string().default("main"),
  refresh_cache: z.boolean().default(false),
});
type FetchArguments = z.infer<typeof fetchArguments>;

export function neverSink(
  origin: string,
  ctx: Pick<ExecutionContext, "waitUntil">,
  token?: string,
) {
  async function cachedText(
    key: string,
    refresh: boolean,
    load: () => Promise<string>,
  ) {
    const url = new URL(`/_neversink/${key}`, origin).href;
    const { default: cache } = caches as CacheStorage & {
      readonly default: Cache;
    };
    if (!refresh) {
      const entry = await cache.match(url);
      if (entry) return { text: await entry.text(), cached: true };
    }
    const text = await load();
    const entry = new Response(text, {
      headers: { "Cache-Control": `public, max-age=${ttl}` },
    });
    ctx.waitUntil(cache.put(url, entry).catch(() => {}));
    return { text, cached: false };
  }

  async function get(url: string, headers: HeadersInit) {
    const response = await fetch(url, {
      headers,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 403 || response.status === 429) {
        throw new Error(
          "GitHub rejected the request. For rate limits, configure the GITHUB_TOKEN Worker secret.",
        );
      }
      throw new Error(`NeverSink returned HTTP ${response.status} for ${url}.`);
    }
    return response;
  }

  async function list(refresh: boolean) {
    const { text, cached } = await cachedText("index", refresh, async () => {
      const headers = {
        Accept: "application/vnd.github+json",
        "User-Agent": userAgent,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      };
      const [release, contents] = await Promise.all([
        get(`${api}/releases/latest`, headers).then(async (response) =>
          releaseSchema.parse(await response.json()),
        ),
        get(`${api}/contents`, headers).then(async (response) =>
          contentsSchema.parse(await response.json()),
        ),
      ]);
      return JSON.stringify({
        repository,
        latest_tag: release.tag_name,
        release_name: release.name ?? "",
        published_at: release.published_at,
        release_url: release.html_url,
        strictness_levels: keywords.strictness_levels,
        strictness_files: contents
          .filter(
            ({ name, type }) => type === "file" && name.endsWith(".filter"),
          )
          .map(({ name }) => name)
          .sort(),
        style_folders: [
          "NORMAL",
          ...contents
            .filter(
              ({ name, type }) => type === "dir" && name.startsWith("(STYLE) "),
            )
            .map(({ name }) => name.slice(8))
            .sort(),
        ],
      });
    });
    return { ...JSON.parse(text), cached };
  }

  async function fetchFilter(input: FetchArguments) {
    const strictness = input.strictness.trim().toUpperCase();
    const base_style = input.base_style.trim().toUpperCase();
    const ref = input.ref.trim() || "main";
    if (!keywords.strictness_levels.includes(strictness)) {
      throw new Error(
        `Unsupported strictness '${strictness}'. Expected ${keywords.strictness_levels.join(", ")}.`,
      );
    }
    if (!keywords.neversink_styles.includes(base_style)) {
      throw new Error(
        `Unsupported style '${base_style}'. Expected ${keywords.neversink_styles.join(", ")}.`,
      );
    }
    if (
      ref
        .split("/")
        .some((segment) => !segment || segment === "." || segment === "..")
    ) {
      throw new Error("Expected a valid Git ref.");
    }

    const style =
      base_style === "NORMAL"
        ? ""
        : `${encodeURIComponent(`(STYLE) ${base_style}`)}/`;
    const suffix = style ? ` (${base_style.toLowerCase()}) ` : "";
    const file = encodeURIComponent(
      `NeverSink's filter 2 - ${strictness}${suffix}.filter`,
    );
    const path = `${encodeURIComponent(ref)}/${style}${file}`;
    const source_url = `${raw}/${path}`;
    const result = await cachedText(
      `raw/${path}`,
      input.refresh_cache,
      async () => (await get(source_url, { "User-Agent": userAgent })).text(),
    );
    return { ...result, source_url, strictness, base_style, ref };
  }

  async function resolve(source: string) {
    const value = source.trim();
    if (!value) throw new Error("Filter input is empty.");
    if (!/^neversink:/i.test(value)) return source;
    const [, strictness, base_style, ref, extra] = value.split(":");
    if (extra !== undefined)
      throw new Error("Expected neversink:<strictness>[:<style>[:<ref>]].");
    return (
      await fetchFilter(
        fetchArguments.parse({
          strictness: strictness || undefined,
          base_style: base_style || undefined,
          ref: ref || undefined,
        }),
      )
    ).text;
  }

  async function describeFilter(input: FetchArguments) {
    const { text: filter_text, ...details } = await fetchFilter(input);
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(filter_text),
    );
    const sha256 = [...new Uint8Array(digest)]
      .map((value) => value.toString(16).padStart(2, "0"))
      .join("");
    const lines = filterLines(filter_text);
    const block_count = lines.reduce(
      (count, line) => count + Number(blockStart.test(line)),
      0,
    );
    return {
      ...details,
      filter_text,
      sha256,
      line_count: lines.length,
      block_count,
    };
  }

  return { list, resolve, describeFilter };
}
