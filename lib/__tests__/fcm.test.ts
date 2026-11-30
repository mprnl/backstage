import { beforeEach, describe, expect, it, vi } from "vitest";

const fs = { readFile: vi.fn() };
const devices = {
  listDevices: vi.fn(),
  removeDevice: vi.fn(),
  touchDevice: vi.fn(),
};
const logger = { serverLog: vi.fn() };
const http = { request: vi.fn() };

const authDeps = vi.hoisted(() => {
  const getAccessToken = vi.fn();
  const getClient = vi.fn();
  const GoogleAuth = vi.fn(function (this: unknown) {
    return { getClient };
  });
  return { getAccessToken, getClient, GoogleAuth };
});

async function loadFcm() {
  return import("@/lib/fcm");
}

function serviceAccount() {
  fs.readFile.mockResolvedValue(JSON.stringify({ project_id: "backstage-test" }));
}

function token(value: string | null = "jeton") {
  authDeps.getAccessToken.mockResolvedValue({ token: value });
  authDeps.getClient.mockResolvedValue({ getAccessToken: authDeps.getAccessToken });
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  // `vi.doMock` apres `resetModules` : le module fcm garde un etat (compte de
  // service en cache, marqueur d'absence) que chaque cas doit retrouver neuf.
  vi.doMock("node:fs/promises", () => fs);
  vi.doMock("@/lib/fcm-devices", () => devices);
  vi.doMock("@/lib/logger", () => logger);
  vi.doMock("@/lib/http", () => http);
  vi.doMock("google-auth-library", () => ({ GoogleAuth: authDeps.GoogleAuth }));
  serviceAccount();
  devices.listDevices.mockResolvedValue([{ token: "t1" }]);
  devices.removeDevice.mockResolvedValue(true);
  devices.touchDevice.mockResolvedValue(true);
  logger.serverLog.mockResolvedValue(undefined);
  token();
});

describe("configuration FCM", () => {
  it("detecte un compte de service valide", async () => {
    const { isFcmConfigured } = await loadFcm();
    await expect(isFcmConfigured()).resolves.toBe(true);
  });

  it("desactive FCM quand le compte de service manque", async () => {
    fs.readFile.mockRejectedValue(new Error("absent"));
    const { isFcmConfigured, sendFcmToAll } = await loadFcm();

    await expect(isFcmConfigured()).resolves.toBe(false);
    await expect(sendFcmToAll({ title: "t", body: "b" })).resolves.toEqual({
      sent: false,
      devices: 1,
    });
    expect(http.request).not.toHaveBeenCalled();
  });

  it("desactive FCM quand le compte de service n'a pas de projet", async () => {
    fs.readFile.mockResolvedValue(JSON.stringify({}));
    const { isFcmConfigured } = await loadFcm();

    await expect(isFcmConfigured()).resolves.toBe(false);
    expect(logger.serverLog).toHaveBeenCalledWith(
      "fcm",
      "error",
      "compte de service sans project_id"
    );
  });
});

describe("sendFcmToAll", () => {
  it("ne fait rien sans appareil", async () => {
    devices.listDevices.mockResolvedValue([]);
    const { sendFcmToAll } = await loadFcm();

    await expect(sendFcmToAll({ title: "t", body: "b" })).resolves.toEqual({
      sent: false,
      devices: 0,
    });
    expect(fs.readFile).not.toHaveBeenCalled();
    expect(http.request).not.toHaveBeenCalled();
  });

  it("envoie a chaque appareil et met a jour sa date", async () => {
    devices.listDevices.mockResolvedValue([{ token: "t1" }, { token: "t2" }]);
    http.request.mockResolvedValue(new Response("{}", { status: 200 }));
    const { sendFcmToAll } = await loadFcm();

    await expect(
      sendFcmToAll({
        title: "Rappel",
        body: "Echeance",
        tag: "r1",
        type: "reminder",
        url: "/reminders",
        promoted: true,
        criticalText: "Maintenant",
        progress: 2,
        progressMax: 5,
        dismiss: true,
      })
    ).resolves.toEqual({ sent: true, devices: 2 });

    expect(http.request).toHaveBeenCalledTimes(2);
    expect(devices.touchDevice).toHaveBeenCalledTimes(2);
    const init = http.request.mock.calls[0]?.[1] as RequestInit;
    expect(init.headers).toMatchObject({ Authorization: "Bearer jeton" });
    const body = JSON.parse(init.body as string);
    expect(body.message.data).toEqual({
      title: "Rappel",
      body: "Echeance",
      tag: "r1",
      type: "reminder",
      url: "/reminders",
      promoted: "1",
      criticalText: "Maintenant",
      progress: "2",
      progressMax: "5",
      dismiss: "1",
    });
    expect(http.request.mock.calls[0]?.[0]).toBe(
      "https://fcm.googleapis.com/v1/projects/backstage-test/messages:send"
    );
  });

  it("purge un jeton mort et garde les autres envois", async () => {
    devices.listDevices.mockResolvedValue([{ token: "vivant" }, { token: "mort" }]);
    http.request.mockImplementation(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      if (body.message.token === "mort") {
        return new Response(
          JSON.stringify({ error: { details: [{ errorCode: "UNREGISTERED" }] } }),
          { status: 404 }
        );
      }
      return new Response("{}", { status: 200 });
    });
    const { sendFcmToAll } = await loadFcm();

    await expect(sendFcmToAll({ title: "t", body: "b" })).resolves.toEqual({
      sent: true,
      devices: 2,
    });

    expect(devices.removeDevice).toHaveBeenCalledWith("mort");
    expect(devices.touchDevice).toHaveBeenCalledWith("vivant");
  });

  it("journalise un refus sans purger un jeton valide", async () => {
    http.request.mockResolvedValue(
      new Response(JSON.stringify({ error: { status: "INTERNAL" } }), { status: 500 })
    );
    const { sendFcmToAll } = await loadFcm();

    await expect(sendFcmToAll({ title: "t", body: "b" })).resolves.toEqual({
      sent: false,
      devices: 1,
    });

    expect(devices.removeDevice).not.toHaveBeenCalled();
    expect(logger.serverLog).toHaveBeenCalledWith(
      "fcm",
      "error",
      expect.stringContaining("envoi refuse (500 INTERNAL)")
    );
  });

  it("traite un corps d'erreur non JSON", async () => {
    http.request.mockResolvedValue(new Response("<html>panne</html>", { status: 500 }));
    const { sendFcmToAll } = await loadFcm();

    await expect(sendFcmToAll({ title: "t", body: "b" })).resolves.toEqual({
      sent: false,
      devices: 1,
    });
    expect(logger.serverLog).toHaveBeenCalledWith(
      "fcm",
      "error",
      expect.stringContaining("envoi refuse (500")
    );
  });

  it("rend false quand l'authentification echoue", async () => {
    authDeps.getClient.mockRejectedValue(new Error("auth"));
    const { sendFcmToAll } = await loadFcm();

    await expect(sendFcmToAll({ title: "t", body: "b" })).resolves.toEqual({
      sent: false,
      devices: 1,
    });
    expect(logger.serverLog).toHaveBeenCalledWith(
      "fcm",
      "error",
      "authentification FCM impossible",
      expect.any(Error)
    );
  });

  it("rend false sans jeton d'acces", async () => {
    token(null);
    const { sendFcmToAll } = await loadFcm();

    await expect(sendFcmToAll({ title: "t", body: "b" })).resolves.toEqual({
      sent: false,
      devices: 1,
    });
    expect(http.request).not.toHaveBeenCalled();
  });

  it("avale une panne d'envoi et journalise", async () => {
    http.request.mockRejectedValue(new Error("reseau"));
    const { sendFcmToAll } = await loadFcm();

    await expect(sendFcmToAll({ title: "t", body: "b" })).resolves.toEqual({
      sent: false,
      devices: 1,
    });
    expect(logger.serverLog).toHaveBeenCalledWith(
      "fcm",
      "error",
      "envoi FCM échoué",
      expect.any(Error),
      true
    );
  });

  it("avale une panne de lecture des appareils", async () => {
    devices.listDevices.mockRejectedValue(new Error("store"));
    const { sendFcmToAll } = await loadFcm();

    await expect(sendFcmToAll({ title: "t", body: "b" })).resolves.toEqual({
      sent: false,
      devices: 0,
    });
  });
});
