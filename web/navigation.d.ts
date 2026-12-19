import type { IncomingMessage, ServerResponse } from "node:http";

export interface NavigationLocator {
  waitFor(): Promise<void>;
  click(): Promise<void>;
  isVisible(): Promise<boolean>;
  first(): NavigationLocator;
}

export interface NavigationRequest {
  url(): string;
  headers(): Record<string, string | undefined>;
}

export interface NavigationRouteIntercept {
  request(): NavigationRequest;
  continue(): Promise<void>;
  abort(): Promise<void>;
}

export interface NavigationHandle {
  evaluate<T>(fn: (value: unknown) => T): Promise<T>;
}

export interface NavigationPage {
  setDefaultTimeout(timeout: number): void;
  route(pattern: string, handler: (route: NavigationRouteIntercept) => Promise<void> | void): Promise<void>;
  waitForEvent(event: "requestfinished", predicate: (request: NavigationRequest) => boolean): Promise<unknown>;
  goto(url: string): Promise<unknown>;
  locator(selector: string): NavigationLocator;
  evaluateHandle(fn: () => unknown): Promise<NavigationHandle>;
  waitForURL(url: string): Promise<void>;
}

export type NavigationCookie =
  | {
      name: string;
      value: string;
      domain?: never;
      path?: never;
      httpOnly?: boolean;
      secure?: boolean;
      sameSite?: "Strict" | "Lax" | "None";
    }
  | {
      name: string;
      value: string;
      domain: string;
      path: string;
      httpOnly?: boolean;
      secure?: boolean;
      sameSite?: "Strict" | "Lax" | "None";
    };

export interface NavigationBrowserContext<TPage = NavigationPage> {
  addCookies(
    cookies: Array<{
      name: string;
      value: string;
      url?: string;
      domain?: string;
      path?: string;
      httpOnly?: boolean;
      secure?: boolean;
      sameSite?: "Strict" | "Lax" | "None";
    }>,
  ): Promise<void>;
  newPage(): Promise<TPage>;
  close(): Promise<void>;
}

export interface NavigationBrowser<TPage = NavigationPage> {
  newContext(): Promise<NavigationBrowserContext<TPage>>;
  close(): Promise<void>;
}

export interface NavigationNextApp {
  prepare(): Promise<void>;
  close(): Promise<void>;
  getRequestHandler(): (req: IncomingMessage, res: ServerResponse) => Promise<void> | void;
}

export interface NavigationModules<TPage = NavigationPage> {
  next?(options: { dev: boolean; dir?: string }): NavigationNextApp;
  chromium?: {
    launch(): Promise<NavigationBrowser<TPage>>;
  };
  instant?(page: TPage, fn: () => Promise<void>): Promise<void>;
}

export interface NavigationApiResponse {
  status?: number;
  headers?: Record<string, string>;
  body?: unknown;
  held?: boolean;
}

export interface NavigationApiContext {
  url: URL;
  path: string;
  route: string;
  hold(response?: Omit<NavigationApiResponse, "held">): NavigationApiResponse;
}

export interface NavigationApiOptions {
  envVar?: string;
  handle(
    req: IncomingMessage,
    context: NavigationApiContext,
  ): NavigationApiResponse | Promise<NavigationApiResponse> | void;
}

export type LocatorTarget<TPage = NavigationPage> = string | ((page: TPage) => NavigationLocator);

export interface NavigationRoute<TPage = NavigationPage> {
  name: string;
  from: string;
  to: string;
  link?: LocatorTarget<TPage>;
  skeleton: LocatorTarget<TPage>;
  content: LocatorTarget<TPage>;
  prefetch?: boolean;
  expectHeldReads?: boolean;
  timeoutMs?: number;
  afterRelease?: (page: TPage) => Promise<void> | void;
}

export interface NavigationTestOptions<TPage = NavigationPage> {
  dir?: string;
  modules?: NavigationModules<TPage>;
  cookies?: NavigationCookie[];
  api?: NavigationApiOptions;
  routes: NavigationRoute<TPage>[];
  timeoutMs?: number;
  beforeStart?: (context: { apiUrl?: string }) => Promise<void> | void;
  log?: (line: string) => void;
}

export interface NavigationRouteResult {
  name: string;
  durationMs: number;
}

export interface NavigationTestResult {
  startupMs: number;
  totalMs: number;
  routes: NavigationRouteResult[];
}

export function runNavigationTest<TPage = NavigationPage>(
  options: NavigationTestOptions<TPage>,
): Promise<NavigationTestResult>;
