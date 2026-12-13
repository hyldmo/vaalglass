import { RE2JS } from "re2js";
import { z } from "zod";
import keywords from "./data/poe2-keywords.json";
import starterThemes from "./data/starter-themes.json";
import {
  blockStart,
  conditionType,
  filterSections,
  validateFilter,
} from "./filter";

const channel = z.number().int().min(0).max(255);
const rgba = z.strictObject({
  r: channel,
  g: channel,
  b: channel,
  a: channel.default(255),
});
const rule = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  sample_item: z.string().default(""),
  header_regex: z.string().min(1),
  text: rgba,
  border: rgba.nullish(),
  background: rgba,
  font_size: z.number().int().min(18).max(45).nullish(),
  minimap_icon: z
    .object({
      size: z.literal([-1, 0, 1, 2]),
      color: z.enum(keywords.colors),
      shape: z.enum(keywords.icon_shapes),
    })
    .nullish(),
  play_effect: z
    .object({
      color: z.enum(["None", ...keywords.colors]),
      temp: z.boolean().default(false),
    })
    .nullish(),
});
const themeSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  name: z.string().min(1),
  tagline: z.string().default(""),
  recommended_base_style: z.enum(keywords.neversink_styles).default("NORMAL"),
  rules: z.array(rule).min(1),
});
const themeBundle = z.object({
  schema_version: z.literal("1.0.0").default("1.0.0"),
  game_version: z.string().default(keywords.game_version),
  themes: z.array(themeSchema).min(1),
});
const starters = themeBundle.parse(starterThemes);

async function fetchTheme(address: string) {
  let url = new URL(address);
  const signal = AbortSignal.timeout(20_000);
  for (let redirects = 0; redirects <= 20; redirects++) {
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      !/\.[a-z][a-z0-9-]*\.?$/i.test(url.hostname) ||
      /\.(?:localhost|local|internal)\.?$/i.test(url.hostname)
    ) {
      throw new Error(
        "Theme URLs must use a public HTTPS hostname on the default port.",
      );
    }
    const response = await fetch(url, {
      redirect: "manual",
      cache: "no-store",
      signal,
    });
    const location = response.headers.get("Location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      url = new URL(location, url);
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Theme URL returned HTTP ${response.status}.`);
    }
    return response.json();
  }
  throw new Error("Theme URL exceeded the HTTP redirect limit.");
}

function findById<T extends { id: string }>(
  items: T[],
  id: string,
  category: string,
) {
  const found = items.find((item) => item.id === id);
  if (!found)
    throw new Error(
      `Unknown ${category} '${id}'. Available: ${items.map((item) => item.id).join(", ")}.`,
    );
  return found;
}

async function resolveTheme(
  input: string | Record<string, unknown>,
  themeId?: string | null,
) {
  if (typeof input === "string") {
    const value = input.trim();
    if (/^https?:\/\//i.test(value))
      input = z.record(z.string(), z.unknown()).parse(await fetchTheme(value));
    else if (value.startsWith("{"))
      input = z.record(z.string(), z.unknown()).parse(JSON.parse(value));
    else return findById(starters.themes, value.toLowerCase(), "starter theme");
  }
  if (!Object.hasOwn(input, "themes")) return themeSchema.parse(input);
  const { themes } = themeBundle.parse(input);
  const seen = new Set<string>();
  for (const theme of themes) {
    if (seen.has(theme.id))
      throw new Error(`Duplicate theme ID '${theme.id}'.`);
    seen.add(theme.id);
  }
  return themeId ? findById(themes, themeId, "theme") : themes[0];
}

function styleDirectives(style: z.infer<typeof rule>) {
  const channels = ({ r, g, b, a }: z.infer<typeof rgba>) =>
    `${r} ${g} ${b} ${a}`;
  const directives = new Map<string, string | null>([
    ["SetTextColor", channels(style.text)],
    ["SetBorderColor", style.border ? channels(style.border) : null],
    ["SetBackgroundColor", channels(style.background)],
  ]);
  if (style.font_size != null)
    directives.set("SetFontSize", String(style.font_size));
  const icon = style.minimap_icon;
  if (icon)
    directives.set(
      "MinimapIcon",
      icon.size === -1 ? "-1" : `${icon.size} ${icon.color} ${icon.shape}`,
    );
  const effect = style.play_effect;
  if (effect)
    directives.set(
      "PlayEffect",
      effect.color !== "None" && effect.temp
        ? `${effect.color} Temp`
        : effect.color,
    );
  return directives;
}

export const themeArguments = z.object({
  filter_source: z
    .string()
    .describe(
      "Inline filter text or neversink:<strictness>[:<style>[:<ref>]].",
    ),
  theme: z
    .union([z.string(), z.record(z.string(), z.unknown())])
    .default("obsidian_neon")
    .describe(
      "Starter theme ID, inline Theme or ThemeBundle JSON, or public HTTPS JSON URL.",
    ),
  console_safe: z.boolean().default(false),
  theme_id: z.string().nullish(),
});

export async function applyTheme(
  text: string,
  input: z.infer<typeof themeArguments>,
) {
  const theme = await resolveTheme(input.theme, input.theme_id);
  const rules = theme.rules.map((style) => ({
    id: style.id,
    pattern: RE2JS.compile(style.header_regex, RE2JS.CASE_INSENSITIVE),
    directives: styleDirectives(style),
  }));
  const stats = new Map(rules.map(({ id }) => [id, 0]));
  const previews: string[] = [];
  let replaced = 0;
  const lineEnding = text.match(/\r\n|\n|\r/)?.[0] ?? "\n";
  const patched = filterSections(text.replace(/^\uFEFF/, ""))
    .map((section) => {
      const lines = section.split(/(?<=\n)|(?<=\r)(?!\n)/);
      const header = lines[0].trimEnd();
      const action = header.match(blockStart)?.[1];
      if (!action) return section;
      const matching =
        action === "Show"
          ? rules.find(({ pattern }) => pattern.test(header))
          : undefined;
      if (!matching && !input.console_safe) return section;

      const pending = new Map(matching?.directives);
      let hasSound = lines.some((line) =>
        /^\s*PlayAlertSound(?:Positional)?(?=\s|#|$)/.test(line),
      );
      const edited = [lines[0]];
      for (const line of lines.slice(1)) {
        const key = line.trimStart().split(/[\s#]/, 1)[0];
        if (
          input.console_safe &&
          (key === "CustomAlertSound" || key === "CustomAlertSoundOptional")
        ) {
          replaced++;
          if (!hasSound) {
            edited.push(`\tPlayAlertSound 6 250${lineEnding}`);
            hasSound = true;
          }
        } else if (matching?.directives.has(key)) {
          const value = pending.get(key);
          pending.delete(key);
          if (value != null) edited.push(`\t${key} ${value}${lineEnding}`);
        } else {
          edited.push(line);
        }
      }

      if (matching) {
        const additions = [...pending].flatMap(([key, value]) =>
          value == null ? [] : [`\t${key} ${value}${lineEnding}`],
        );
        if (additions.length) {
          let position = edited.length;
          while (position > 1 && edited[position - 1].trim() === "") position--;
          if (!/[\r\n]$/.test(edited[position - 1]))
            edited[position - 1] += lineEnding;
          edited.splice(position, 0, ...additions);
        }
        stats.set(matching.id, (stats.get(matching.id) ?? 0) + 1);
      }
      const output = edited.join("");
      if (matching && previews.length < 3) previews.push(output.trim());
      return output;
    })
    .join("");

  const warnings = [...stats].flatMap(([id, matches]) =>
    matches
      ? []
      : [
          `Rule '${id}' matched 0 blocks. Inspect the filter taxonomy to verify the tags.`,
        ],
  );
  if (replaced)
    warnings.push(
      `Console mode removed ${replaced} PC-only sound directives and supplied a built-in sound where needed.`,
    );
  return {
    theme_id: theme.id,
    theme_name: theme.name,
    console_safe: input.console_safe,
    patched_blocks: Object.fromEntries(stats),
    total_patched: [...stats.values()].reduce(
      (total, count) => total + count,
      0,
    ),
    custom_sounds_replaced: replaced,
    warnings,
    preview_snippet: previews.join("\n\n") || patched.slice(0, 800),
    patched_text_length: patched.length,
    patched_text: patched,
  };
}

export const ruleArguments = z.object({
  action: z.enum(["Show", "Hide", "Minimal"]).default("Show"),
  conditions: z
    .record(
      z.string(),
      z.union([z.string(), z.number().int(), z.boolean(), z.array(z.string())]),
    )
    .nullish(),
  style_preset: z.string().default("obsidian_neon:currency_t1"),
  comment: z.string().default(""),
  console_safe: z.boolean().default(false),
});

export function generateRule(input: z.infer<typeof ruleArguments>) {
  const comment = input.comment.trim().replace(/[\r\n]+/g, " ");
  const lines = [comment ? `${input.action} # ${comment}` : input.action];
  for (const [key, value] of Object.entries(input.conditions ?? {})) {
    const kind = conditionType(key);
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(key))
      throw new Error(`Invalid condition name '${key}'.`);
    const values = Array.isArray(value) ? value : [value];
    if (
      values.some((item) => typeof item === "string" && /[\r\n]/.test(item))
    ) {
      throw new Error(`Condition '${key}' must fit on one line.`);
    }
    let rendered = String(value).trim();
    if (kind === "string_list") {
      if (Array.isArray(value)) {
        if (
          !value.length ||
          value.some((item) => !item.trim() || item.includes('"'))
        ) {
          throw new Error(
            `Condition '${key}' requires non-empty names without quotation marks.`,
          );
        }
        rendered = `== ${value.map((item) => `"${item}"`).join(" ")}`;
      } else if (!/^(?:==|=|!=)|"/.test(rendered)) {
        rendered = `== "${rendered}"`;
      }
    } else if (kind === "numeric" && typeof value === "number")
      rendered = `>= ${value}`;
    else if (
      kind === "boolean" &&
      /^(?:true|false|1|0|yes|no)$/i.test(rendered)
    ) {
      rendered = /^(?:true|1|yes)$/i.test(rendered) ? "True" : "False";
    }
    lines.push(`\t${key} ${rendered}`);
  }

  const preset = input.style_preset.trim().toLowerCase();
  if (preset && preset !== "none") {
    const [themeId, ruleId] = preset.includes(":")
      ? preset.split(":", 2)
      : ["obsidian_neon", preset];
    const theme = findById(starters.themes, themeId, "starter theme");
    for (const [key, value] of styleDirectives(
      findById(theme.rules, ruleId, "style rule"),
    )) {
      if (value != null) lines.push(`\t${key} ${value}`);
    }
  }

  const rule_block = `${lines.join("\n")}\n`;
  const validation = validateFilter(rule_block, input.console_safe);
  return { rule_block, valid: validation.valid, validation };
}
