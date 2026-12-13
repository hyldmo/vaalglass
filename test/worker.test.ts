import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { unstable_startWorker } from "wrangler";

let worker: Awaited<ReturnType<typeof unstable_startWorker>>;
let url: URL;
const client = new Client({ name: "worker-contract", version: "1.0.0" });

before(async () => {
  worker = await unstable_startWorker({
    config: "wrangler.jsonc",
    dev: { persist: false, inspector: false, server: { port: 0 } },
  });
  url = await worker.url;
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", url)));
});

after(async () => {
  try {
    await client.close();
  } finally {
    await worker?.dispose();
  }
});

test("exposes the filter tools, resources and prompts over Streamable HTTP", async () => {
  const [{ tools }, { resources }, { prompts }] = await Promise.all([
    client.listTools(),
    client.listResources(),
    client.listPrompts(),
  ]);
  assert.deepEqual(tools.map(({ name }) => name).sort(), [
    "apply_theme_to_filter",
    "diff_filters",
    "fetch_neversink_filter",
    "generate_custom_rule_block",
    "inspect_filter_taxonomy",
    "list_neversink_filters",
    "validate_poe2_filter",
  ]);
  assert.deepEqual(resources.map(({ uri }) => uri).sort(), [
    "poe2://schema/theme",
    "poe2://syntax/keywords",
    "poe2://themes/starters",
  ]);
  assert.deepEqual(prompts.map(({ name }) => name).sort(), [
    "audit-my-filter",
    "build-custom-theme",
  ]);
  const { messages } = await client.getPrompt({
    name: "audit-my-filter",
    arguments: {
      filter_source: "neversink:4-VERY-STRICT",
      console_safe: "true",
    },
  });
  assert.match(JSON.stringify(messages), /console_safe=true/);
  const schema = await client.readResource({ uri: "poe2://schema/theme" });
  assert.match(JSON.stringify(schema.contents), /PoE2FilterThemeBundle/);
  assert.equal(
    (
      await fetch(new URL("/mcp", url), {
        headers: { Origin: "https://unrelated.example" },
      })
    ).status,
    403,
  );
});

test("themes and downloads a complete console filter, then validates and compares it", async () => {
  const input = {
    filter_source:
      'Show # $type->currency $tier->t1\r\n\tBaseType == "Divine Orb"\r\n\tCustomAlertSound "divine.mp3" 300\r\n' +
      'Hide # $type->currency $tier->t2\r\n\tBaseType == "Regal Orb"\r\n\tPlayAlertSoundPositional 2 100\r\n' +
      `\t# ${"archived filter comment ".repeat(700)}\r\n`,
    theme: "tactical_minimalist",
    console_safe: true,
  };

  async function call(name: string, args: Record<string, unknown>) {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, undefined, JSON.stringify(result.content));
    assert.ok(result.structuredContent);
    return result.structuredContent as Record<string, unknown>;
  }

  const taxonomy = await call("inspect_filter_taxonomy", {
    filter_path_or_text: input.filter_source,
  });
  assert.equal(taxonomy.matched_groups, 2);

  const result = await call("apply_theme_to_filter", input);
  assert.equal(result.total_patched, 1);
  assert.equal(result.custom_sounds_replaced, 1);
  assert.equal(typeof result.patched_text, "string");
  const patched = String(result.patched_text);
  assert.match(patched, /PlayAlertSound 6 250\r\n/);
  assert.match(patched, /PlayAlertSoundPositional 2 100\r\n/);
  assert.doesNotMatch(patched, /CustomAlertSound/);
  assert.ok(patched.length > 12_000);

  const download = await fetch(String(result.download_url), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  assert.match(
    download.headers.get("Content-Disposition") ?? "",
    /tactical_minimalist\.filter/,
  );
  assert.equal(await download.text(), patched);

  const validation = await call("validate_poe2_filter", {
    filter_path_or_text: patched,
    console_safe: true,
  });
  assert.equal(validation.valid, true);
  const diff = await call("diff_filters", {
    filter_a: input.filter_source,
    filter_b: patched
      .replace("Hide #", "Show #")
      .replace('"Regal Orb"', '"Exalted Orb"'),
  });
  assert.deepEqual(diff.visibility_changes, [
    {
      semantic_key: "$type->currency | $tier->t2",
      from_actions: ["Hide"],
      to_actions: ["Show"],
      count_a: 1,
      count_b: 1,
    },
  ]);
  assert.deepEqual(diff.base_type_deltas, [
    {
      semantic_key: "$type->currency | $tier->t2",
      added_base_types: ["Exalted Orb"],
      removed_base_types: ["Regal Orb"],
    },
  ]);
  const rule = await call("generate_custom_rule_block", {
    conditions: { WaystoneTier: 15, Class: ["Waystones"] },
  });
  assert.equal(rule.valid, true);
  assert.match(String(rule.rule_block), /WaystoneTier >= 15/);
});
