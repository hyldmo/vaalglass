import keywords from "./data/poe2-keywords.json";

export const blockStart = /^(Show|Hide|Minimal)(?=\s|#|$)/m;
const colorKeys = ["SetTextColor", "SetBorderColor", "SetBackgroundColor"];
const styleKeys = [...colorKeys, "SetFontSize", "MinimapIcon", "PlayEffect"];
const sampleKeys = [
  "Class",
  "BaseType",
  "WaystoneTier",
  "UnidentifiedItemTier",
  "Rarity",
  "GemLevel",
  "StackSize",
  "ItemLevel",
  "AreaLevel",
];

export function stripComment(line: string) {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    if (line[i] === "#" && !quoted) return line.slice(0, i).trim();
  }
  return line.trim();
}

export function filterLines(text: string) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

export function filterSections(text: string) {
  return text.split(/(?=^(?:Show|Hide|Minimal|Import)(?=\s|#|$))/m);
}

function parseBlocks(text: string) {
  return filterSections(text.replace(/^\uFEFF/, "")).flatMap((section) => {
    const [header, ...lines] = filterLines(section);
    const action = header?.match(blockStart)?.[1];
    if (!action) return [];

    const type = header.match(/\$type->([^\s#]+)/i)?.[1];
    const tier = header.match(/\$tier->([^\s#]+)/i)?.[1];
    const conditions = new Map<string, string[]>();
    const styles: Record<string, string> = {};
    const baseTypes: string[] = [];
    for (const line of lines) {
      const [key, value = ""] = stripComment(line).split(/\s+(.+)/, 2);
      if (styleKeys.includes(key)) styles[key] = value;
      if (!Object.hasOwn(keywords.conditions, key)) continue;
      const previous = conditions.get(key);
      if (previous) previous.push(value);
      else conditions.set(key, [value]);
      if (key === "BaseType") {
        const quoted = [...value.matchAll(/"([^"]+)"/g)].map(
          (match) => match[1],
        );
        const unquoted = value.replace(/^(?:==|=|!=)\s*/, "");
        for (const base of quoted) baseTypes.push(base);
        if (!quoted.length && unquoted) baseTypes.push(unquoted);
      }
    }

    const semanticKey =
      type || tier
        ? `$type->${type ?? "unknown"} | $tier->${tier ?? "none"}`
        : `untagged:${action}:${[...conditions.keys()]
            .sort()
            .map((key) => `${key}:${conditions.get(key)?.join(",")}`)
            .join("; ")
            .slice(0, 120)}`;
    return [
      {
        action,
        header: header.trim(),
        type,
        tier,
        conditions,
        styles,
        baseTypes,
        semanticKey,
      },
    ];
  });
}

export function inspectTaxonomy(text: string, typeFilter?: string | null) {
  const blocks = parseBlocks(text);
  const query = typeFilter?.trim().toLowerCase();
  const groups = new Map<
    string,
    {
      type: string;
      tier: string;
      action: string;
      block_count: number;
      sample_conditions: string[];
      current_colors: Record<string, string>;
    }
  >();
  for (const block of blocks) {
    const type = block.type ?? "untagged";
    const tier = block.tier ?? "none";
    if (
      query &&
      !type.toLowerCase().includes(query) &&
      !tier.toLowerCase().includes(query)
    )
      continue;
    const key = JSON.stringify([type, tier, block.action]);
    const group = groups.get(key);
    if (group) {
      group.block_count++;
      continue;
    }
    groups.set(key, {
      type,
      tier,
      action: block.action,
      block_count: 1,
      sample_conditions: sampleKeys
        .filter((key) => block.conditions.has(key))
        .slice(0, 4)
        .map((key) => `${key} ${block.conditions.get(key)?.[0]}`),
      current_colors: block.styles,
    });
  }
  const taxonomy = [...groups.entries()]
    .sort(
      ([keyA, a], [keyB, b]) =>
        Number(a.type === "untagged") - Number(b.type === "untagged") ||
        (keyA < keyB ? -1 : 1),
    )
    .map(([, group]) => group);
  return {
    total_blocks: blocks.length,
    matched_groups: taxonomy.length,
    type_filter: typeFilter ?? null,
    taxonomy,
  };
}

type Group = {
  semantic_key: string;
  sample_header: string;
  block_count: number;
  actions: Set<string>;
  bases: Set<string>;
};

function collectGroups(blocks: ReturnType<typeof parseBlocks>) {
  const groups = new Map<string, Group>();
  for (const block of blocks) {
    let group = groups.get(block.semanticKey);
    if (!group) {
      group = {
        semantic_key: block.semanticKey,
        sample_header: block.header,
        block_count: 0,
        actions: new Set(),
        bases: new Set(),
      };
      groups.set(block.semanticKey, group);
    }
    group.block_count++;
    group.actions.add(block.action);
    for (const base of block.baseTypes) group.bases.add(base);
  }
  return groups;
}

function describeGroup({ bases, actions, ...group }: Group) {
  return { ...group, actions: [...actions].sort() };
}

export function diffFilters(textA: string, textB: string) {
  const blocksA = parseBlocks(textA);
  const blocksB = parseBlocks(textB);
  const a = collectGroups(blocksA);
  const b = collectGroups(blocksB);
  const added_blocks = [];
  const removed_blocks = [];
  const visibility_changes = [];
  const base_type_deltas = [];

  for (const key of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const before = a.get(key);
    const after = b.get(key);
    if (!before && after) added_blocks.push(describeGroup(after));
    if (!after && before) removed_blocks.push(describeGroup(before));
    if (!before || !after) continue;

    const from_actions = [...before.actions].sort();
    const to_actions = [...after.actions].sort();
    if (from_actions.join() !== to_actions.join()) {
      visibility_changes.push({
        semantic_key: key,
        from_actions,
        to_actions,
        count_a: before.block_count,
        count_b: after.block_count,
      });
    }
    const added_base_types = [...after.bases]
      .filter((base) => !before.bases.has(base))
      .sort();
    const removed_base_types = [...before.bases]
      .filter((base) => !after.bases.has(base))
      .sort();
    if (added_base_types.length || removed_base_types.length) {
      base_type_deltas.push({
        semantic_key: key,
        added_base_types,
        removed_base_types,
      });
    }
  }

  return {
    summary: {
      blocks_in_a: blocksA.length,
      blocks_in_b: blocksB.length,
      semantic_groups_in_a: a.size,
      semantic_groups_in_b: b.size,
      added_group_count: added_blocks.length,
      removed_group_count: removed_blocks.length,
      visibility_change_count: visibility_changes.length,
      base_type_delta_count: base_type_deltas.length,
    },
    added_blocks,
    removed_blocks,
    visibility_changes,
    base_type_deltas,
  };
}

export function conditionType(key: string): string | undefined {
  return Object.hasOwn(keywords.conditions, key)
    ? keywords.conditions[key as keyof typeof keywords.conditions].type
    : undefined;
}

const integer = (token: string | undefined, min = -Infinity, max = Infinity) =>
  !!token &&
  /^[+-]?\d+$/.test(token) &&
  Number(token) >= min &&
  Number(token) <= max;

export function validateFilter(text: string, consoleSafe = false) {
  const lines = filterLines(text);
  const issues: {
    line: number;
    severity: "error" | "warning";
    message: string;
  }[] = [];
  let block_count = 0;
  let inBlock = false;
  for (const [index, line] of lines.entries()) {
    const stripped = stripComment(line);
    if (!stripped) continue;
    const [key, ...args] = stripped.split(/\s+/);
    const [first, second, third] = args;
    const issue = (
      message: string,
      severity: "error" | "warning" = "error",
    ) => {
      issues.push({ line: index + 1, severity, message });
    };

    if (key === "Import") {
      if (!/^Import\s+"[^"]+"(?:\s+Optional)?$/.test(stripped))
        issue('Expected Import "<filename>" [Optional].');
      inBlock = false;
    } else if (keywords.block_starters.includes(key)) {
      if (args.length) issue(`${key} cannot have non-comment arguments.`);
      block_count++;
      inBlock = true;
    } else if (!inBlock) {
      issue(`Directive '${key}' appears outside a Show/Hide/Minimal block.`);
    } else if (key === "Continue") {
      if (args.length) issue("Continue takes no arguments.");
    } else if (Object.hasOwn(keywords.legacy_poe1_conditions, key)) {
      issue(
        `Legacy PoE 1 keyword '${key}'. ${keywords.legacy_poe1_conditions[key as keyof typeof keywords.legacy_poe1_conditions]}`,
      );
    } else if (colorKeys.includes(key)) {
      if (/^\S+\s+#[0-9a-f]{3,8}\s*$/i.test(line.trim())) {
        issue(`${key} uses hex color syntax. Use RGBA integers.`);
      } else if (
        ![3, 4].includes(args.length) ||
        args.some((arg) => !integer(arg, 0, 255))
      ) {
        issue(`${key} requires 3 or 4 RGBA integers from 0 to 255.`);
      }
    } else if (key === "SetFontSize") {
      if (args.length !== 1 || !integer(first, 18, 45))
        issue("SetFontSize requires one integer from 18 to 45.");
    } else if (key === "MinimapIcon") {
      if (first === "-1") {
        if (args.length > 1)
          issue("MinimapIcon -1 ignores trailing arguments.", "warning");
      } else if (
        args.length !== 3 ||
        !integer(first, 0, 2) ||
        !keywords.colors.includes(second) ||
        !keywords.icon_shapes.includes(third)
      ) {
        issue(
          "MinimapIcon requires -1 or a size (0–2), valid color, and valid shape.",
        );
      }
    } else if (key === "PlayEffect") {
      if (
        !(first === "None" && args.length === 1) &&
        !(
          keywords.colors.includes(first) &&
          (args.length === 1 || (args.length === 2 && second === "Temp"))
        )
      ) {
        issue(
          "PlayEffect requires None or a valid color with an optional Temp modifier.",
        );
      }
    } else if (key === "PlayAlertSound" || key === "PlayAlertSoundPositional") {
      if (
        !(first === "None" && args.length === 1) &&
        !(
          integer(first, 1, 16) &&
          (args.length === 1 || (args.length === 2 && integer(second, 0, 300)))
        )
      ) {
        issue(
          `${key} requires None or an ID (1–16) with optional volume (0–300).`,
        );
      }
    } else if (
      key === "CustomAlertSound" ||
      key === "CustomAlertSoundOptional"
    ) {
      if (!/^\S+\s+"[^"]+"(?:\s+\d+)?$/.test(stripped))
        issue(`${key} requires a quoted audio filename and optional volume.`);
      if (consoleSafe)
        issue(
          `${key} is PC-only and incompatible with console_safe=true (Xbox/PS5).`,
        );
    } else if (!Object.hasOwn(keywords.actions, key)) {
      const kind = conditionType(key);
      const value = keywords.operators.includes(first) ? second : first;
      if (!kind)
        issue(
          `Unrecognized keyword '${key}' for ${keywords.game_version}.`,
          "warning",
        );
      else if (!value) issue(`Condition '${key}' is missing a value.`);
      else if (
        kind === "boolean" &&
        (args.length !== 1 || !keywords.booleans.includes(first))
      ) {
        issue(`Boolean condition '${key}' expects True or False.`);
      } else if (kind === "rarity" && !keywords.rarities.includes(value)) {
        issue(`Rarity expects one of ${keywords.rarities.join(", ")}.`);
      } else if (kind === "numeric" && !integer(value)) {
        issue(`Numeric condition '${key}' expects an integer value.`);
      }
    }
  }

  const error_count = issues.filter(
    (issue) => issue.severity === "error",
  ).length;
  return {
    valid: error_count === 0,
    error_count,
    warning_count: issues.length - error_count,
    line_count: lines.length,
    block_count,
    issues,
  };
}
