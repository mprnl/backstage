import {
  BadgeCheck,
  Bell,
  Bookmark,
  Brain,
  CalendarDays,
  Camera,
  CloudSun,
  Code2,
  GitBranch,
  Globe,
  GraduationCap,
  Mail,
  Music,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import type { OrbitModule } from "@/app/landing-content";

export const ICONS: Record<OrbitModule["icon"], LucideIcon> = {
  mail: Mail,
  calendar: CalendarDays,
  accreditation: BadgeCheck,
  music: Music,
  camera: Camera,
  memory: Brain,
  code: Code2,
  reminder: Bell,
  weather: CloudSun,
  github: GitBranch,
  watch: Bookmark,
  brief: Sparkles,
  schedule: GraduationCap,
  web: Globe,
};

export type OrbitSlot = { phi: number; arc: number; y: number; height: number };

// Emplacements sur le cylindre : angle, arc, y, hauteur.
export const ORBIT_SLOTS: OrbitSlot[] = [
  { phi: -18.1, arc: 33.5, y: -34.3, height: 84.2 },
  { phi: -4.9, arc: 29.2, y: 102, height: 74.5 },
  { phi: 47.3, arc: 38.9, y: 43.6, height: 74.1 },
  { phi: -41.5, arc: 29.6, y: 86.4, height: 89.7 },
  { phi: 44.3, arc: 29, y: 157.6, height: 75.6 },
  { phi: -103.8, arc: 24, y: -30, height: 92 },
  { phi: 112.6, arc: 20.8, y: -22, height: 90 },
  { phi: -105.2, arc: 21, y: 90.9, height: 73 },
  { phi: -127.3, arc: 16, y: 72.5, height: 78 },
  { phi: 115.5, arc: 25, y: 120, height: 70 },
  { phi: 150, arc: 22, y: -30, height: 92 },
  { phi: 178, arc: 26, y: 70, height: 84 },
  { phi: -150, arc: 22, y: -25, height: 100 },
  { phi: -175, arc: 18, y: 150, height: 50 },
];

export const RING_RADIUS = 339;
export const MAX_SLICE_STEP = 3.4;
export const DEG_TO_RAD = Math.PI / 180;
