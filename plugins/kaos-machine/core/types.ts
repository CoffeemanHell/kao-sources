type Ref = { type: string; id: string };

/**
 * `noMusician`: an artist card for someone nothing says is a musician; a person card of that search replaces it.
 * `otherName`: a game with only part of its name searched for ("Wargame: Red Dragon"), or named by only part of the
 * search ("Spy" for "spy game"); a film or show of the searched name (`namesake`) replaces it.
 * `books`: where an author card of that name goes beside this person's: before a writer's, after anyone else's, and
 * nowhere for an actor or a director.
 * `musician`: the card of an author who makes music too; an artist card of that name is worth waiting for.
 */
export type Tab = { label: string; html: string; score: number; ref?: Ref; noMusician?: boolean; otherName?: boolean; namesake?: boolean; books?: "before" | "after"; musician?: boolean };

export type Query = { raw: string; isbn: string | null; bookTitle: string | null };

/** Any fetch: the global one, degoog's proxied one, or a test fake taking a URL string. */
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export type Store = {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, ttlMs?: number): Promise<unknown>;
  clear?(): Promise<unknown>;
};

export type UseCache = (ns: string, ttlMs: number) => Store;

export type InitCtx = {
  fetch?: Fetch;
  useCache?: UseCache;
  signProxyUrl?: (url: string) => string;
  template?: string;
};

export type Ctx = {
  fetch?: Fetch;
  locale?: string;
  signProxyUrl?: (url: string) => string;
  /** degoog's page without JavaScript. */
  nojs?: boolean;
};

export type Settings = Record<string, unknown>;

export interface Source {
  id: string;
  init?(ctx: InitCtx): void;
  configure?(settings: Settings): void;
  wants(query: Query): boolean;
  /** True when only this source should answer (a game title ID is no movie search). */
  exclusive?(query: Query): boolean;
  /** `ms`: answer within it, with what is there by then; without it the source takes its own time. */
  tabs(query: Query, ctx: Ctx, t?: unknown, ms?: number): Promise<Tab[]>;
  extend?(top: Tab, ctx: Ctx): Promise<Tab | null>;
  fallback?: boolean;
  /** True when a card from another source need not wait long for this one's tabs: it is asked with a short `ms` too. */
  extra?(query: Query): boolean;
  /** For an `extra` source: whether its tabs are worth waiting for beside these; without it they always are. */
  beside?(tabs: Tab[]): boolean;
}

/** A degoog settings field (the subset this plugin uses); several visibleWhen rules must all hold. */
type VisibleWhen = { key: string; equals: string };
export type SettingField = {
  key: string;
  label: string;
  type: string;
  default?: string;
  fieldset?: string;
  description?: string;
  placeholder?: string;
  required?: boolean;
  secret?: boolean;
  min?: string;
  visibleWhen?: VisibleWhen | VisibleWhen[];
};
