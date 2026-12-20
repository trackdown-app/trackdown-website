// Marks this module server-only: it holds the OAuth app's secret.
import "@tanstack/react-start/server-only";
import { CodeChallengeMethod, OAuth2Client } from "arctic";
import { z } from "@/lib/zod";

// GitHub sign-in through Arctic's generic OAuth 2.0 client: its `GitHub`
// provider sends no PKCE challenge, which GitHub OAuth apps accept and check.

const authorizationEndpoint = "https://github.com/login/oauth/authorize";
const tokenEndpoint = "https://github.com/login/oauth/access_token";
const userEndpoint = "https://api.github.com/user";

export type GithubOAuthConfig = { clientId: string; clientSecret: string };

const githubUserSchema = z.object({
    id: z.number().int().positive(),
    login: z.string().min(1).max(64),
});

export type GithubUser = z.infer<typeof githubUserSchema>;

function client(config: GithubOAuthConfig, redirectUri: string): OAuth2Client {
    return new OAuth2Client(config.clientId, config.clientSecret, redirectUri);
}

/** Where to send the browser to sign in: no scopes, the public profile is enough. */
export function githubAuthorizationUrl(
    config: GithubOAuthConfig,
    redirectUri: string,
    state: string,
    codeVerifier: string,
): URL {
    return client(config, redirectUri).createAuthorizationURLWithPKCE(
        authorizationEndpoint,
        state,
        CodeChallengeMethod.S256,
        codeVerifier,
        [],
    );
}

/**
 * The GitHub account that signed in: exchanges `code` (with the PKCE
 * verifier) for an access token, reads `GET /user` with it and forgets the
 * token. Throws when GitHub refuses the code or answers something else.
 */
export async function githubUserFromCode(
    config: GithubOAuthConfig,
    redirectUri: string,
    code: string,
    codeVerifier: string,
): Promise<GithubUser> {
    const tokens = await client(config, redirectUri).validateAuthorizationCode(
        tokenEndpoint,
        code,
        codeVerifier,
    );
    // GitHub answers a refused code with 200 and an `error` field, which
    // leaves no access token: `accessToken()` throws.
    const accessToken = tokens.accessToken();
    const response = await fetch(userEndpoint, {
        headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${accessToken}`,
            "User-Agent": "trackdown-website",
            "X-GitHub-Api-Version": "2022-11-28",
        },
        signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
        throw new Error(`GitHub answered ${response.status} for the user`);
    }
    return githubUserSchema.parse(await response.json());
}
