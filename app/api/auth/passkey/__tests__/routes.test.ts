import { beforeEach, describe, expect, it, vi } from "vitest";

const webauthn = {
  generateAuthenticationOptions: vi.fn(),
  generateRegistrationOptions: vi.fn(),
  verifyAuthenticationResponse: vi.fn(),
  verifyRegistrationResponse: vi.fn(),
  isoBase64URL: { toBuffer: vi.fn(() => Buffer.from("pk")), fromBuffer: vi.fn(() => "pk") },
};
const auth = {
  getUserStore: vi.fn(),
  getRpID: vi.fn(() => "localhost"),
  getOrigin: vi.fn(() => "http://localhost"),
  getCredentialById: vi.fn(),
  saveCredential: vi.fn(),
  hasCredentials: vi.fn(),
  isSetupConsumed: vi.fn(),
  isOpenBootstrapAllowed: vi.fn(),
  markSetupConsumed: vi.fn(),
};
const session = {
  createChallenge: vi.fn(),
  consumeChallenge: vi.fn(),
  createSession: vi.fn(),
  getSession: vi.fn(),
};
const pairing = {
  isValidPasskeyPairCode: vi.fn(),
  consumePasskeyPairCode: vi.fn(),
};
const config = { getConfig: vi.fn() };

vi.mock("@simplewebauthn/server", () => ({
  generateAuthenticationOptions: webauthn.generateAuthenticationOptions,
  generateRegistrationOptions: webauthn.generateRegistrationOptions,
  verifyAuthenticationResponse: webauthn.verifyAuthenticationResponse,
  verifyRegistrationResponse: webauthn.verifyRegistrationResponse,
}));
vi.mock("@simplewebauthn/server/helpers", () => ({ isoBase64URL: webauthn.isoBase64URL }));
vi.mock("@/lib/auth", () => auth);
vi.mock("@/lib/session", () => session);
vi.mock("@/lib/passkey-pairing", () => pairing);
vi.mock("@/lib/config", () => config);

const authOptions = await import("@/app/api/auth/passkey/auth-options/route");
const authVerify = await import("@/app/api/auth/passkey/auth-verify/route");
const registerOptions = await import("@/app/api/auth/passkey/register-options/route");
const registerVerify = await import("@/app/api/auth/passkey/register-verify/route");

function request(headers: Record<string, string> = {}) {
  return new Request("http://localhost/api", { headers }) as never;
}

function post(body: unknown) {
  return new Request("http://localhost/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }) as never;
}

async function json(response: Response) {
  return response.json() as Promise<Record<string, unknown>>;
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.getRpID.mockReturnValue("localhost");
  auth.getOrigin.mockReturnValue("http://localhost");
  config.getConfig.mockReturnValue({});
  session.consumeChallenge.mockResolvedValue("challenge");
  session.getSession.mockResolvedValue({ userId: "owner" });
  webauthn.generateAuthenticationOptions.mockResolvedValue({ challenge: "c1" });
  webauthn.generateRegistrationOptions.mockResolvedValue({ challenge: "c2" });
  webauthn.verifyAuthenticationResponse.mockReset();
  webauthn.verifyRegistrationResponse.mockReset();
  webauthn.verifyRegistrationResponse.mockResolvedValue({
    verified: true,
    registrationInfo: {
      credential: { id: "cred", publicKey: Buffer.from("pk"), counter: 0, transports: [] },
    },
  });
  auth.markSetupConsumed.mockReset();
  auth.markSetupConsumed.mockResolvedValue(undefined);
});

describe("auth-options", () => {
  it("refuse sans passkey enregistree", async () => {
    auth.getUserStore.mockResolvedValue({ credentials: [] });
    const response = await authOptions.GET(request());
    expect(response.status).toBe(403);
  });

  it("genere les options et enregistre le challenge", async () => {
    auth.getUserStore.mockResolvedValue({
      credentials: [{ id: "cred", publicKey: "pk", counter: 0, transports: ["internal"] }],
    });

    const response = await authOptions.GET(request());

    expect(await json(response)).toEqual({ options: { challenge: "c1" } });
    expect(session.createChallenge).toHaveBeenCalledWith("c1");
    expect(webauthn.generateAuthenticationOptions).toHaveBeenCalledWith(
      expect.objectContaining({ rpID: "localhost" })
    );
  });
});

describe("auth-verify", () => {
  const body = {
    response: {
      id: "cred",
      rawId: "raw",
      response: { authenticatorData: "a", clientDataJSON: "b", signature: "c" },
      type: "public-key",
    },
  };

  it("refuse un challenge absent", async () => {
    session.consumeChallenge.mockResolvedValue(null);
    expect((await authVerify.POST(post(body))).status).toBe(400);
  });

  it("refuse une cle inconnue", async () => {
    auth.getCredentialById.mockResolvedValue(null);
    expect((await authVerify.POST(post(body))).status).toBe(400);
  });

  it("valide une authentification et ouvre la session", async () => {
    auth.getCredentialById.mockResolvedValue({
      id: "cred",
      publicKey: "pk",
      counter: 0,
      transports: [],
    });
    webauthn.verifyAuthenticationResponse.mockResolvedValue({
      verified: true,
      authenticationInfo: { newCounter: 5 },
    });

    const response = await authVerify.POST(post(body));

    expect(await json(response)).toEqual({ verified: true });
    expect(auth.saveCredential).toHaveBeenCalledWith(
      expect.objectContaining({ counter: 5 })
    );
    expect(session.createSession).toHaveBeenCalledWith("owner");
  });

  it("refuse une verification negative ou une exception", async () => {
    auth.getCredentialById.mockResolvedValue({
      id: "cred",
      publicKey: "pk",
      counter: 0,
      transports: [],
    });
    webauthn.verifyAuthenticationResponse.mockResolvedValue({ verified: false });
    expect((await authVerify.POST(post(body))).status).toBe(400);

    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    webauthn.verifyAuthenticationResponse.mockRejectedValue(new Error("boom"));
    expect((await authVerify.POST(post(body))).status).toBe(400);
    spy.mockRestore();
  });
});

describe("register-options", () => {
  it("refuse un ajout sans session ni code d'appairage", async () => {
    auth.hasCredentials.mockResolvedValue(true);
    session.getSession.mockResolvedValue(null);
    pairing.isValidPasskeyPairCode.mockResolvedValue(false);

    const response = await registerOptions.GET(request());

    expect(response.status).toBe(401);
  });

  it("accepte un ajout avec session ou code d'appairage", async () => {
    auth.hasCredentials.mockResolvedValue(true);
    session.getSession.mockResolvedValue(null);
    pairing.isValidPasskeyPairCode.mockResolvedValue(true);

    const response = await registerOptions.GET(request({ "x-pair-code": "code" }));

    expect(await json(response)).toMatchObject({ isFirstRegistration: false });
  });

  it("refuse un bootstrap deja consomme", async () => {
    auth.hasCredentials.mockResolvedValue(false);
    config.getConfig.mockReturnValue({ SETUP_TOKEN: "secret" });
    auth.isSetupConsumed.mockResolvedValue(true);

    expect((await registerOptions.GET(request())).status).toBe(403);
  });

  it("refuse un token de bootstrap incorrect", async () => {
    auth.hasCredentials.mockResolvedValue(false);
    config.getConfig.mockReturnValue({ SETUP_TOKEN: "secret" });
    auth.isSetupConsumed.mockResolvedValue(false);

    expect((await registerOptions.GET(request({ "x-setup-token": "faux" }))).status).toBe(403);
  });

  it("accepte le token de bootstrap correct", async () => {
    auth.hasCredentials.mockResolvedValue(false);
    config.getConfig.mockReturnValue({ SETUP_TOKEN: "secret" });
    auth.isSetupConsumed.mockResolvedValue(false);

    const response = await registerOptions.GET(request({ "x-setup-token": "secret" }));

    expect(await json(response)).toMatchObject({ isFirstRegistration: true });
  });

  it("tolere le bootstrap ouvert en developpement", async () => {
    auth.hasCredentials.mockResolvedValue(false);
    config.getConfig.mockReturnValue({});
    auth.isOpenBootstrapAllowed.mockReturnValue(true);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const response = await registerOptions.GET(request());

    expect(response.status).toBe(200);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("refuse le bootstrap en production sans token", async () => {
    auth.hasCredentials.mockResolvedValue(false);
    config.getConfig.mockReturnValue({});
    auth.isOpenBootstrapAllowed.mockReturnValue(false);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await registerOptions.GET(request());

    expect(response.status).toBe(503);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});

describe("register-verify", () => {
  const body = { response: { id: "cred" } };

  it("refuse un challenge absent", async () => {
    session.consumeChallenge.mockResolvedValue(null);
    expect((await registerVerify.POST(post(body))).status).toBe(400);
  });

  it("refuse un ajout sans session ni code", async () => {
    auth.hasCredentials.mockResolvedValue(true);
    session.getSession.mockResolvedValue(null);
    pairing.consumePasskeyPairCode.mockResolvedValue(false);

    expect((await registerVerify.POST(post(body))).status).toBe(401);
  });

  it("refuse un token de bootstrap incorrect", async () => {
    auth.hasCredentials.mockResolvedValue(false);
    config.getConfig.mockReturnValue({ SETUP_TOKEN: "secret" });

    expect((await registerVerify.POST(post({ ...body, setupToken: "faux" }))).status).toBe(403);
  });

  it("refuse le bootstrap en production sans token", async () => {
    auth.hasCredentials.mockResolvedValue(false);
    config.getConfig.mockReturnValue({});
    auth.isOpenBootstrapAllowed.mockReturnValue(false);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect((await registerVerify.POST(post(body))).status).toBe(503);
    error.mockRestore();
  });

  it("enregistre la passkey et marque le bootstrap consomme", async () => {
    auth.hasCredentials.mockResolvedValue(false);
    config.getConfig.mockReturnValue({ SETUP_TOKEN: "secret" });
    webauthn.verifyRegistrationResponse.mockResolvedValue({
      verified: true,
      registrationInfo: {
        credential: { id: "cred", publicKey: Buffer.from("pk"), counter: 0, transports: [] },
      },
    });

    const response = await registerVerify.POST(post({ ...body, setupToken: "secret" }));

    expect(await json(response)).toEqual({ verified: true });
    expect(auth.saveCredential).toHaveBeenCalled();
    expect(auth.markSetupConsumed).toHaveBeenCalled();
    expect(session.createSession).toHaveBeenCalledWith("owner");
  });

  it("continue si le marquage du bootstrap echoue", async () => {
    auth.hasCredentials.mockResolvedValue(false);
    config.getConfig.mockReturnValue({ SETUP_TOKEN: "secret" });
    webauthn.verifyRegistrationResponse.mockResolvedValue({
      verified: true,
      registrationInfo: {
        credential: { id: "cred", publicKey: Buffer.from("pk"), counter: 0, transports: [] },
      },
    });
    auth.markSetupConsumed.mockRejectedValue(new Error("refus"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await registerVerify.POST(post({ ...body, setupToken: "secret" }));

    expect(await json(response)).toEqual({ verified: true });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("refuse une verification negative ou une exception", async () => {
    auth.hasCredentials.mockResolvedValue(false);
    config.getConfig.mockReturnValue({});
    auth.isOpenBootstrapAllowed.mockReturnValue(true);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    webauthn.verifyRegistrationResponse.mockResolvedValue({ verified: false });
    expect((await registerVerify.POST(post(body))).status).toBe(400);

    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    webauthn.verifyRegistrationResponse.mockRejectedValue(new Error("boom"));
    expect((await registerVerify.POST(post(body))).status).toBe(400);
    spy.mockRestore();
  });
});
