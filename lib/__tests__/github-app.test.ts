import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { jsonResponse, withHttpDouble } from "@/lib/http-double";

const { getGithubInstallationToken, resetGithubInstallationToken, isGithubAppConfigured } =
  await import("@/lib/github-app");

const TOKEN_URL = "https://api.github.com/app/installations/4242/access_tokens";

let keyDir: string;

function decodePart(part: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
}

beforeEach(() => {
  keyDir = mkdtempSync(path.join(tmpdir(), "gh-app-"));
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const keyPath = path.join(keyDir, "app.pem");
  writeFileSync(keyPath, privateKey.export({ type: "pkcs8", format: "pem" }).toString());

  process.env.GITHUB_APP_ID = "123456";
  process.env.GITHUB_APP_INSTALLATION_ID = "4242";
  process.env.GITHUB_APP_PRIVATE_KEY_PATH = keyPath;
  delete process.env.GITHUB_TOKEN;
  resetGithubInstallationToken();
});

afterEach(() => {
  delete process.env.GITHUB_APP_ID;
  delete process.env.GITHUB_APP_INSTALLATION_ID;
  delete process.env.GITHUB_APP_PRIVATE_KEY_PATH;
  resetGithubInstallationToken();
  rmSync(keyDir, { recursive: true, force: true });
});

describe("github-app", () => {
  it("declare l'App configuree quand l'identifiant et l'installation sont presents", () => {
    expect(isGithubAppConfigured()).toBe(true);
    delete process.env.GITHUB_APP_INSTALLATION_ID;
    expect(isGithubAppConfigured()).toBe(false);
  });

  it("signe un JWT RS256 porte par l'App ID", async () => {
    await withHttpDouble(
      [
        {
          match: TOKEN_URL,
          response: jsonResponse({
            token: "ghs_installation",
            expires_at: new Date(Date.now() + 3_600_000).toISOString(),
          }),
        },
      ],
      async (double) => {
        const token = await getGithubInstallationToken();

        expect(token).toBe("ghs_installation");
        const header = (double.calls[0]?.init.headers as Record<string, string>).Authorization;
        const jwt = header.replace(/^Bearer /, "");
        const [rawHeader, rawPayload] = jwt.split(".");
        expect(decodePart(rawHeader!).alg).toBe("RS256");
        const payload = decodePart(rawPayload!);
        expect(payload.iss).toBe("123456");
        expect(Number(payload.exp) - Number(payload.iat)).toBeGreaterThan(0);
      }
    );
  });

  it("met le jeton en cache jusqu'a son expiration", async () => {
    await withHttpDouble(
      [
        {
          match: TOKEN_URL,
          response: jsonResponse({
            token: "ghs_cache",
            expires_at: new Date(Date.now() + 3_600_000).toISOString(),
          }),
        },
      ],
      async (double) => {
        await getGithubInstallationToken();
        await getGithubInstallationToken();
        expect(double.calls).toHaveLength(1);
      }
    );
  });

  it("refuse une App non configuree", async () => {
    delete process.env.GITHUB_APP_ID;
    await expect(getGithubInstallationToken()).rejects.toThrow("GITHUB_APP_ID");
  });

  it("remonte le refus de GitHub sans fuiter le JWT", async () => {
    await withHttpDouble(
      [
        {
          match: TOKEN_URL,
          response: jsonResponse({ message: "Bad credentials" }, { status: 401 }),
        },
      ],
      async () => {
        const error = await getGithubInstallationToken().then(
          () => null,
          (e: Error) => e
        );
        expect(error?.message).toContain("401");
        expect(error?.message).toContain("Bad credentials");
        expect(error?.message).not.toContain("eyJ");
      }
    );
  });

  it("echoue proprement quand la cle privee manque", async () => {
    process.env.GITHUB_APP_PRIVATE_KEY_PATH = path.join(keyDir, "absente.pem");
    await expect(getGithubInstallationToken()).rejects.toThrow("Cle privee");
  });
});
