// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ChatProvider, useChatContext } from "@/lib/chat-context";

describe("useChatContext hors provider", () => {
  it("rend un contexte inerte utilisable", () => {
    const { result } = renderHook(() => useChatContext());

    expect(result.current.busy).toBe(false);
    expect(result.current.activeTools).toEqual({});
    expect(() => {
      result.current.registerToolStart({ id: "t1", name: "add" });
      result.current.registerToolResult("add", "ok", false);
      result.current.clearActiveTools();
      result.current.dismissLastFinishedTool();
      result.current.setStreamingActive(true);
    }).not.toThrow();
  });
});

describe("ChatProvider", () => {
  function setup() {
    return renderHook(() => useChatContext(), { wrapper: ChatProvider });
  }

  it("enregistre un outil en cours et rend le chat occupe", () => {
    const { result } = setup();

    act(() => {
      result.current.registerToolStart({ id: "t1", name: "add", arguments: "{}" });
    });

    expect(result.current.activeTools.t1).toMatchObject({
      id: "t1",
      name: "add",
      status: "running",
      arguments: "{}",
    });
    expect(result.current.activeTools.t1?.startedAt).toBeGreaterThan(0);
    expect(result.current.busy).toBe(true);
  });

  it("respecte un statut initial explicite", () => {
    const { result } = setup();

    act(() => {
      result.current.registerToolStart({ id: "t1", name: "add", status: "success" });
    });

    expect(result.current.activeTools.t1?.status).toBe("success");
  });

  it("termine un outil et expose son resultat", () => {
    const { result } = setup();

    act(() => {
      result.current.registerToolStart({ id: "t1", name: "add" });
    });
    act(() => {
      result.current.registerToolResult("add", "ligne 1\nligne 2", false, 120);
    });

    expect(result.current.activeTools).toEqual({});
    expect(result.current.lastFinishedTool).toMatchObject({
      name: "add",
      status: "success",
      result: "ligne 1\nligne 2",
      duration: 120,
      resultCount: 2,
    });
    expect(result.current.busy).toBe(false);
  });

  it("marque une erreur et compte au moins un resultat vide", () => {
    const { result } = setup();

    act(() => {
      result.current.registerToolStart({ id: "t1", name: "add", duration: 50 });
    });
    act(() => {
      result.current.registerToolResult("add", "", true);
    });

    expect(result.current.lastFinishedTool).toMatchObject({
      status: "error",
      resultCount: 1,
      duration: 50,
    });
  });

  it("ignore un resultat sans outil correspondant", () => {
    const { result } = setup();

    act(() => {
      result.current.registerToolResult("absent", "ok", false);
    });

    expect(result.current.lastFinishedTool).toBeNull();
    expect(result.current.activeTools).toEqual({});
  });

  it("vide les outils et ferme le dernier resultat", () => {
    const { result } = setup();

    act(() => {
      result.current.registerToolStart({ id: "t1", name: "add" });
      result.current.registerToolStart({ id: "t2", name: "list" });
    });
    act(() => {
      result.current.clearActiveTools();
    });
    expect(result.current.activeTools).toEqual({});
    expect(result.current.busy).toBe(false);

    act(() => {
      result.current.registerToolStart({ id: "t3", name: "add" });
      result.current.registerToolResult("add", "ok", false);
    });
    expect(result.current.lastFinishedTool).not.toBeNull();
    act(() => {
      result.current.dismissLastFinishedTool();
    });
    expect(result.current.lastFinishedTool).toBeNull();
  });

  it("rend le chat occupe pendant le streaming", () => {
    const { result } = setup();

    act(() => {
      result.current.setStreamingActive(true);
    });
    expect(result.current.busy).toBe(true);

    act(() => {
      result.current.setStreamingActive(false);
    });
    expect(result.current.busy).toBe(false);
  });
});
