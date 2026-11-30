import { describe, expect, it, vi } from "vitest";
import {
  assertToolError,
  assertToolOk,
  createTestContext,
  expectValidModule,
  runTool,
  withTempDataDir,
} from "@backstage/module-kit/testing";

import module from "../module";
import { intentionsStore } from "../store";
import { scheduleFollowupTool } from "../tools";

const ctx = createTestContext({ moduleId: "followups" });

describe("outil relance", () => {
  it("declare un manifeste valide", () => {
    expect(() => expectValidModule(module)).not.toThrow();
  });

  it("programme une relance et confirme par relecture", async () => {
    await withTempDataDir(async () => {
      assertToolOk(
        await runTool(
          scheduleFollowupTool,
          { subject: "le dossier UX", due_at: "2026-11-27T18:00:00" },
          ctx
        )
      );

      const { intentions } = await intentionsStore.read();
      expect(intentions).toHaveLength(1);
      expect(intentions[0]?.subject).toBe("le dossier UX");
      expect(intentions[0]?.status).toBe("pending");
    });
  });

  it("signale un echec si la relecture ne retrouve pas la relance", async () => {
    await withTempDataDir(async () => {
      const read = vi
        .spyOn(intentionsStore, "read")
        .mockResolvedValue({ intentions: [] });

      const result = assertToolError(
        await runTool(
          scheduleFollowupTool,
          { subject: "le dossier UX", due_at: "2026-11-27T18:00:00" },
          ctx
        )
      );
      expect(result.text).toContain("ecriture non confirmee");
      read.mockRestore();
    });
  });

  it("rejette une echeance invalide avant toute ecriture", async () => {
    await withTempDataDir(async () => {
      assertToolError(
        await runTool(
          scheduleFollowupTool,
          { subject: "Relance", due_at: "pas-une-date" },
          ctx
        ),
        /Echeance invalide/
      );
      const { intentions } = await intentionsStore.read();
      expect(intentions).toHaveLength(0);
    });
  });
});

describe("description de la relance", () => {
  it("rend le sujet et l'echeance", () => {
    expect(
      scheduleFollowupTool.describeAction?.({
        subject: "le dossier",
        due_at: "2026-12-01T09:00:00",
      } as never)
    ).toBe("Programmer une relance « le dossier » pour le 2026-12-01T09:00:00");
  });
});
