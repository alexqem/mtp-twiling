import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { SERVER_DEFAULTS, TBANK_UPSTREAM } from "./constants.ts";

function extractToken(raw: string): string | null {
  const firstLine = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !line.startsWith("#"));
  if (!firstLine) return null;
  const value = firstLine.includes("=")
    ? firstLine.slice(firstLine.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")
    : firstLine;
  const cleaned = value.replaceAll("\\_", "_");
  return TBANK_UPSTREAM.tokenPattern.test(cleaned) ? cleaned : null;
}

/** Loads the T-Invest API token strictly server-side from ENV or token file. */
export function loadServerToken(rootDir: string): string | null {
  const envToken = process.env.TBANK_TOKEN?.trim();
  if (envToken) return extractToken(envToken);

  const candidates = [
    process.env.TBANK_TOKEN_FILE?.trim(),
    join(rootDir, SERVER_DEFAULTS.tokenFileName),
    join(homedir(), SERVER_DEFAULTS.tokenFileName)
  ].filter((item): item is string => Boolean(item));

  for (const filePath of candidates) {
    if (!existsSync(filePath)) continue;
    try {
      const token = extractToken(readFileSync(filePath, "utf8"));
      if (token) return token;
    } catch {
      /* Ignore unreadable candidate paths and continue fallback chain. */
    }
  }
  return null;
}
