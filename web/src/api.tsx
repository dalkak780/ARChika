import type { JSX } from "@solidjs/web";
import {
  onSettled,
  action,
  createOptimistic,
  createSignal,
  createEffect,
  createMemo,
  createContext,
  useContext,
} from "solid-js";
import i18n, { applyLanguage, isErrorCode } from "./i18n.ts";
import { useTranslation } from "./i18n.ts";

import { query, revalidate } from "@solidjs/router";
import type { User, Preferences } from "./types.ts";

const [currentUser, setCurrentUser] = createSignal<User | null | undefined>(undefined);
const [authError, setAuthError] = createSignal<unknown>(null);
async function loadSession() {
  try {
    setCurrentUser(await api<User>("/auth/me"));
    setAuthError(null);
  } catch (error) {
    setCurrentUser(null);
    setAuthError(error instanceof APIError && error.status === 401 ? null : error);
  }
}
export class APIError extends Error {
  status: number;
  code?: string;
  constructor(
    status: number,
    body: unknown,
    fallback: string = i18n.t("common.requestFailed", { status }),
  ) {
    const error = body && typeof body === "object" && "error" in body ? body.error : null;
    const message =
      error && typeof error === "object" && "message" in error && typeof error.message === "string"
        ? error.message
        : undefined;
    super(message || fallback);
    this.status = status;
    this.code =
      error && typeof error === "object" && "code" in error && typeof error.code === "string"
        ? error.code
        : undefined;
  }
}
interface APIOptions {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
}
export async function api<T = unknown>(
  path: string,
  { method = "GET", body, signal }: APIOptions = {},
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    signal,
    credentials: "same-origin",
    headers:
      method === "GET"
        ? {}
        : { "Content-Type": "application/json", "X-CSRF-Token": currentUser()?.csrf ?? "" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const value: unknown = response.status === 204 ? null : await response.json().catch(() => null);
  if (response.status === 401 && path !== "/auth/login" && path !== "/auth/me") {
    query.clear();
    setCurrentUser(null);
  }
  if (!response.ok) {
    const error = new APIError(response.status, value);
    if (path !== "/auth/me" && error.status === 403 && error.code === "password_change_required") {
      void loadSession();
    }
    throw error;
  }
  return value as T;
}
export const encoded = encodeURIComponent;
export function useAPI<T>(
  path: string,
  options: { enabled?: boolean; refetchInterval?: number } = {},
) {
  const read = query(async () => {
    try {
      return { data: await api<T>(path) };
    } catch (error) {
      if (error instanceof APIError && error.status >= 500) return { data: await api<T>(path) };
      throw error;
    }
  }, path);
  const [state, setState] = createSignal<{ data?: T; error?: unknown }>();
  if (options.enabled !== false) {
    createEffect(() => read(), {
      effect: (value) => {
        setState(value);
      },
      error: (error) => {
        setState({ error });
      },
    });
    if (options.refetchInterval)
      onSettled(() => {
        const timer = setInterval(() => revalidate(read.key), options.refetchInterval);
        return () => clearInterval(timer);
      });
  }
  return {
    get data() {
      return state()?.data;
    },
    get error() {
      return state()?.error;
    },
    get isPending() {
      return options.enabled !== false && !state();
    },
  };
}
interface ActionVariables<TBody> {
  path: string;
  method?: string;
  body?: TBody;
  invalidate?: string[];
}
export function useAction<T = unknown, TBody = unknown>() {
  const [pending, setPending] = createOptimistic(false);
  const [state, setState] = createSignal<{ data: T } | { error: unknown }>();
  const mutate = action(function* (
    { path, method = "POST", body, invalidate }: ActionVariables<TBody>,
    callbacks?: { onSuccess?: (value: T) => void; onError?: (error: unknown) => void },
  ) {
    setPending(true);
    const user = currentUser();
    const preferences =
      path === "/preferences" && body && typeof body === "object"
        ? { ...user?.preferences, ...(body as Preferences) }
        : undefined;
    let data: T;
    try {
      data = yield api<T>(path, { method, body: preferences ?? body ?? {} });
    } catch (error) {
      setState({ error });
      callbacks?.onError?.(error);
      return;
    }
    if (preferences && user)
      setCurrentUser((old) => (old?.id === user.id ? { ...old, preferences } : old));
    setState({ data });
    if (invalidate === undefined || invalidate.length) revalidate(invalidate);
    callbacks?.onSuccess?.(data);
  });
  return {
    get data() {
      const value = state();
      return value && "data" in value ? value.data : undefined;
    },
    get error() {
      const value = state();
      return value && "error" in value ? value.error : undefined;
    },
    get isSuccess() {
      const value = state();
      return !!value && "data" in value;
    },
    get isPending() {
      return pending();
    },
    mutate(...args: Parameters<typeof mutate>) {
      void mutate(...args).catch((error) => setState({ error }));
    },
  };
}
const detailedErrors = new Set([
  "index_failed",
  "invalid_query",
  "invalid_config",
  "invalid_regex",
  "invalid_manifest",
  "invalid_metadata",
  "invalid_field",
  "invalid_request",
  "invalid_executable",
  "invalid_job",
  "invalid_root",
]);
export function ErrorNotice(props: { error: unknown }) {
  const view = () => {
    const { error } = props;
    const { t, i18n } = useTranslation();
    const code =
      error && typeof error === "object" && "code" in error && typeof error.code === "string"
        ? error.code
        : undefined;
    const message =
      error && typeof error === "object" && "message" in error && typeof error.message === "string"
        ? error.message
        : undefined;
    const fallback = String(error);
    if (error instanceof APIError && i18n.resolvedLanguage === "ko" && code && isErrorCode(code))
      return (
        <p class="notice error" role="alert" title={code}>
          {t(`errors.${code}`)}
          {detailedErrors.has(code) ? ` (${message || fallback})` : ""}
        </p>
      );
    return error ? (
      <p class="notice error" role="alert">
        {Boolean(code) && <strong>{String(code)}: </strong>}
        {message || fallback}
      </p>
    ) : null;
  };
  return <>{view()}</>;
}
export function Pending(props: { children?: JSX.Element }) {
  const { t } = useTranslation();
  return (
    <p class="muted" role="status">
      {props.children ?? t("auth.loading")}
    </p>
  );
}
const AuthContext = createContext<{ user: User; logout: () => Promise<void> } | null>(null);
export function useAuth() {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error(i18n.t("auth.authProviderRequired"));
  return auth;
}
export function Auth(props: { children: JSX.Element }) {
  const { t } = useTranslation();
  onSettled(() => {
    void loadSession();
  });
  createEffect(
    () => currentUser()?.preferences?.language,
    (language) => {
      if (language !== undefined) applyLanguage(language);
    },
  );
  const session = createMemo(currentUser, {
    equals: (a, b) =>
      a === b ||
      (!!a &&
        !!b &&
        a.id === b.id &&
        a.admin === b.admin &&
        a.must_change_password === b.must_change_password),
  });
  const view = () => {
    const user = session();
    if (user === undefined)
      return (
        <main class="login">
          <h1>ARChika</h1>
          <Pending />
        </main>
      );
    if (!user)
      return (
        <Login
          error={authError()}
          onLogin={(user) => {
            query.clear();
            setAuthError(null);
            setCurrentUser(user);
          }}
        />
      );
    return (
      <AuthContext
        value={{
          get user() {
            return currentUser() ?? user;
          },
          logout: async () => {
            await api("/auth/logout", { method: "POST", body: {} });
            query.clear();
            window.location.replace("/");
          },
        }}
      >
        {user.must_change_password ? (
          <main class="login">
            <div class="panel">
              <h1>{t("nav.changePassword")}</h1>
              <p>{t("auth.chooseANewPasswordToContinue")}</p>
              <ChangePassword />
            </div>
          </main>
        ) : (
          props.children
        )}
      </AuthContext>
    );
  };
  return <>{view()}</>;
}
function Login(props: { error: unknown; onLogin: (user: User) => void }) {
  const { t } = useTranslation();
  const [failure, setFailure] = createSignal<unknown>(null),
    [busy, setBusy] = createSignal(false);
  async function submit(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
    event.preventDefault();
    setBusy(true);
    setFailure(null);
    const data = new FormData(event.currentTarget);
    try {
      props.onLogin(
        await api<User>("/auth/login", {
          method: "POST",
          body: { name: data.get("name"), password: data.get("password") },
        }),
      );
    } catch (error) {
      setFailure(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main class="login">
      <div class="panel">
        <div class="eyebrow">{t("auth.yourReadOnlyImageLibrary")}</div>
        <h1>
          ARChika<span class="accent">.</span>
        </h1>
        <p>{t("auth.welcomeBackOpenYourLibrary")}</p>
        <form onSubmit={submit}>
          <label>
            {t("auth.username")}
            <input name="name" autocomplete="username" required autofocus />
          </label>
          <label>
            {t("auth.password")}
            <input name="password" type="password" autocomplete="current-password" required />
          </label>
          <button class="primary" disabled={busy()}>
            {busy() ? t("auth.signingIn") : t("auth.signIn")}
          </button>
        </form>
        <ErrorNotice error={failure() || props.error} />
        <p class="muted small">
          {t("auth.firstInstallationFindTheOneTimeAdministratorPasswordIn")}
        </p>
      </div>
    </main>
  );
}

export function ChangePassword() {
  const { t } = useTranslation();

  const [failure, setFailure] = createSignal<unknown>(null);
  const [busy, setBusy] = createSignal(false);
  const [saved, setSaved] = createSignal(false);
  async function submit(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const value = data.get("new_password");
    const password = typeof value === "string" ? value : "";
    setSaved(false);
    setFailure(null);
    if (new TextEncoder().encode(password).length < 12) {
      setFailure(new Error(t("auth.useAtLeast12BytesForTheNewPassword")));
      return;
    }
    if (password !== data.get("confirm_password")) {
      setFailure(new Error(t("auth.newPasswordsMustMatch")));
      return;
    }
    setBusy(true);
    try {
      const user = await api<User>("/auth/password", {
        method: "POST",
        body: { current_password: data.get("current_password"), new_password: password },
      });
      setCurrentUser(user);
      form.reset();
      setSaved(true);
    } catch (error) {
      setFailure(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit}>
      <label>
        {t("auth.currentPassword")}
        <input name="current_password" type="password" autocomplete="current-password" required />
      </label>
      <label>
        {t("auth.newPassword")}
        <input
          name="new_password"
          type="password"
          autocomplete="new-password"
          minlength={12}
          required
        />
      </label>
      <label>
        {t("auth.confirmNewPassword")}
        <input
          name="confirm_password"
          type="password"
          autocomplete="new-password"
          minlength={12}
          required
        />
      </label>
      <button class="primary" disabled={busy()}>
        {busy() ? t("auth.saving") : t("nav.changePassword")}
      </button>
      <ErrorNotice error={failure()} />
      {saved() && <p role="status">{t("auth.passwordChangedOtherSessionsHaveBeenSignedOut")}</p>}
    </form>
  );
}
