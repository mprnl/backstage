import { beforeEach, describe, expect, it, vi } from "vitest";

import type { WatchLaterData, WatchLaterItem } from "@/modules/watch-later/schema";

const store = {
  read: vi.fn<() => Promise<WatchLaterData>>(),
  mutate: vi.fn(),
};

vi.mock("@/modules/watch-later/store", () => ({ watchLaterStore: store }));

const {
  getWatchLater,
  addWatchLaterItem,
  updateWatchLaterItem,
  deleteWatchLaterItem,
  reorderWatchLaterItems,
} = await import("@/modules/watch-later/service");

function item(overrides: Partial<WatchLaterItem> = {}): WatchLaterItem {
  return {
    id: "w1",
    url: "https://example.com/a",
    title: "Un article",
    read: false,
    source: "example.com",
    category: "article",
    createdAt: "2026-11-01T10:00:00.000Z",
    ...overrides,
  };
}

let data: WatchLaterData;

beforeEach(() => {
  vi.clearAllMocks();
  data = { items: [] };
  store.read.mockImplementation(async () => data);
  store.mutate.mockImplementation(async (mutator: (value: WatchLaterData) => unknown) => {
    return mutator(data);
  });
});

describe("getWatchLater", () => {
  it("lit la liste du store", async () => {
    data = { items: [item()] };
    await expect(getWatchLater()).resolves.toEqual({ items: [item()] });
  });
});

describe("addWatchLaterItem", () => {
  it("deduit la source et la categorie de l'URL", async () => {
    const created = await addWatchLaterItem({
      url: "https://www.youtube.com/watch?v=1",
      title: "Video",
    });

    expect(created.source).toBe("youtube.com");
    expect(created.category).toBe("video");
    expect(created.read).toBe(false);
    expect(created.id).toBeTruthy();
    expect(data.items).toEqual([created]);
  });

  it("respecte une source et une categorie explicites", async () => {
    const created = await addWatchLaterItem({
      url: "https://example.com/a",
      title: "Article",
      source: "Salle de concert",
      category: "other",
    });

    expect(created.source).toBe("Salle de concert");
    expect(created.category).toBe("other");
  });

  it("classe une URL invalide en lien divers", async () => {
    const created = await addWatchLaterItem({ url: "pas une url", title: "Brut" });

    expect(created.source).toBe("lien");
    expect(created.category).toBe("other");
  });

  it("reconnait les categories usuelles", async () => {
    const spotify = await addWatchLaterItem({
      url: "https://open.spotify.com/track/1",
      title: "Musique",
    });
    const photo = await addWatchLaterItem({
      url: "https://images.example.com/photo.jpg",
      title: "Photo",
    });
    const article = await addWatchLaterItem({
      url: "https://medium.com/article",
      title: "Article",
    });

    expect(spotify.category).toBe("music");
    expect(photo.category).toBe("photo");
    expect(article.category).toBe("article");
  });
});

describe("updateWatchLaterItem", () => {
  it("modifie les champs demandes", async () => {
    data = { items: [item()] };

    const updated = await updateWatchLaterItem("w1", {
      title: "Nouveau titre",
      read: true,
      aiTags: ["musique"],
      summary: "Court",
    });

    expect(updated).toMatchObject({
      title: "Nouveau titre",
      read: true,
      aiTags: ["musique"],
      summary: "Court",
    });
    expect(data.items[0]).toEqual(updated);
  });

  it("rend null pour un identifiant inconnu", async () => {
    data = { items: [item()] };
    await expect(updateWatchLaterItem("absent", { read: true })).resolves.toBeNull();
  });
});

describe("deleteWatchLaterItem", () => {
  it("supprime l'element et rend true", async () => {
    data = { items: [item(), item({ id: "w2" })] };

    await expect(deleteWatchLaterItem("w1")).resolves.toBe(true);
    expect(data.items.map((entry) => entry.id)).toEqual(["w2"]);
  });

  it("rend false quand rien n'a ete supprime", async () => {
    data = { items: [item()] };
    await expect(deleteWatchLaterItem("absent")).resolves.toBe(false);
  });
});

describe("reorderWatchLaterItems", () => {
  it("place les identifiants demandes en tete et garde les autres", async () => {
    data = { items: [item({ id: "a" }), item({ id: "b" }), item({ id: "c" })] };

    await expect(reorderWatchLaterItems(["c", "a"])).resolves.toBe(true);

    expect(data.items.map((entry) => entry.id)).toEqual(["c", "a", "b"]);
  });

  it("ignore un identifiant inconnu sans perdre les elements", async () => {
    data = { items: [item({ id: "a" })] };

    await reorderWatchLaterItems(["absent"]);

    expect(data.items.map((entry) => entry.id)).toEqual(["a"]);
  });
});
