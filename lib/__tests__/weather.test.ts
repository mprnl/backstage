import { beforeEach, describe, expect, it, vi } from "vitest";

const config = { getConfig: vi.fn() };
const http = { request: vi.fn() };

vi.mock("@/lib/config", () => config);
vi.mock("@/lib/http", () => http);

const {
  getWeather,
  fetchWeatherObservation,
  fetchWeatherForecast,
  getWeatherSummary,
  getConcertWeather,
} = await import("@/lib/weather");

const currentBody = {
  name: "Paris",
  main: { temp: 12.4, feels_like: 10.1, humidity: 80 },
  weather: [{ description: "ciel clair" }],
  wind: { speed: 3.2 },
};

const forecastBody = {
  list: [
    {
      dt_txt: "2026-12-01 12:00:00",
      main: { temp: 8.5, feels_like: 6.2 },
      weather: [{ description: "pluie" }],
    },
    {
      dt_txt: "2026-12-02 12:00:00",
      main: { temp: 9.5, feels_like: 7.2 },
      weather: [{ description: "nuages" }],
    },
  ],
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  vi.clearAllMocks();
  config.getConfig.mockReturnValue({ OPENWEATHERMAP_API_KEY: "cle" });
});

describe("getWeather", () => {
  it("signale l'absence de cle API", async () => {
    config.getConfig.mockReturnValue({});

    await expect(getWeather("Paris")).resolves.toContain("clé API météo non configurée");
    expect(http.request).not.toHaveBeenCalled();
  });

  it("signale une ville introuvable", async () => {
    http.request.mockResolvedValue(json({}, 404));

    await expect(getWeather("Nulle-Part")).resolves.toBe('Ville "Nulle-Part" introuvable.');
  });

  it("signale une erreur HTTP", async () => {
    http.request.mockResolvedValue(json({}, 500));

    await expect(getWeather("Paris")).resolves.toBe("Erreur API météo (500).");
  });

  it("signale une reponse invalide", async () => {
    http.request.mockResolvedValue(new Response("pas du json", { status: 200 }));

    await expect(getWeather("Paris")).resolves.toBe("Erreur : réponse météo invalide.");
  });

  it("rend la meteo detaillee", async () => {
    http.request.mockResolvedValue(json(currentBody));

    const text = await getWeather("Paris");

    expect(text).toContain("**Paris** : 12.4°C (ressenti 10.1°C)");
    expect(text).toContain("ciel clair");
    expect(text).toContain("Humidité : 80%");
    expect(text).toContain("Vent : 3.2 m/s");
    expect(http.request).toHaveBeenCalledWith(
      expect.stringContaining("q=Paris"),
      expect.objectContaining({ label: "openweathermap", retries: 0 })
    );
  });

  it("encode une erreur reseau", async () => {
    http.request.mockRejectedValue(new Error("timeout"));

    await expect(getWeather("Paris")).resolves.toBe("Erreur : timeout");
  });
});

describe("fetchWeatherObservation", () => {
  it("rend null sans cle API", async () => {
    config.getConfig.mockReturnValue({});
    await expect(fetchWeatherObservation("Paris")).resolves.toBeNull();
  });

  it("rend null sur une reponse en echec ou invalide", async () => {
    http.request.mockResolvedValueOnce(json({}, 503));
    await expect(fetchWeatherObservation("Paris")).resolves.toBeNull();

    http.request.mockResolvedValueOnce(json({ name: "Paris" }));
    await expect(fetchWeatherObservation("Paris")).resolves.toBeNull();
  });

  it("rend l'observation structuree", async () => {
    http.request.mockResolvedValue(json(currentBody));

    await expect(fetchWeatherObservation("Paris")).resolves.toEqual({
      city: "Paris",
      temperatureC: 12.4,
      feelsLikeC: 10.1,
      humidity: 80,
      windMs: 3.2,
      description: "ciel clair",
    });
  });

  it("rend null quand le reseau echoue", async () => {
    http.request.mockRejectedValue(new Error("offline"));
    await expect(fetchWeatherObservation("Paris")).resolves.toBeNull();
  });
});

describe("fetchWeatherForecast", () => {
  it("rend null sans cle API", async () => {
    config.getConfig.mockReturnValue({});
    await expect(fetchWeatherForecast("Trabendo", "2026-12-01")).resolves.toBeNull();
  });

  it("rend null sur une reponse en echec, invalide ou sans le jour", async () => {
    http.request.mockResolvedValueOnce(json({}, 500));
    await expect(fetchWeatherForecast("Trabendo", "2026-12-01")).resolves.toBeNull();

    http.request.mockResolvedValueOnce(new Response("pas du json", { status: 200 }));
    await expect(fetchWeatherForecast("Trabendo", "2026-12-01")).resolves.toBeNull();

    http.request.mockResolvedValueOnce(json(forecastBody));
    await expect(fetchWeatherForecast("Trabendo", "2026-13-01")).resolves.toBeNull();
  });

  it("rend la prevision du jour demande", async () => {
    http.request.mockResolvedValue(json(forecastBody));

    await expect(fetchWeatherForecast("Trabendo", "2026-12-01T20:00:00.000Z")).resolves.toEqual({
      at: "2026-12-01 12:00:00",
      temperatureC: 8.5,
      feelsLikeC: 6.2,
      description: "pluie",
    });
  });

  it("rend null quand le reseau echoue", async () => {
    http.request.mockRejectedValue(new Error("offline"));
    await expect(fetchWeatherForecast("Trabendo", "2026-12-01")).resolves.toBeNull();
  });
});

describe("getWeatherSummary", () => {
  it("resume l'observation disponible", async () => {
    http.request.mockResolvedValue(json(currentBody));

    await expect(getWeatherSummary("Paris")).resolves.toBe(
      "12.4°C (ressenti 10.1°C), ciel clair"
    );
  });

  it("rend une chaine vide sans observation", async () => {
    http.request.mockResolvedValue(json({}, 500));
    await expect(getWeatherSummary("Paris")).resolves.toBe("");
  });
});

describe("getConcertWeather", () => {
  it("signale l'absence de cle API", async () => {
    config.getConfig.mockReturnValue({});

    await expect(getConcertWeather("Trabendo", "2026-12-01")).resolves.toBe(
      "Météo non disponible"
    );
  });

  it("signale une reponse en echec ou invalide", async () => {
    http.request.mockResolvedValueOnce(json({}, 500));
    await expect(getConcertWeather("Trabendo", "2026-12-01")).resolves.toBe(
      "Météo non disponible"
    );

    http.request.mockResolvedValueOnce(new Response("pas du json", { status: 200 }));
    await expect(getConcertWeather("Trabendo", "2026-12-01")).resolves.toBe(
      "Météo non disponible"
    );
  });

  it("signale une date absente de la prevision", async () => {
    http.request.mockResolvedValue(json(forecastBody));

    await expect(getConcertWeather("Trabendo", "2026-13-01")).resolves.toBe(
      "Météo non disponible pour cette date"
    );
  });

  it("rend la prevision du concert", async () => {
    http.request.mockResolvedValue(json(forecastBody));

    await expect(getConcertWeather("Trabendo", "2026-12-02T20:00:00.000Z")).resolves.toBe(
      "9.5°C (ressenti 7.2°C), nuages"
    );
  });

  it("signale une panne reseau", async () => {
    http.request.mockRejectedValue(new Error("offline"));
    await expect(getConcertWeather("Trabendo", "2026-12-01")).resolves.toBe(
      "Météo non disponible"
    );
  });
});
