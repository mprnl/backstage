import type { LandingContent } from "@/app/landing-content";
import { OrbitHero } from "./OrbitHero";

/**
 * Premier écran : l'orbite des modules autour du logo, puis l'index
 * des six domaines. Aucune capture d'écran.
 */
export function HeroSection({ t }: { t: LandingContent }) {
  return (
    <section className="hero">
      <div className="wrap">
        <OrbitHero t={t} />
      </div>

      <div className="wrap">
        <div className="index">
          {t.modules.items.map((item) => (
            <div key={item.name} className="idx">
              <span className="idx__name">{item.name}</span>
              <span className="idx__note">{item.short}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
