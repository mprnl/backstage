// ============================================================
// Premier ecran et contexte relie (version anglaise).
// ============================================================

export const HERO = {
  title: "Your context, in one place.",
  titleLines: ["Your context,", "in one place."],
  description:
    "Backstage brings your email, notes, calendar, photos and an AI that remembers them together. A private space, installed at home.",
  primaryCta: "Try the demo",
  secondaryCta: "View the code",
  loginCta: "Sign in",
  note: "Public demo with fictional data · Public accounts in preparation",
  orbit: {
    badge: "YOUR CONTEXT · ONE PLACE ·",
    cardLeftTitle: "Everything answers.",
    cardLeftBody: "Mail, calendar and memory\njoined in one answer.",
    cardRightTitle: "At home.",
    cardRightBody: "Local files, passkey,\nno third-party account.",
    cornerLeft: "Mail, calendar, memory.\nOne space.",
    cornerRight: "Local data.\nAt home.",
    modules: [
      { label: "Mail", sub: "Gmail summarized", icon: "mail", tone: "g" },
      { label: "Accreditations", sub: "Tracking and J+7 follow-up", icon: "accreditation", tone: "p" },
      { label: "Calendar", sub: "Classes and appointments", icon: "calendar", tone: "b" },
      { label: "Shoots", sub: "From shoot to delivery", icon: "camera", tone: "k" },
      { label: "Concerts", sub: "Recce and prep", icon: "music", tone: "o" },
      { label: "Memory", sub: "Editable facts", icon: "memory", tone: "t" },
      { label: "Code", sub: "One problem a day", icon: "code", tone: "g" },
      { label: "Reminders", sub: "Dated follow-ups", icon: "reminder", tone: "b" },
      { label: "Weather", sub: "Before heading out", icon: "weather", tone: "o" },
      { label: "GitHub", sub: "Issues tracked", icon: "github", tone: "p" },
      { label: "Watch later", sub: "Save for later", icon: "watch", tone: "k" },
      { label: "Daily brief", sub: "Every morning", icon: "brief", tone: "t" },
      { label: "Schedule", sub: "CESAR read-only", icon: "schedule", tone: "b" },
      { label: "Web", sub: "Search and pages", icon: "web", tone: "g" },
    ],
  },
} as const;

export const CONTEXT = {
  label: "Connected context",
  title: "One question. Four pieces come together.",
  lead: "Backstage does not search a single folder: it gathers what your calendar, inbox, notes and reminders already know, then answers.",
  question: "What do I need to prepare for tomorrow's shoot?",
  fragments: [
    { kind: "Calendar", text: "Shoot Thursday 8:30 pm, Le Transbordeur" },
    { kind: "Mail", text: "Claire V.: press accreditation under the media name, pick up on site" },
    { kind: "Note", text: "Pit: first 3 songs, then side stage" },
    { kind: "Reminder", text: "Charge batteries and CF cards tonight" },
  ],
  answer:
    "Thursday 8:30 pm at Le Transbordeur. The accreditation is under the media name, to be picked up on site; pit access for the first three songs, then side stage. Charge batteries and CF cards tonight.",
  foot: "Four pieces of your space merged into one answer · fictional example",
  sourcesCount: "4 sources",
} as const;
