"use client";

import { useLayoutEffect, useMemo, useRef, type CSSProperties } from "react";
import Image from "next/image";
import { ArrowRight, Sparkles } from "lucide-react";
import type { LandingContent, OrbitModule } from "@/app/landing-content";
import {
  DEG_TO_RAD,
  ICONS,
  MAX_SLICE_STEP,
  ORBIT_SLOTS,
  RING_RADIUS,
  type OrbitSlot,
} from "./orbit-hero-data";
import { scrollToSection } from "./scroll";

type Strip = { angle: number; left: number; key: number };
type Placement = {
  slot: OrbitSlot;
  mod: OrbitModule;
  width: number;
  chord: number;
  radius: number;
  strips: Strip[];
};

function buildPlacements(modules: readonly OrbitModule[]): Placement[] {
  return ORBIT_SLOTS.map((slot, index) => {
    const mod = modules[index % modules.length];
    const count = Math.ceil(slot.arc / MAX_SLICE_STEP);
    const step = slot.arc / count;
    const width = RING_RADIUS * slot.arc * DEG_TO_RAD;
    const slice = width / count;
    const chord = 2 * RING_RADIUS * Math.sin((step * DEG_TO_RAD) / 2) + 1.2;
    const radius = RING_RADIUS * Math.cos((step * DEG_TO_RAD) / 2);
    const strips = Array.from({ length: count }, (_, i) => ({
      angle: slot.phi - slot.arc / 2 + step * (i + 0.5),
      left: -(i * slice) - (chord - slice) / 2,
      key: i,
    }));
    return { slot, mod, width, chord, radius, strips };
  });
}

function PanelContent({ item }: { item: Placement }) {
  const Icon = ICONS[item.mod.icon];
  const compact = item.width < 135;
  const height = item.slot.height;
  return (
    <div className={"pn" + (compact ? " compact" : "")} style={{ width: Number(item.width.toFixed(1)), height }}>
      <div className="ct">
        <i className={"ic-" + item.mod.tone}>
          <Icon aria-hidden />
        </i>
        <b style={compact ? undefined : { top: height / 2 - 17 }}>{item.mod.label}</b>
        {!compact && <small style={{ top: height / 2 + 4 }}>{item.mod.sub}</small>}
      </div>
    </div>
  );
}

export function OrbitHero({ t }: { t: LandingContent }) {
  const root = useRef<HTMLElement>(null);
  const spinRef = useRef<HTMLDivElement>(null);
  const panelsRef = useRef<(HTMLDivElement | null)[]>([]);
  const hero = t.hero;
  const orbit = hero.orbit;

  const placements = useMemo(() => buildPlacements(orbit.modules), [orbit.modules]);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      el.style.setProperty("--oh-s", String(entry.contentRect.width / 1440));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(() => {
    const rootEl = root.current;
    const spin = spinRef.current;
    if (!rootEl || !spin) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (navigator.webdriver || reduced || /[?&]still/.test(location.search)) {
      rootEl.classList.add("still");
      return;
    }
    const speed = 360 / 46;
    const place = (angle: number) => {
      spin.style.transform = `rotateY(${angle.toFixed(2)}deg)`;
      placements.forEach((item, index) => {
        const panel = panelsRef.current[index];
        if (!panel) return;
        const back = Math.cos((item.slot.phi + angle) * DEG_TO_RAD) < 0.02;
        panel.classList.toggle("bk", back);
      });
    };
    place(0);
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      place(((now - start) / 1000) * speed);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [placements]);

  const cornerLeft = orbit.cornerLeft.split("\n");
  const cornerRight = orbit.cornerRight.split("\n");

  return (
    <section id="hero" ref={root} className="oh">
      <div className="oh-stage" aria-hidden="true">
        <h1 className="abs h1">
          <span className="l1">{hero.titleLines[0]}</span>
          <span className="l2">{hero.titleLines[1]}</span>
        </h1>
        <p className="abs sub">{hero.description}</p>
        <button type="button" className="abs oh-btn go" onClick={() => scrollToSection("demo")}>
          {hero.primaryCta}
          <ArrowRight aria-hidden />
        </button>
        <a className="abs oh-btn watch" href={t.githubUrl} target="_blank" rel="noopener noreferrer">
          {hero.secondaryCta}
        </a>
        <p className="abs meta">
          <span>MIT</span>
          <span>{t.ui.localData}</span>
          <span>Passkey</span>
          <a href="/login">{hero.loginCta}</a>
        </p>

        <svg className="abs lines" viewBox="0 0 1440 981">
          <path className="base" style={{ "--len": "240" } as CSSProperties} d="M219 446C219 520 262 598 420 612" />
          <path className="base" style={{ "--len": "230" } as CSSProperties} d="M1216 548C1214 604 1176 646 1016 662" />
          <path className="pulse" d="M219 446C219 520 262 598 420 612" />
          <path className="pulse r" d="M1216 548C1214 604 1176 646 1016 662" />
        </svg>

        <div className="abs scene">
          <div className="world">
            <div className="mark">
              <Image src="/backstage-logo.png" alt="" width={512} height={512} />
            </div>
            <div className="ringwrap">
              <div className="orb">
                <div className="path" />
                <div className="spin" ref={spinRef}>
                  {placements.map((item, index) => (
                    <div
                      key={index}
                      className="pnl"
                      ref={(node) => {
                        panelsRef.current[index] = node;
                      }}
                    >
                      {item.strips.map((strip) => (
                        <div
                          key={strip.key}
                          className="st"
                          style={{
                            width: item.chord,
                            height: item.slot.height,
                            left: -item.chord / 2,
                            top: item.slot.y - item.slot.height / 2,
                            transform: `rotateY(${strip.angle.toFixed(3)}deg) translateZ(${item.radius.toFixed(2)}px)`,
                          }}
                        >
                          <div
                            style={{
                              position: "absolute",
                              top: 0,
                              left: strip.left,
                              width: item.width,
                              height: item.slot.height,
                            }}
                          >
                            <PanelContent item={item} />
                          </div>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>

        <FloatingCard className="fcardL" title={orbit.cardLeftTitle} body={orbit.cardLeftBody} />
        <FloatingCard className="fcardR" title={orbit.cardRightTitle} body={orbit.cardRightBody} />

        <div className="abs badge">
          <svg className="orb-badge" viewBox="0 0 90 90">
            <defs>
              <path id="oh-circ" d="M45 45m-36 0a36 36 0 1 1 72 0a36 36 0 1 1 -72 0" />
            </defs>
            <text>
              <textPath href="#oh-circ" startOffset="0">
                {orbit.badge}
              </textPath>
            </text>
          </svg>
          <Sparkle className="star" />
        </div>

        <span className="abs tl-line corner" />
        <Corner className="corner-left" lines={cornerLeft} />
        <Sparkle className="abs br-star" viewBox="-11 -12 22 24" paths="M0-12C.8-3.2 2.4-1.2 10 0C2.4 1.1.8 3.2 0 12C-.8 3.2-2.4 1.2-10 0C-2.4-1.2-.8-3.2 0-12Z" />
        <span className="abs br-line corner" />
        <Corner className="corner-right" lines={cornerRight} />
      </div>

      <div className="oh-mobile">
        <h1>
          {hero.titleLines[0]}
          <em>{hero.titleLines[1]}</em>
        </h1>
        <p>{hero.description}</p>
        <div className="m-actions">
          <button type="button" onClick={() => scrollToSection("demo")}>
            {hero.primaryCta}
          </button>
          <a href={t.githubUrl} target="_blank" rel="noopener noreferrer">
            {hero.secondaryCta}
          </a>
        </div>
        <p className="m-meta">
          <span>MIT</span>
          <span>{t.ui.localData}</span>
          <span>Passkey</span>
          <a href="/login">{hero.loginCta}</a>
        </p>
        <div className="m-grid">
          {orbit.modules.map((mod) => {
            const Icon = ICONS[mod.icon];
            return (
              <div key={mod.label} className="m-item">
                <i className={"ic-" + mod.tone}>
                  <Icon aria-hidden />
                </i>
                <span style={{ minWidth: 0 }}>
                  <b>{mod.label}</b>
                  <small>{mod.sub}</small>
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function FloatingCard({ className, title, body }: { className: string; title: string; body: string }) {
  return (
    <div className={"fcard " + className}>
      <div className="float fcard" style={{ position: "absolute", inset: 0, boxShadow: "none", background: "transparent" }}>
        <span className="glyph">
          <Sparkles aria-hidden />
        </span>
        <h4>{title}</h4>
        <p>{body}</p>
      </div>
    </div>
  );
}

function Sparkle({
  className,
  viewBox = "-15 -15 30 30",
  paths = "M0-15C1-4 3-1.6 13 0C3 1.6 1 4 0 15C-1 4-3 1.6-13 0C-3-1.6-1-4 0-15Z",
}: {
  className: string;
  viewBox?: string;
  paths?: string;
}) {
  return (
    <svg className={className} viewBox={viewBox}>
      <path d={paths} fill="var(--oh-badge-star)" />
    </svg>
  );
}

function Corner({ className, lines }: { className: string; lines: string[] }) {
  return (
    <p className={"abs " + className}>
      {lines.map((line, index) => (
        <span key={index}>
          {index > 0 && <br />}
          {line}
        </span>
      ))}
    </p>
  );
}
