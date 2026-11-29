import { describe, expect, it } from "vitest";
import {
  assertToolEmpty,
  assertToolOk,
  createTestContext,
  expectValidModule,
  runTool,
  withTempDataDir,
} from "@backstage/module-kit/testing";

import module from "../module";
import { photoShootsDataSchema } from "../schema";
import { photoShootsStore } from "../store";
import { addPhotoShootTool, listPhotoShootsTool, updatePhotoShootTool } from "../tools";

const ctx = createTestContext({ moduleId: "photo" });

describe("module photo", () => {
  it("passe les regles de manifeste du noyau", () => {
    expectValidModule(module);
  });

  it("declare ses trois outils avec leur effet", () => {
    expect(module.tools?.map((tool) => tool.name)).toEqual(["add", "update", "list"]);
    expect(addPhotoShootTool.sideEffect).toBe("write");
    expect(updatePhotoShootTool.sideEffect).toBe("write");
    expect(listPhotoShootsTool.sideEffect).toBe("read");
  });

  it("lit et ecrit le fichier historique, sans deplacement", () => {
    expect(photoShootsStore.path).toBe("photo-shoots.json");
  });
});

describe("outils photo", () => {
  it("ajoute un shooting et le relit dans le store", async () => {
    await withTempDataDir(async () => {
      const result = assertToolOk(
        await runTool(
          addPhotoShootTool,
          { title: "Concert Muse", date: "2099-05-01", client: "Muse" },
          ctx
        )
      );
      expect(result.text).toContain("Concert Muse");

      const stored = await photoShootsStore.read();
      expect(stored.shoots).toHaveLength(1);
      expect(stored.shoots[0]).toMatchObject({
        title: "Concert Muse",
        client: "Muse",
        date: "2099-05-01",
        status: "upcoming",
      });
    });
  });

  it("donne le statut 'done' a une date passee", async () => {
    await withTempDataDir(async () => {
      assertToolOk(
        await runTool(
          addPhotoShootTool,
          { title: "Vieux shooting", date: "2020-01-01", client: "Salle" },
          ctx
        )
      );
      const stored = await photoShootsStore.read();
      expect(stored.shoots[0]?.status).toBe("done");
    });
  });

  it("respecte un statut explicite", async () => {
    await withTempDataDir(async () => {
      assertToolOk(
        await runTool(
          addPhotoShootTool,
          { title: "Deja trie", date: "2020-01-01", client: "Salle", status: "sorted" },
          ctx
        )
      );
      const stored = await photoShootsStore.read();
      expect(stored.shoots[0]?.status).toBe("sorted");
    });
  });

  it("met a jour un shooting existant", async () => {
    await withTempDataDir(async () => {
      assertToolOk(
        await runTool(
          addPhotoShootTool,
          { title: "Concert Muse", date: "2099-05-01", client: "Muse" },
          ctx
        )
      );
      const [shoot] = (await photoShootsStore.read()).shoots;
      expect(shoot).toBeDefined();

      const result = assertToolOk(
        await runTool(
          updatePhotoShootTool,
          { id: shoot?.id ?? "", status: "sent", photosSent: 12 },
          ctx
        )
      );
      expect(result.text).toContain("12 photos");

      const updated = (await photoShootsStore.read()).shoots[0];
      expect(updated).toMatchObject({ status: "sent", photosSent: 12 });
    });
  });

  it("rend un resultat vide pour un identifiant inconnu", async () => {
    await withTempDataDir(async () => {
      assertToolEmpty(await runTool(updatePhotoShootTool, { id: "absent" }, ctx));
    });
  });

  it("liste les shootings enregistres", async () => {
    await withTempDataDir(async () => {
      assertToolOk(
        await runTool(
          addPhotoShootTool,
          { title: "Concert Muse", date: "2099-05-01", client: "Muse" },
          ctx
        )
      );
      const result = assertToolOk(await runTool(listPhotoShootsTool, {}, ctx));
      expect(result.text).toContain("Concert Muse");
    });
  });

  it("dit qu'il n'y a rien plutot que d'inventer", async () => {
    await withTempDataDir(async () => {
      assertToolEmpty(await runTool(listPhotoShootsTool, {}, ctx));
    });
  });

  it("rejette un titre vide et un statut inconnu", async () => {
    await withTempDataDir(async () => {
      const emptyTitle = await runTool(
        addPhotoShootTool,
        { title: "   ", date: "2099-05-01", client: "Muse" },
        ctx
      );
      expect(emptyTitle.status).toBe("error");

      expect(
        addPhotoShootTool.params.safeParse({
          title: "x",
          date: "2099-05-01",
          client: "y",
          status: "inconnu",
        }).success
      ).toBe(false);
      expect((await photoShootsStore.read()).shoots).toHaveLength(0);
    });
  });
});

describe("schema des shootings", () => {
  it("accepte une entree telle que l'application l'ecrit aujourd'hui", () => {
    expect(
      photoShootsDataSchema.safeParse({
        shoots: [
          {
            id: "s1",
            title: "Concert Muse",
            date: "2099-05-01",
            client: "Muse",
            status: "upcoming",
            galleryLink: "https://exemple.test/muse",
            photosSent: 12,
            notes: "Backstage",
            createdAt: "2026-11-17T10:00:00.000Z",
            updatedAt: "2026-11-17T10:00:00.000Z",
          },
        ],
      }).success
    ).toBe(true);
  });

  it("conserve les champs inconnus au lieu de les supprimer", () => {
    const parsed = photoShootsDataSchema.parse({ shoots: [], champFutur: "garde-moi" });
    expect(parsed).toHaveProperty("champFutur", "garde-moi");
  });

  it("refuse un shooting sans identifiant", () => {
    expect(
      photoShootsDataSchema.safeParse({
        shoots: [
          {
            title: "x",
            date: "2026-01-01",
            client: "y",
            status: "upcoming",
            createdAt: "",
            updatedAt: "",
          },
        ],
      }).success
    ).toBe(false);
  });
});
