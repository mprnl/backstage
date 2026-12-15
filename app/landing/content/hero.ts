// ============================================================
// Premier ecran et contexte relie.
// ============================================================

export const HERO = {
  title: "Votre contexte, en un seul endroit.",
  titleLines: ["Votre contexte,", "en un seul endroit."],
  description:
    "Backstage réunit vos mails, vos cours, votre agenda, vos photos et une IA qui s'en souvient. Un espace privé, installé chez vous.",
  primaryCta: "Essayer la démo",
  secondaryCta: "Voir le code",
  loginCta: "Se connecter",
  note: "Démonstration publique à données fictives · Comptes publics en préparation",
  orbit: {
    badge: "VOTRE CONTEXTE · UN SEUL ENDROIT ·",
    cardLeftTitle: "Tout se répond.",
    cardLeftBody: "Mails, agenda et mémoire\nréunis dans une réponse.",
    cardRightTitle: "Chez vous.",
    cardRightBody: "Fichiers locaux, passkey,\nsans compte tiers.",
    cornerLeft: "Mails, agenda, mémoire.\nUn seul espace.",
    cornerRight: "Données locales.\nChez vous.",
    modules: [
      { label: "Mails", sub: "Gmail résumé", icon: "mail", tone: "g" },
      { label: "Accréditations", sub: "Suivi et relance J+7", icon: "accreditation", tone: "p" },
      { label: "Agenda", sub: "Cours et rendez-vous", icon: "calendar", tone: "b" },
      { label: "Shootings", sub: "Du shoot à la livraison", icon: "camera", tone: "k" },
      { label: "Concerts", sub: "Repérages et préparation", icon: "music", tone: "o" },
      { label: "Mémoire", sub: "Faits éditables", icon: "memory", tone: "t" },
      { label: "Code", sub: "Un problème par jour", icon: "code", tone: "g" },
      { label: "Rappels", sub: "Relances datées", icon: "reminder", tone: "b" },
      { label: "Météo", sub: "Avant de sortir", icon: "weather", tone: "o" },
      { label: "GitHub", sub: "Issues suivies", icon: "github", tone: "p" },
      { label: "Veille", sub: "À regarder plus tard", icon: "watch", tone: "k" },
      { label: "Brief du jour", sub: "Chaque matin", icon: "brief", tone: "t" },
      { label: "Emploi du temps", sub: "CESAR en lecture", icon: "schedule", tone: "b" },
      { label: "Web", sub: "Recherche et pages", icon: "web", tone: "g" },
    ],
  },
  shot: {
    src: "/screenshots/hero-flux.jpg",
    alt: "L'application Backstage ouverte sur le chat, avec à droite le panneau de flux : cours du lendemain, rappels en retard et mails non lus.",
    caption: "Le chat au centre, le flux de la journée à droite.",
  },
} as const;

export const CONTEXT = {
  label: "Contexte relié",
  title: "Une question. Quatre morceaux s'assemblent.",
  lead: "Backstage ne fouille pas un seul dossier : il réunit ce que l'agenda, la boîte mail, les notes et les rappels savent déjà, puis il répond.",
  question: "Qu'est-ce que je dois préparer pour mon shooting de demain ?",
  fragments: [
    { kind: "Agenda", text: "Shooting jeudi 20:30, Le Transbordeur" },
    { kind: "Mail", text: "Claire V. : accréditation au nom du média, à retirer sur place" },
    { kind: "Note", text: "Fosse : 3 titres, puis côté scène" },
    { kind: "Rappel", text: "Charger batteries et cartes CF ce soir" },
  ],
  answer:
    "Jeudi 20:30 au Transbordeur. L'accréditation est au nom du média, à retirer sur place ; accès fosse sur les 3 premiers titres, puis côté scène. Batteries et cartes CF à charger ce soir.",
  foot: "Quatre éléments de l'espace réunis en une réponse · exemple fictif",
} as const;
