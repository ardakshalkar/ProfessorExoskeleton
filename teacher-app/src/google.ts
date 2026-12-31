/**
 * Sign in with Google (OpenID Connect): who this browser's Google account is,
 * by its email address. Google's own page asks for the password; nothing of
 * the account is read but the address, and no token of theirs is kept.
 *
 * The answer is fetched from Google by this server, over HTTPS and with the
 * client's secret, so its signature is not checked again. What it says is:
 * who made it, for whom, until when, and for which browser (`nonce`).
 */

import { createHash, randomBytes } from "node:crypto";

export interface GoogleDeps {
  id: string;
  secret: string;
  /** Another place than Google's, to try it without Google. */
  auth?: string;
  token?: string;
}

/** What the browser keeps while it is away at Google. Useless without the code Google adds to it. */
export interface Trip {
  state: string;
  nonce: string;
  verifier: string;
}

const TIMEOUT = 10_000;
const random = (): string => randomBytes(32).toString("base64url");
const failure = (what: string) => Object.assign(new Error("Google did not answer as it should"), { name: `Google ${what}` });

export const newTrip = (): Trip => ({ state: random(), nonce: random(), verifier: random() });

/** The verified address in Google's answer, or null when Google has not verified it. Anything else amiss throws. */
export const addressIn = (idToken: unknown, id: string, nonce: string, now: number): string | null => {
  let said: any;
  try {
    said = JSON.parse(Buffer.from(String(idToken).split(".")[1] ?? "", "base64url").toString("utf-8"));
  } catch {
    throw failure("unreadable");
  }
  if (!["https://accounts.google.com", "accounts.google.com"].includes(said?.iss)) throw failure("issuer");
  if (said.aud !== id) throw failure("audience");
  if (!(Number(said.exp) * 1000 > now)) throw failure("expired");
  if (said.nonce !== nonce) throw failure("nonce");
  return (said.email_verified === true || said.email_verified === "true") && typeof said.email === "string" ? said.email : null;
};

export const googleSignIn = ({ id, secret, auth = "https://accounts.google.com/o/oauth2/v2/auth", token = "https://oauth2.googleapis.com/token" }: GoogleDeps) => ({
  /** Where to send the browser. It always asks which account: a shared computer remembers somebody's. */
  page: (trip: Trip, back: string): string => {
    const url = new URL(auth);
    url.search = new URLSearchParams({
      client_id: id, redirect_uri: back, response_type: "code", scope: "openid email", prompt: "select_account",
      state: trip.state, nonce: trip.nonce,
      code_challenge: createHash("sha256").update(trip.verifier).digest("base64url"), code_challenge_method: "S256",
    }).toString();
    return url.href;
  },
  /** The address behind the code Google sent the browser back with. */
  address: async (code: string, trip: Trip, back: string, now: number): Promise<string | null> => {
    const response = await fetch(token, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT),
      body: new URLSearchParams({ client_id: id, client_secret: secret, code, code_verifier: trip.verifier, redirect_uri: back, grant_type: "authorization_code" }),
    });
    // Its words are not repeated: they can quote the request.
    if (!response.ok) throw failure(String(response.status));
    const answer = (await response.json()) as { id_token?: unknown };
    return addressIn(answer.id_token, id, trip.nonce, now);
  },
});
export type GoogleSignIn = ReturnType<typeof googleSignIn>;
