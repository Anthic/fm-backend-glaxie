import config from "../config";
import logger from "./logger";

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TIMEOUT_MS = 5000;

export const turnstileEnabled = () => Boolean(config.turnstile.secret_key);

/**
 * Asks Cloudflare whether the token from the Turnstile widget is genuine.
 * "invalid" means Cloudflare said no. "unavailable" means we could not reach it: the caller lets the
 * person through (the hidden field and timing checks still apply) so an outage never blocks real customers.
 */
export const verifyTurnstile = async (token: string | undefined, ip?: string): Promise<"ok" | "invalid" | "unavailable"> => {
  if (!turnstileEnabled()) return "ok";
  if (!token) return "invalid";
  try {
    const body = new URLSearchParams({ secret: config.turnstile.secret_key, response: token });
    if (ip) body.set("remoteip", ip);
    const res = await fetch(VERIFY_URL, {
      method: "POST",
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      logger.warn(`Turnstile verify answered HTTP ${res.status}`);
      return "unavailable";
    }
    const data = (await res.json()) as { success?: boolean; "error-codes"?: string[] };
    if (data.success) return "ok";
    logger.warn(`Turnstile token rejected: ${(data["error-codes"] || []).join(",") || "no reason given"}`);
    return "invalid";
  } catch (error) {
    logger.warn(`Turnstile verify unreachable: ${error instanceof Error ? error.message : String(error)}`);
    return "unavailable";
  }
};
