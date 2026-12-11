import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { jsonResponse, withHttpDouble } from "@/lib/http-double";

const { createGithubIssue, listGithubIssues, isGithubConfigured, getGithubRepo } = await import(
  "@/lib/github-actions"
);
const { resetGithubInstallationToken } = await import("@/lib/github-app");

const REPO_URL = "https://api.github.com/repos/mprnl/backstage";

describe("github-actions", () => {
  beforeEach(() => {
    process.env.GITHUB_TOKEN = "test-token";
    process.env.GITHUB_REPO = "mprnl/backstage";
  });

  afterEach(() => {
    delete process.env.GITHUB_TOKEN;
    delete process.env.GITHUB_REPO;
  });

  it("signale une configuration absente", async () => {
    delete process.env.GITHUB_TOKEN;
    expect(isGithubConfigured()).toBe(false);
    await expect(createGithubIssue({ title: "T", body: "B" })).rejects.toThrow("GITHUB_TOKEN");
  });

  it("rejette un GITHUB_REPO mal forme", async () => {
    process.env.GITHUB_REPO = "backstage";
    expect(getGithubRepo()).toBeNull();
    await expect(createGithubIssue({ title: "T", body: "B" })).rejects.toThrow("GITHUB_REPO");
  });

  it("cree une issue sur le depot configure", async () => {
    await withHttpDouble(
      [
        {
          match: `${REPO_URL}/issues`,
          response: jsonResponse(
            {
              number: 42,
              html_url: "https://github.com/mprnl/backstage/issues/42",
              title: "Bug de rendu",
              state: "open",
              labels: [{ name: "bug" }],
            },
            { status: 201 }
          ),
        },
      ],
      async (double) => {
        const issue = await createGithubIssue({
          title: "  Bug de rendu  ",
          body: "Etapes...",
          labels: ["bug", "inconnu"],
        });

        expect(issue.number).toBe(42);
        expect(issue.labels).toEqual(["bug"]);
        const call = double.calls[0];
        expect(call?.url).toBe(`${REPO_URL}/issues`);
        expect(call?.init.method).toBe("POST");
        const payload = JSON.parse(call?.init.body as string);
        expect(payload.title).toBe("Bug de rendu");
        // Seuls les libelles connus du depot sont transmis.
        expect(payload.labels).toEqual(["bug"]);
        expect((call?.init.headers as Record<string, string>).Authorization).toBe(
          "Bearer test-token"
        );
      }
    );
  });

  it("refuse un titre ou un corps vide sans appeler l'API", async () => {
    await withHttpDouble([], async (double) => {
      await expect(createGithubIssue({ title: "  ", body: "B" })).rejects.toThrow("Titre");
      await expect(createGithubIssue({ title: "T", body: " " })).rejects.toThrow("Corps");
      expect(double.calls).toHaveLength(0);
    });
  });

  it("remonte le message d'erreur de l'API sans fuiter le jeton", async () => {
    await withHttpDouble(
      [
        {
          match: `${REPO_URL}/issues`,
          response: jsonResponse({ message: "Resource not accessible" }, { status: 403 }),
        },
      ],
      async () => {
        const err = await createGithubIssue({ title: "T", body: "B" }).then(
          () => null,
          (e: Error) => e
        );
        expect(err).toBeInstanceOf(Error);
        expect(err?.message).toContain("403");
        expect(err?.message).toContain("Resource not accessible");
        expect(err?.message).not.toContain("test-token");
      }
    );
  });

  it("ecarte les pull requests de la liste des issues", async () => {
    await withHttpDouble(
      [
        {
          match: /\/repos\/[^/]+\/[^/]+\/issues\?/,
          response: jsonResponse([
            { number: 7, title: "Issue", state: "open", html_url: "u7" },
            { number: 8, title: "PR", state: "open", html_url: "u8", pull_request: {} },
          ]),
        },
      ],
      async (double) => {
        const issues = await listGithubIssues({ limit: 5 });

        expect(issues.map((i) => i.number)).toEqual([7]);
        expect(double.calls[0]?.url).toContain("per_page=5");
      }
    );
  });
});

describe("github-actions — jeton de la GitHub App", () => {
  let keyDir = "";
  let keyPath = "";

  beforeEach(() => {
    delete process.env.GITHUB_TOKEN;
    process.env.GITHUB_REPO = "mprnl/backstage";
    keyDir = mkdtempSync(path.join(tmpdir(), "gh-app-actions-"));
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    keyPath = path.join(keyDir, "app.pem");
    writeFileSync(keyPath, privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    process.env.GITHUB_APP_ID = "123456";
    process.env.GITHUB_APP_INSTALLATION_ID = "4242";
    process.env.GITHUB_APP_PRIVATE_KEY_PATH = keyPath;
    resetGithubInstallationToken();
  });

  afterEach(() => {
    delete process.env.GITHUB_REPO;
    delete process.env.GITHUB_APP_ID;
    delete process.env.GITHUB_APP_INSTALLATION_ID;
    delete process.env.GITHUB_APP_PRIVATE_KEY_PATH;
    resetGithubInstallationToken();
    rmSync(keyDir, { recursive: true, force: true });
  });

  it("signale la configuration quand seule l'App est renseignee", () => {
    expect(isGithubConfigured()).toBe(true);
  });

  it("cree une issue avec le jeton d'installation quand GITHUB_TOKEN est vide", async () => {
    await withHttpDouble(
      [
        {
          match: "https://api.github.com/app/installations/4242/access_tokens",
          response: jsonResponse({
            token: "ghs_from_app",
            expires_at: new Date(Date.now() + 3_600_000).toISOString(),
          }),
        },
        {
          match: `${REPO_URL}/issues`,
          response: jsonResponse({ number: 7, html_url: "u7", title: "T", state: "open" }, { status: 201 }),
        },
      ],
      async (double) => {
        const issue = await createGithubIssue({ title: "T", body: "B" });
        expect(issue.number).toBe(7);
        const issueCall = double.calls.find((call) => call.url === `${REPO_URL}/issues`);
        expect((issueCall?.init.headers as Record<string, string>).Authorization).toBe(
          "Bearer ghs_from_app"
        );
      }
    );
  });
});

describe("github-actions — reponse non JSON", () => {
  beforeEach(() => {
    process.env.GITHUB_TOKEN = "test-token";
    process.env.GITHUB_REPO = "mprnl/backstage";
  });

  afterEach(() => {
    delete process.env.GITHUB_TOKEN;
    delete process.env.GITHUB_REPO;
  });

  it("rend une liste vide quand la reponse n'est pas du JSON", async () => {
    await withHttpDouble(
      [
        {
          match: /\/issues\?/,
          response: () => new Response("", { status: 200 }),
        },
      ],
      async () => {
        await expect(listGithubIssues()).resolves.toEqual([]);
      }
    );
  });
});
