import { describe, expect, it } from "vitest";
import {
  assertToolEmpty,
  assertToolError,
  assertToolOk,
  createTestContext,
  expectValidModule,
  runTool,
} from "@backstage/module-kit/testing";

import module from "../module";
import { createGithubIssueTool, listGithubIssuesTool } from "../tools";

const repo = "mprnl/backstage";

const github = {
  isConfigured: () => true,
  repo: () => repo,
  createIssue: async (draft: { title: string; body: string; labels?: readonly string[] }) => ({
    number: 42,
    title: draft.title,
    state: "open",
    url: `https://github.com/${repo}/issues/42`,
    labels: draft.labels ?? [],
  }),
  listIssues: async () => [],
};

const ctx = createTestContext({ moduleId: "github", github });

describe("outil creation d'issue", () => {
  it("declare un manifeste valide", () => {
    expect(() => expectValidModule(module)).not.toThrow();
  });

  it("cree une issue et annonce son URL", async () => {
    const result = assertToolOk(
      await runTool(
        createGithubIssueTool,
        { title: "Bug du chat", body: "Le chat ne repond plus.", labels: ["bug"] },
        ctx
      )
    );
    expect(result.text).toContain("Issue #42 creee sur mprnl/backstage");
    expect(result.text).toContain("https://github.com/mprnl/backstage/issues/42");
    expect(result.text).toContain("Libelles : bug");
  });

  it("rejette un libelle inconnu avant tout appel", () => {
    const parsed = createGithubIssueTool.params.safeParse({
      title: "Bug du chat",
      body: "Corps.",
      labels: ["urgent"],
    });
    expect(parsed.success).toBe(false);
  });

  it("signale une configuration absente", async () => {
    const unconfigured = createTestContext({
      moduleId: "github",
      github: { ...github, isConfigured: () => false },
    });
    assertToolError(
      await runTool(createGithubIssueTool, { title: "Bug", body: "Corps." }, unconfigured),
      /GitHub non configure/
    );
  });

  it("exige un titre et un corps", () => {
    expect(createGithubIssueTool.params.safeParse({ title: "", body: "B" }).success).toBe(false);
    expect(createGithubIssueTool.params.safeParse({ title: "T", body: "" }).success).toBe(false);
  });

  it("signale une capacite github absente de l'hote", async () => {
    const noGithub = createTestContext({ moduleId: "github" });
    assertToolError(
      await runTool(createGithubIssueTool, { title: "Bug", body: "Corps." }, noGithub),
      /GitHub non configure/
    );
  });
});

describe("outil liste d'issues", () => {
  it("rend le statut empty quand le depot n'a rien", async () => {
    const result = assertToolEmpty(
      await runTool(listGithubIssuesTool, { state: "open" }, ctx)
    );
    expect(result.text).toBe("Aucune issue open sur mprnl/backstage.");
  });

  it("liste les issues renvoyees par l'hote", async () => {
    const populated = createTestContext({
      moduleId: "github",
      github: {
        ...github,
        listIssues: async () => [
          {
            number: 7,
            title: "Ecran blanc",
            state: "open",
            url: "https://github.com/mprnl/backstage/issues/7",
            labels: ["bug"],
          },
        ],
      },
    });
    const result = assertToolOk(await runTool(listGithubIssuesTool, {}, populated));
    expect(result.text).toBe("- #7 [open] Ecran blanc (bug)");
  });

  it("signale une configuration absente", async () => {
    const noGithub = createTestContext({ moduleId: "github" });
    assertToolError(
      await runTool(listGithubIssuesTool, {}, noGithub),
      /GitHub non configure/
    );
  });
});
