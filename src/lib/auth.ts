import { usernameClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { steamOpenIDClient } from "better-auth-steam/client";

export const authClient = createAuthClient({
  plugins: [usernameClient({ displayUsername: false }), steamOpenIDClient()],
});
