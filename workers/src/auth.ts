import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { username } from "better-auth/plugins/username";
import { steamOpenID } from "better-auth-steam";
import { z } from "zod";

export interface Bindings {
  DB: D1Database;
  BETTER_AUTH_SECRET?: string;
  BETTER_AUTH_URL?: string;
  STEAM_API_KEY?: string;
  GITHUB_TOKEN?: string;
}

const credentials = z.object({
  username: z.string(),
  password: z.string(),
});

const usernameSignUp = {
  id: "username-sign-up",
  async onRequest(request, ctx) {
    const url = new URL(request.url);
    const authPath = new URL(ctx.baseURL).pathname;
    if (
      request.method !== "POST" ||
      url.pathname !== `${authPath}/sign-up/username`
    )
      return;
    if (
      request.headers
        .get("Content-Type")
        ?.split(";")[0]
        .trim()
        .toLowerCase() !== "application/json"
    ) {
      return {
        response: Response.json(
          { message: "Expected application/json." },
          { status: 415 },
        ),
      };
    }
    const input = credentials.safeParse(await request.json().catch(() => null));
    if (!input.success) {
      return {
        response: Response.json(
          { message: "Enter a username and password." },
          { status: 400 },
        ),
      };
    }

    // Better Auth requires an email for credential accounts.
    url.pathname = `${authPath}/sign-up/email`;
    const headers = new Headers(request.headers);
    headers.delete("Content-Length");
    return {
      request: new Request(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          ...input.data,
          name: input.data.username,
          email: `${crypto.randomUUID()}@password.vaalglass.invalid`,
        }),
      }),
    };
  },
} satisfies BetterAuthPlugin;

export function createAuth(env: Bindings, request: URL) {
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(request.hostname);
  const baseURL = env.BETTER_AUTH_URL || (local ? request.origin : undefined);
  if (!baseURL || !env.BETTER_AUTH_SECRET) return null;
  if (URL.parse(baseURL)?.origin !== request.origin) return null;

  return betterAuth({
    appName: "Vaalglass",
    database: env.DB,
    secret: env.BETTER_AUTH_SECRET,
    baseURL,
    emailAndPassword: { enabled: true },
    disabledPaths: ["/sign-in/email", "/sign-up/email"],
    rateLimit: { enabled: true, storage: "database" },
    advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },
    plugins: [
      username({ displayUsername: false }),
      usernameSignUp,
      ...(env.STEAM_API_KEY
        ? [steamOpenID({ apiKey: env.STEAM_API_KEY })]
        : []),
    ],
  });
}
