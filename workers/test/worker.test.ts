import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { unstable_getMiniflareWorkerOptions } from "wrangler";

const openIdNamespace = "http://specs.openid.net/auth/2.0";
const steamPlayers = new Map([
  ["76561198000000001", "Player 1"],
  ["76561198000000002", "Player 2"],
]);
let scratch: string;
let worker: Miniflare;
let url: URL;
const client = new Client({ name: "worker-contract", version: "1.0.0" });

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), "vaalglass-test-"));
  const persist = join(scratch, "state");
  const bundle = join(scratch, "bundle");
  execFileSync("yarn", [
    "wrangler",
    "d1",
    "migrations",
    "apply",
    "DB",
    "--local",
    "--persist-to",
    persist,
  ]);
  execFileSync("yarn", ["wrangler", "deploy", "--dry-run", "--outdir", bundle]);
  const { workerOptions } =
    unstable_getMiniflareWorkerOptions("wrangler.jsonc");
  worker = new Miniflare(
    convertV4MiniflareOptions({
      ...workerOptions,
      modulesRules: undefined,
      modules: true,
      modulesRoot: bundle,
      scriptPath: join(bundle, "index.js"),
      resourcePersistencePath: join(persist, "v3"),
      bindings: {
        STEAM_API_KEY: "steam-test-key",
        BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
      },
      outboundService: mockSteam,
    }),
  );
  url = await worker.ready;
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", url)));
});

after(async () => {
  try {
    await client.close();
  } finally {
    try {
      await worker?.dispose();
    } finally {
      if (scratch) await rm(scratch, { recursive: true, force: true });
    }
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

async function api(
  procedure: string,
  method: "GET" | "POST",
  input?: unknown,
  cookie?: string,
) {
  const route = new URL(`/api/trpc/${procedure}`, url);
  const headers = new Headers();
  if (cookie) headers.set("Cookie", cookie);
  if (method === "GET" && input !== undefined)
    route.searchParams.set("input", JSON.stringify(input));
  if (method === "POST") headers.set("Content-Type", "application/json");
  const response = await fetch(route, {
    method,
    headers,
    body: method === "POST" ? JSON.stringify(input) : undefined,
  });
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const json = await response.json();
  return { response, json };
}

test("serves the web app and keeps saved filters private to the signed-in Steam account", async () => {
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Loading Vaalglass/);

  const text = 'Show # $type->currency $tier->t1\n  BaseType == "Divine Orb"\n';
  const preview = await api("filter.preview", "POST", { filter_source: text });
  assert.equal(preview.response.status, 200, JSON.stringify(preview.json));
  assert.equal(preview.json.result.data.validation.valid, true);
  assert.equal((await api("saved.list", "GET")).response.status, 401);

  const owner = await signInThroughSteam("76561198000000001");
  const other = await signInThroughSteam("76561198000000002");
  const { json: ownerSession } = await api(
    "account.session",
    "GET",
    undefined,
    owner,
  );
  assert.equal(ownerSession.result.data.user.name, "Player 1");

  const created = await api(
    "saved.create",
    "POST",
    { name: "My filter", text },
    owner,
  );
  assert.equal(created.response.status, 200, JSON.stringify(created.json));
  const { id } = created.json.result.data;
  const forOwner = await api("saved.list", "GET", undefined, owner);
  assert.deepEqual(forOwner.json.result.data, [{ id, name: "My filter" }]);
  const forOther = await api("saved.list", "GET", undefined, other);
  assert.deepEqual(forOther.json.result.data, []);
  assert.equal(
    (await api("saved.get", "GET", { id }, other)).response.status,
    404,
  );
  assert.equal(
    (await api("saved.remove", "POST", { id }, other)).response.status,
    404,
  );
  assert.equal(
    (await api("saved.get", "GET", { id }, owner)).json.result.data.text,
    text,
  );
  assert.equal(
    (await api("saved.remove", "POST", { id }, owner)).response.status,
    200,
  );
  assert.deepEqual(
    (await api("saved.list", "GET", undefined, owner)).json.result.data,
    [],
  );
});

test("registers with a username and password and keeps its filters private from Steam accounts", async () => {
  const credentials = {
    username: "FilterBuilder",
    password: randomBytes(24).toString("hex"),
  };
  function post(path: string, body: Record<string, string>) {
    return fetch(new URL(`/api/auth/${path}`, url), {
      method: "POST",
      headers: { Origin: url.origin, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  const registration = await post("sign-up/username", credentials);
  assert.equal(registration.status, 200, await registration.clone().text());
  const registered = await api(
    "account.session",
    "GET",
    undefined,
    cookies(registration),
  );
  assert.equal(registered.json.result.data.user.name, credentials.username);

  const username = credentials.username.toLowerCase();
  const duplicate = await post("sign-up/username", {
    ...credentials,
    username,
  });
  assert.equal((await duplicate.json()).code, "USERNAME_IS_ALREADY_TAKEN");
  assert.equal(
    (
      await post("sign-up/email", {
        ...credentials,
        email: "user@example.com",
        name: username,
      })
    ).status,
    404,
  );
  const wrong = await post("sign-in/username", {
    username,
    password: "incorrect password",
  });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.headers.getSetCookie().length, 0);
  const signIn = await post("sign-in/username", { ...credentials, username });
  assert.equal(signIn.status, 200);

  const owner = cookies(signIn);
  const session = await api("account.session", "GET", undefined, owner);
  assert.equal(
    session.json.result.data.user.id,
    registered.json.result.data.user.id,
  );
  const text = 'Show\n  BaseType == "Divine Orb"\n';
  const saved = await api(
    "saved.create",
    "POST",
    { name: "Private", text },
    owner,
  );
  assert.equal(saved.response.status, 200);
  const { id } = saved.json.result.data;
  assert.equal(
    (await api("saved.get", "GET", { id }, owner)).json.result.data.text,
    text,
  );
  const steam = await signInThroughSteam("76561198000000001");
  assert.equal(
    (await api("saved.get", "GET", { id }, steam)).response.status,
    404,
  );
  assert.equal(
    (await api("saved.remove", "POST", { id }, steam)).response.status,
    404,
  );
});

async function mockSteam(request: Request) {
  const endpoint = new URL(request.url);
  if (
    request.method === "POST" &&
    endpoint.href === "https://steamcommunity.com/openid/login"
  ) {
    const assertion = new URLSearchParams(await request.text());
    assert.equal(assertion.get("openid.mode"), "check_authentication");
    return new Response(`ns:${openIdNamespace}\nis_valid:true\n`);
  }
  if (
    request.method === "GET" &&
    endpoint.origin === "https://api.steampowered.com" &&
    endpoint.pathname === "/ISteamUser/GetPlayerSummaries/v0002/"
  ) {
    assert.equal(endpoint.searchParams.get("key"), "steam-test-key");
    const steamid = endpoint.searchParams.get("steamids");
    const personaname = steamPlayers.get(steamid ?? "");
    assert.ok(personaname);
    return Response.json({
      response: {
        players: [
          {
            steamid,
            personaname,
            avatarfull: "https://example.com/steam-avatar.png",
            profileurl: `https://steamcommunity.com/profiles/${steamid}`,
          },
        ],
      },
    });
  }
  throw new Error(
    `Unexpected outbound request to ${endpoint.origin}${endpoint.pathname}`,
  );
}

async function signInThroughSteam(steamId: string) {
  const begin = await fetch(new URL("/api/auth/steam/login", url), {
    method: "POST",
    headers: { Origin: url.origin, "Content-Type": "application/json" },
    body: JSON.stringify({ callbackURL: "/", errorCallbackURL: "/" }),
  });
  const body = await begin.json();
  assert.equal(begin.status, 200, JSON.stringify(body));
  const steam = new URL(body.url);
  assert.equal(steam.origin, "https://steamcommunity.com");
  const returnTo = steam.searchParams.get("openid.return_to");
  assert.ok(returnTo);
  const callback = new URL(returnTo);
  const identity = `https://steamcommunity.com/openid/id/${steamId}`;
  for (const [field, value] of Object.entries({
    ns: openIdNamespace,
    mode: "id_res",
    op_endpoint: "https://steamcommunity.com/openid/login",
    claimed_id: identity,
    identity,
    return_to: returnTo,
    response_nonce: `${new Date().toISOString().replace(/\.\d+Z$/, "Z")}${randomUUID()}`,
    assoc_handle: "steam-test-association",
    signed:
      "op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle",
    sig: "dGVzdA==",
  })) {
    callback.searchParams.set(`openid.${field}`, value);
  }

  const response = await fetch(callback, {
    redirect: "manual",
    headers: { Cookie: cookies(begin) },
  });
  assert.equal(response.status, 302);
  assert.equal(
    new URL(response.headers.get("Location") ?? "", url).searchParams.get(
      "error",
    ),
    null,
    response.headers.get("Location") ?? "",
  );
  const cookie = cookies(response);
  assert.match(cookie, /session_token=/);
  return cookie;
}

function cookies(response: Response) {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
}
