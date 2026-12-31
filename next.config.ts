import type { NextConfig } from "next";
import withBundleAnalyzer from "@next/bundle-analyzer";

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: process.cwd(),
  // Le contrat de module vit dans un workspace local, consommé en source
  // TypeScript : sans cette liste, Next laisse le paquet tel quel et le JSX ou
  // les types d'un module ne sont pas compilés (#84, ADR 0001).
  transpilePackages: ["@backstage/module-kit"],
  // Fichiers lus au runtime par `fs` : sans inclusion explicite, le build
  // standalone les omet (invisible pour l'analyse statique des imports).
  //
  // `sharp` est chargé par un `require()` dynamique depuis l'optimiseur
  // d'images de Next : le tracing n'en embarque que le package.json, d'où un
  // `/_next/image` en 500 (« Module sharp not found ») et des images cassées
  // en production. On force donc le package complet + les binaires natifs.
  outputFileTracingIncludes: {
    "/**": [
      "./public/icons/icon-192.png",
      "./scripts/*.sh",
      "./node_modules/sharp/**/*",
      "./node_modules/@img/**/*",
    ],
  },
  // Defense en profondeur du correctif #304 : le stockage de donnees reste un
  // acces `fs` dynamique, donc Turbopack peut tracer des dossiers du depot qui
  // ne servent jamais au runtime. Sans ces exclusions, `.next/standalone`
  // embarquait `.git`, `e2e/`, `docs/` et `android/` (~190 Mo a l'origine).
  // Next n'applique pas ces exclusions au point d'entree `instrumentation`
  // (#306) : ses chemins dynamiques portent donc `turbopackIgnore` directement.
  outputFileTracingExcludes: {
    "/**": [
      "./.git",
      "./.git/**",
      "./.github/**",
      "./e2e/**",
      "./test-results/**",
      "./coverage/**",
      "./docs/**",
      "./android/**",
    ],
  },
  // Le fichier Digital Asset Links doit vivre à la racine exacte
  // /.well-known/assetlinks.json : la route vit dans app/api/assetlinks et on la
  // réécrit ici (un dossier `.well-known` n'est pas fiable côté App Router).
  async rewrites() {
    return [
      {
        source: "/.well-known/assetlinks.json",
        destination: "/api/assetlinks",
      },
    ];
  },
  async headers() {    const headers = [
      { key: "X-Frame-Options", value: "DENY" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      { key: "X-DNS-Prefetch-Control", value: "on" },
    ];

    if (process.env.NODE_ENV === "production") {
      headers.push(
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
        // CSP adaptée à Next.js App Router : 'unsafe-inline' sur script-src est
        // requis pour les scripts inline de préchargement RSC.
        {
          key: "Content-Security-Policy",
          value:
            "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
            "img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' https: wss:; " +
            "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
        }
      );
    }

    return [{ source: "/(.*)", headers }];
  },
};

export default withBundleAnalyzer({
  enabled: process.env.ANALYZE === "true",
})(nextConfig);
