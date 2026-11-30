// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { EmptyState, PageHeader, Skeleton, SkeletonLines } from "../ui";

describe("PageHeader", () => {
  it("rend le surtitre, le titre, la description et les actions", () => {
    const { container } = render(
      <PageHeader
        eyebrow="Rappels"
        title="Aujourd'hui"
        description="Trois choses a faire"
        actions={<button type="button">Ajouter</button>}
      />
    );

    expect(container.textContent).toContain("Rappels");
    expect(container.querySelector("h1")?.textContent).toBe("Aujourd'hui");
    expect(container.textContent).toContain("Trois choses a faire");
    expect(container.querySelector("button")?.textContent).toBe("Ajouter");
  });

  it("omet les blocs facultatifs", () => {
    const { container } = render(<PageHeader title="Seul" />);

    expect(container.querySelector("h1")?.textContent).toBe("Seul");
    expect(container.querySelectorAll("p")).toHaveLength(0);
  });
});

describe("EmptyState", () => {
  it("rend l'icone, le titre, la description et l'action", () => {
    const { container } = render(
      <EmptyState
        icon={<span data-testid="icone">*</span>}
        title="Rien ici"
        description="Ajoute un lien"
        action={<button type="button">Nouveau</button>}
      />
    );

    expect(container.querySelector("h3")?.textContent).toBe("Rien ici");
    expect(container.textContent).toContain("Ajoute un lien");
    expect(container.querySelector("button")?.textContent).toBe("Nouveau");
    expect(container.querySelector("[data-testid='icone']")).not.toBeNull();
  });

  it("reste lisible sans contenu facultatif", () => {
    const { container } = render(<EmptyState title="Vide" />);

    expect(container.querySelector("h3")?.textContent).toBe("Vide");
    expect(container.querySelectorAll("p")).toHaveLength(0);
    expect(container.querySelector("button")).toBeNull();
  });
});

describe("Skeleton", () => {
  it("ajoute la classe demandee aux styles de base", () => {
    const { container } = render(<Skeleton className="h-3" data-testid="os" />);
    const skeleton = container.querySelector("[data-testid='os']");

    expect(skeleton?.className).toContain("animate-pulse");
    expect(skeleton?.className).toContain("h-3");
  });

  it("reste stylable sans classe supplementaire", () => {
    const { container } = render(<Skeleton />);

    expect(container.firstElementChild?.className).toContain("animate-pulse");
  });
});

describe("SkeletonLines", () => {
  it("rend le nombre de lignes demande et tronque la derniere", () => {
    const { container } = render(<SkeletonLines lines={3} lastWidth="40%" />);
    const lines = container.querySelectorAll(".animate-pulse");

    expect(lines).toHaveLength(3);
    expect((lines[2] as HTMLElement).style.width).toBe("40%");
    expect((lines[0] as HTMLElement).style.width).toBe("");
  });

  it("rend trois lignes par defaut", () => {
    const { container } = render(<SkeletonLines />);

    expect(container.querySelectorAll(".animate-pulse")).toHaveLength(3);
  });
});
