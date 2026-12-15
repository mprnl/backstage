import type { LandingContent } from "@/app/landing-content";
import { OrbitHero } from "./OrbitHero";

/**
 * Premier écran : l'orbite des modules autour du logo, puis la ligne
 * de faits (licence, données locales, passkey, connexion) en bas.
 */
export function HeroSection({ t }: { t: LandingContent }) {
  return (
    <section className="hero">
      <div className="wrap">
        <OrbitHero t={t} />
      </div>

      <div className="wrap hero__meta-wrap">
        <p className="hero__meta hero__meta--end">
          <span>MIT</span>
          <span>{t.ui.localData}</span>
          <span>Passkey</span>
          <a href="/login">{t.hero.loginCta}</a>
        </p>
      </div>
    </section>
  );
}
