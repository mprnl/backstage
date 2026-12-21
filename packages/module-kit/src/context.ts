/**
 * Contexte passé par le noyau à tout ce qu'un module exécute : un outil, un
 * bloc de prompt, une action, un job.
 *
 * Volontairement minimal : un module ne reçoit ni requête, ni session, ni accès
 * au disque brut. Tout ce qui sort de ce contexte doit être fourni par le noyau
 * explicitement, sinon un module se remet à connaître l'application entière.
 */
export type LogLevel = "info" | "warn" | "error";

/**
 * Complétion IA fournie par le noyau.
 *
 * Un module ne connaît ni le fournisseur, ni la clé, ni le modèle : il décrit
 * une consigne et un contenu, le noyau choisit le modèle et applique sa
 * politique de coût. Un module qui veut résumer un texte n'a donc pas besoin
 * d'importer l'application entière.
 */
export interface ModuleAi {
  /** Rend le texte du modèle, tronqué à `maxChars` (défaut : 2 000). */
  readonly complete: (input: {
    readonly system?: string;
    readonly prompt: string;
    readonly maxChars?: number;
  }) => Promise<string>;
  /**
   * Rend une reponse JSON brute pour une tache courte (extraction, classement).
   * Le noyau choisit le fournisseur adapte, sans mobiliser le modele de
   * conversation. Absent chez un hote qui ne l'implemente pas : le module doit
   * alors retomber sur `complete` ou degrader proprement.
   */
  readonly json?: (input: {
    readonly system: string;
    readonly prompt: string;
    readonly maxChars?: number;
  }) => Promise<string>;
  /**
   * Attente conseillee entre deux appels `json` consecutifs.
   *
   * Un module qui enchaine beaucoup d'extractions (scan par lots) doit la
   * respecter pour ne pas saturer le quota du fournisseur. Le noyau la calcule
   * d'apres le nombre de comptes configures ; absente ou nulle, enchainer.
   */
  readonly jsonDelayMs?: number;
}

/**
 * Accès réseau contrôlé par le noyau.
 *
 * Le noyau garde la protection anti-SSRF : un module demande une URL, il ne
 * choisit pas la politique de résolution ni les redirections autorisées.
 */
export interface ModuleNet {
  /** L'URL est-elle publique et en http(s) ? */
  readonly isSafeUrl: (url: string) => Promise<boolean>;
  /**
   * Corps texte d'une URL publique, plafonné à `timeoutMs`, ou `null` si le
   * noyau refuse l'URL ou si la requête échoue. Ne lève jamais.
   */
  readonly fetchText: (url: string, timeoutMs?: number) => Promise<string | null>;
}

/**
 * Message d'un fil de messagerie, tel que fourni par l'hôte.
 *
 * `fromMe` distingue un message envoyé par l'utilisateur d'un message reçu : un
 * module qui cherche le correspondant ne doit jamais prendre l'utilisateur pour
 * lui. Ces types appartiennent au contrat pour qu'un module distribué n'importe
 * pas ceux du noyau.
 */
export interface GmailMessage {
  readonly id: string;
  readonly threadId: string;
  readonly from: string;
  readonly to?: string;
  readonly subject: string;
  readonly date: string;
  readonly snippet: string;
  readonly body: string;
  readonly unread: boolean;
  readonly messageId?: string;
  /** Vrai pour un message envoyé par l'utilisateur (label Gmail SENT). */
  readonly fromMe?: boolean;
}

/** Fil complet : ses messages, du plus récent au plus ancien. */
export interface GmailThread {
  readonly id: string;
  readonly messages: readonly GmailMessage[];
}

/**
 * Accès à la boîte mail, fourni par le noyau.
 *
 * Même règle d'optionalité que `ai` et `net` : un hôte qui n'a pas de mail ne
 * fournit pas `mail`, et le module doit le dire honnêtement plutôt que
 * d'inventer une boîte vide.
 */
export interface ModuleMail {
  /** Fils correspondant à une recherche de l'hôte, du plus récent au plus ancien. */
  readonly listThreads: (
    query?: string,
    maxThreads?: number
  ) => Promise<GmailThread[]>;
  /** Fil complet par identifiant, ou `null` s'il n'existe pas. */
  readonly getThread: (threadId: string) => Promise<GmailThread | null>;
  /** Message par identifiant, ou `null` s'il n'existe pas. */
  readonly getMessage: (messageId: string) => Promise<GmailMessage | null>;
  /**
   * Messages à plat, tous fils confondus, du plus récent au plus ancien.
   * C'est ce que lit un tri ou une recherche libre.
   */
  readonly listMessages: (
    query?: string,
    maxMessages?: number
  ) => Promise<GmailMessage[]>;
  /**
   * Répond à un message existant, rend l'identifiant du message envoyé.
   * `from` choisit un alias vérifié ; `signature: false` omet la signature.
   * L'hôte invalide son propre cache de liste après l'envoi.
   */
  readonly sendReply: (
    messageId: string,
    body: string,
    options?: { readonly from?: string; readonly signature?: boolean }
  ) => Promise<string>;
  /**
   * Envoie un message neuf, rend l'identifiant du message envoyé.
   * Mêmes options d'alias et de signature que `sendReply`.
   */
  readonly send: (input: {
    readonly to: string;
    readonly subject: string;
    readonly body: string;
    readonly from?: string;
    readonly signature?: boolean;
  }) => Promise<string>;
  /**
   * Crée un brouillon de réponse dans le fil du message, sans l'envoyer.
   * `from` choisit un alias vérifié ; la signature active s'applique.
   */
  readonly createReplyDraft: (input: {
    readonly messageId: string;
    readonly body: string;
    readonly from?: string;
  }) => Promise<{ draftId: string; messageId: string; threadId: string }>;
  /**
   * Active Gmail watch vers un topic Pub/Sub, pour les notifications push.
   * Rend l'identifiant d'historique et la date d'expiration ISO du watch.
   */
  readonly watch: (topicName: string) => Promise<{
    readonly historyId: string;
    readonly expiration: string;
  }>;
}

/**
 * Outils du registre, fournis par l'hôte.
 *
 * Permet à un module de déléguer à un outil sans connaître le noyau ni le pont
 * de chat. `run` valide les arguments avec le schéma de l'outil visé et rend
 * son statut (`ok`, `error` ou `empty`) ; la confirmation reste portée par le
 * flux appelant, pas par le pont.
 */
export interface ModuleTools {
  readonly run: (
    name: string,
    input: unknown
  ) => Promise<{ readonly status: "ok" | "error" | "empty"; readonly text: string }>;
}

/** Action a effet de bord proposee par l'agent Backstage, en attente de validation. */
export interface ModuleAgentAction {
  readonly name: string;
  readonly arguments: Record<string, unknown>;
  readonly argumentsJson: string;
  readonly label: string;
}

/**
 * Agent conversationnel Backstage : meme modele, meme prompt systeme, meme
 * memoire et tous les outils du chat. Les outils de lecture sont executes
 * pendant l'analyse ; les ecritures et actions externes sont rendues comme
 * propositions a valider par l'appelant, jamais executees directement.
 */
export interface ModuleAgent {
  readonly run: (input: {
    readonly prompt: string;
    readonly systemContext?: string;
    readonly maxIterations?: number;
  }) => Promise<{
    readonly text: string;
    readonly actions: readonly ModuleAgentAction[];
  }>;
}

/** Résultat de métadonnées d'une page. */
export interface PageMeta {
  readonly title: string;
  readonly thumbnail?: string;
}

/**
 * Recherche web et métadonnées de page, fournies par l'hôte.
 *
 * Le noyau garde la clé du moteur de recherche et la garde anti-SSRF. Un module
 * ne construit ni n'explore d'URL lui-même.
 */
export interface ModuleWeb {
  /** Réponse textuelle du moteur de recherche, déjà mise en forme. */
  readonly search: (query: string) => Promise<string>;
  /** Titre et miniature d'une page, ou titre d'erreur explicite. */
  readonly pageMeta: (url: string) => Promise<PageMeta>;
}

/** Événement d'agenda, tel que fourni par l'hôte. */
export interface CalendarEvent {
  readonly id: string;
  readonly summary: string;
  /** Début, ISO ou `AAAA-MM-JJ` pour une journée entière. */
  readonly start: string;
  readonly end: string;
  readonly location?: string;
  readonly description?: string;
}

export interface CalendarEventDraft {
  readonly title: string;
  readonly start: string;
  readonly end: string;
  readonly location?: string | undefined;
  readonly description?: string | undefined;
  readonly colorId?: string | undefined;
}

export interface CalendarEventChanges {
  readonly title?: string | undefined;
  readonly description?: string | undefined;
  readonly location?: string | undefined;
  readonly colorId?: string | undefined;
}

/**
 * Agenda fourni par l'hôte.
 *
 * Le noyau garde les jetons OAuth et l'identifiant du calendrier. Un module
 * demande une plage ou un événement, jamais un accès au compte.
 */
export interface ModuleCalendar {
  /** Événements de la plage `[from, to)`, du plus tôt au plus tard. */
  readonly list: (range: {
    readonly from: string;
    readonly to: string;
  }) => Promise<CalendarEvent[]>;
  /** Crée un événement, rend son identifiant. */
  readonly create: (draft: CalendarEventDraft) => Promise<string>;
  readonly update: (
    eventId: string,
    changes: CalendarEventChanges
  ) => Promise<void>;
  readonly remove: (eventId: string) => Promise<void>;
}

/**
 * Météo fournie par l'hôte.
 *
 * Le noyau garde la clé du fournisseur et sa politique de repli : un module
 * demande une ville, il ne construit pas d'URL ni ne lit de secret. Absente chez
 * un hôte sans météo ; les deux méthodes rendent `null` plutôt que de lever.
 */
export interface WeatherObservation {
  readonly city: string;
  readonly temperatureC: number;
  readonly feelsLikeC: number;
  readonly humidity: number;
  readonly windMs: number;
  readonly description: string;
}

/** Prévision ponctuelle pour une date et un lieu. */
export interface WeatherForecast {
  /** Horodatage du créneau retenu, au format du fournisseur (`AAAA-MM-JJ HH:mm:ss`). */
  readonly at: string;
  readonly temperatureC: number;
  readonly feelsLikeC: number;
  readonly description: string;
}

export interface ModuleWeather {
  /** Météo actuelle, ou `null` si clé absente, ville inconnue ou erreur. */
  readonly current: (city: string) => Promise<WeatherObservation | null>;
  /** Premier créneau du jour demandé pour ce lieu, ou `null`. */
  readonly forecast: (venue: string, date: string) => Promise<WeatherForecast | null>;
}

/**
 * Issue GitHub, telle que fournie par l'hôte.
 *
 * Les types appartiennent au contrat pour qu'un module distribué n'importe pas
 * ceux du noyau. `state` reste une chaîne : GitHub en ajoutera.
 */
export interface GithubIssue {
  readonly number: number;
  readonly title: string;
  readonly state: string;
  readonly url: string;
  readonly labels: readonly string[];
}

export interface GithubIssueDraft {
  readonly title: string;
  readonly body: string;
  readonly labels?: readonly string[];
}

export interface ModuleGithub {
  /** Le couple jeton et dépôt est-il configuré chez l'hôte ? */
  readonly isConfigured: () => boolean;
  /** Dépôt cible (`owner/nom`), ou `null`. */
  readonly repo: () => string | null;
  readonly createIssue: (draft: GithubIssueDraft) => Promise<GithubIssue>;
  readonly listIssues: (options?: {
    readonly state?: "open" | "closed" | "all";
    readonly limit?: number;
  }) => Promise<GithubIssue[]>;
}

/** Source d'un envoi de brief, reprise telle quelle du noyau. */
export type BriefSource = "cron" | "page-test" | "interne";

/**
 * Brief du jour.
 *
 * Sa génération agrège plusieurs domaines (météo, agenda, rappels) et reste dans
 * le noyau : un module ne peut pas la reproduire sans dépendre de tous les
 * autres. La capacité se limite donc à déclencher l'envoi, avec l'anti-doublon
 * du noyau.
 */
export interface ModuleBrief {
  readonly run: (
    source?: BriefSource
  ) => Promise<{ sent: boolean; devices: number } | { skipped: string }>;
}

/** Notification poussée par l'hôte vers les appareils de l'utilisateur. */
export interface ModuleNotifyInput {
  readonly title: string;
  readonly body: string;
  /** Chemin ouvert au clic, par exemple `/m/mon-module`. */
  readonly url?: string;
  /** Identifiant de regroupement côté plateforme. */
  readonly tag?: string;
  /** Charge libre transmise au client. */
  readonly data?: Record<string, unknown>;
}

/**
 * Envoie une notification. Rend `true` si au moins un appareil l'a reçue.
 *
 * Absente chez un hôte sans canal de notification : un module doit alors
 * dégrader proprement, pas prétendre avoir prévenu.
 */
export type ModuleNotify = (input: ModuleNotifyInput) => Promise<boolean>;

export interface ModuleContext {
  /** Identifiant du module appelant, pour préfixer les logs. */
  readonly moduleId: string;
  /** Logs préfixés `[<module-id>]`, écrits par le logger du noyau. */
  readonly log: (level: LogLevel, message: string, error?: unknown) => void;
  /** Publie un événement du bus du noyau. Livraison au mieux, en mémoire. */
  readonly emit: (event: string, payload?: unknown) => void;
  /** Utilisateur de la session, fourni par le noyau aux actions. */
  readonly userId?: string;
  /**
   * Journal d'activité de l'application (fil « Activité »), fourni par le
   * noyau. Le module choisit sa formulation : le noyau ne connaît pas ses
   * libellés métier.
   */
  readonly activity?: (
    type: string,
    message: string,
    detail?: string
  ) => void | Promise<void>;
  /**
   * Complétion IA. Fournie par le noyau réel ; absente dans un contexte de
   * test ou un hôte qui ne propose pas d'IA, ce qu'un module doit tolérer.
   */
  readonly ai?: ModuleAi;
  /** Accès réseau contrôlé, même règle d'optionalité que `ai`. */
  readonly net?: ModuleNet;
  /** Envoi de notifications, même règle d'optionalité que `ai`. */
  readonly notify?: ModuleNotify;
  /** Accès mail, même règle d'optionalité que `ai`. */
  readonly mail?: ModuleMail;
  /** Outils du registre, même règle d'optionalité que `ai`. */
  readonly tools?: ModuleTools;
  /** Agent Backstage complet, même règle d'optionalité que `ai`. */
  readonly agent?: ModuleAgent;
  /** Météo, même règle d'optionalité que `ai`. */
  readonly weather?: ModuleWeather;
  /** Issues GitHub, même règle d'optionalité que `ai`. */
  readonly github?: ModuleGithub;
  /** Brief du jour, même règle d'optionalité que `ai`. */
  readonly brief?: ModuleBrief;
  /** Agenda, même règle d'optionalité que `ai`. */
  readonly calendar?: ModuleCalendar;
  /** Recherche web, même règle d'optionalité que `ai`. */
  readonly web?: ModuleWeb;
}
