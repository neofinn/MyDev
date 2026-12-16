import "server-only";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { auth, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { db, schema } from "./db";
import { env } from "./env";
import { deleteSecret, getSecret, putSecret } from "./secrets";
import { assertSafeOutboundUrl } from "./url-guard";

/**
 * OAuth sign-in for remote MCP servers (MCP authorization spec: protected-resource metadata, dynamic client
 * registration, PKCE, refresh tokens). Client registration, tokens and the PKCE verifier are kept encrypted in the
 * connector's secret; nothing reaches the browser except the provider's sign-in page URL.
 */

type Row = typeof schema.mcpConnectors.$inferSelect;
interface OAuthData {
  client?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
  verifier?: string;
}

export const callbackUrl = () => `${env.appUrl}/api/mcp/oauth/callback`;

/** Every request the OAuth flow makes (metadata, registration, token) goes through the SSRF guard. */
export const safeFetch: typeof fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  await assertSafeOutboundUrl(url);
  return fetch(input, init);
};

export class ConnectorOAuth implements OAuthClientProvider {
  authorizationUrl: URL | null = null;
  private constructor(
    private userId: string,
    private row: Row,
    private data: OAuthData,
  ) {}

  static async load(userId: string, row: Row) {
    let data: OAuthData = {};
    if (row.secretId) {
      try {
        data = JSON.parse(await getSecret(userId, row.secretId)) as OAuthData;
      } catch {
        data = {};
      }
    }
    return new ConnectorOAuth(userId, row, data);
  }

  get signedIn() {
    return !!this.data.tokens?.access_token;
  }

  get redirectUrl() {
    return callbackUrl();
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "RelayDock",
      client_uri: env.appUrl,
      redirect_uris: [callbackUrl()],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  state() {
    return this.row.oauthState ?? "";
  }

  clientInformation() {
    // A registration made for another callback URL (the domain changed) can't be reused.
    const c = this.data.client as (OAuthClientInformationMixed & { redirect_uris?: string[] }) | undefined;
    if (c?.redirect_uris && !c.redirect_uris.includes(callbackUrl())) return undefined;
    return this.data.client;
  }

  async saveClientInformation(info: OAuthClientInformationMixed) {
    this.data.client = info;
    await this.persist();
  }

  tokens() {
    return this.data.tokens;
  }

  async saveTokens(tokens: OAuthTokens) {
    this.data.tokens = tokens;
    delete this.data.verifier;
    await this.persist();
  }

  redirectToAuthorization(url: URL) {
    this.authorizationUrl = url;
  }

  async saveCodeVerifier(v: string) {
    this.data.verifier = v;
    await this.persist();
  }

  codeVerifier() {
    if (!this.data.verifier) throw new Error("Sign-in expired. Start it again from Settings.");
    return this.data.verifier;
  }

  async invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery") {
    if (scope === "all" || scope === "client") delete this.data.client;
    if (scope === "all" || scope === "tokens") delete this.data.tokens;
    if (scope === "all" || scope === "verifier") delete this.data.verifier;
    await this.persist();
  }

  private async persist() {
    const old = this.row.secretId;
    const secretId = await putSecret(this.userId, "mcp_oauth", JSON.stringify(this.data));
    await db.update(schema.mcpConnectors).set({ secretId }).where(eq(schema.mcpConnectors.id, this.row.id));
    this.row = { ...this.row, secretId };
    if (old) await deleteSecret(this.userId, old);
  }
}

/** Begin (or refresh) sign-in. Returns the provider's sign-in page, or null when the stored tokens still work. */
export async function startOAuth(userId: string, row: Row): Promise<string | null> {
  const state = randomBytes(24).toString("base64url");
  await db.update(schema.mcpConnectors).set({ oauthState: state }).where(eq(schema.mcpConnectors.id, row.id));
  const provider = await ConnectorOAuth.load(userId, { ...row, oauthState: state });
  const result = await auth(provider, { serverUrl: row.url, fetchFn: safeFetch });
  if (result === "AUTHORIZED") {
    await db.update(schema.mcpConnectors).set({ oauthState: null }).where(eq(schema.mcpConnectors.id, row.id));
    return null;
  }
  if (!provider.authorizationUrl) throw new Error("The server didn't offer a sign-in page");
  return provider.authorizationUrl.toString();
}

/** Finish sign-in from the OAuth callback; the state identifies the connector (single use). */
export async function finishOAuth(state: string, code: string, userId: string) {
  const [row] = await db.select().from(schema.mcpConnectors).where(eq(schema.mcpConnectors.oauthState, state));
  if (!row || row.userId !== userId || state.length < 20) throw new Error("This sign-in link has expired. Start it again from Settings.");
  await db.update(schema.mcpConnectors).set({ oauthState: null }).where(eq(schema.mcpConnectors.id, row.id));
  const provider = await ConnectorOAuth.load(row.userId, row);
  await auth(provider, { serverUrl: row.url, authorizationCode: code, fetchFn: safeFetch });
  return row;
}
