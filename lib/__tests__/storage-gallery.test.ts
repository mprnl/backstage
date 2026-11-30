import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GalleryData, GalleryItem } from "@/lib/types";

const core = { readOrCreate: vi.fn(), mutateJson: vi.fn() };

vi.mock("@/lib/storage-core", () => core);

const { getGallery, updateGalleryItem } = await import("@/lib/storage/gallery");

let data: GalleryData;

beforeEach(() => {
  vi.clearAllMocks();
  data = { items: [] };
  core.readOrCreate.mockImplementation(async () => data);
  core.mutateJson.mockImplementation(
    async (
      _file: string,
      _fallback: unknown,
      mutator: (value: GalleryData) => unknown
    ) => mutator(data)
  );
});

function galleryItem(overrides: Partial<GalleryItem> = {}): GalleryItem {
  return {
    id: "g1",
    concertId: "c1",
    title: "Shooting Rapstar",
    status: "selecting",
    totalPhotos: 120,
    selectedPhotos: 0,
    editedPhotos: 0,
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-01T10:00:00.000Z",
    ...overrides,
  };
}

describe("storage de la galerie", () => {
  it("lit le fichier de la galerie", async () => {
    data = { items: [galleryItem()] as GalleryData["items"] };
    await expect(getGallery()).resolves.toEqual(data);
  });

  it("met a jour les champs d'un shooting", async () => {
    data = { items: [galleryItem()] as GalleryData["items"] };

    const updated = await updateGalleryItem("g1", {
      status: "delivered",
      selectedPhotos: 40,
      deliveredTo: "Rapstar",
    });

    expect(updated).toMatchObject({
      status: "delivered",
      selectedPhotos: 40,
      deliveredTo: "Rapstar",
    });
    expect(data.items[0]).toEqual(updated);
  });

  it("rend null pour un shooting inconnu", async () => {
    data = { items: [galleryItem()] as GalleryData["items"] };
    await expect(updateGalleryItem("absent", { totalPhotos: 10 })).resolves.toBeNull();
  });
});
