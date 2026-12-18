import type { JSX } from "@solidjs/web";
import { createSignal, createEffect, createMemo, createContext, useContext } from "solid-js";
import i18n, { applyLanguage, isErrorCode } from "./i18n.ts";
import { useTranslation } from "./i18n.ts";

import type { QueryClient, QueryKey, QueryOptions } from "@tanstack/solid-query";
import type { User, Preferences } from "./types.ts";

import { useQuery, useMutation, useQueryClient } from "@tanstack/solid-query";
let csrf = "";
function setCsrf(token: string) {
  csrf = token;
}
const authClients = new Set<QueryClient>();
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
    headers: method === "GET" ? {} : { "Content-Type": "application/json", "X-CSRF-Token": csrf },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const value: unknown = response.status === 204 ? null : await response.json().catch(() => null);
  if (response.status === 401 && path !== "/auth/login" && path !== "/auth/me") {
    csrf = "";
    for (const client of authClients) client.setQueryData(["me"], null);
  }
  if (!response.ok) {
    const error = new APIError(response.status, value);
    if (error.status === 403 && error.code === "password_change_required") {
      for (const client of authClients) void client.invalidateQueries({ queryKey: ["me"] });
    }
    throw error;
  }
  return value as T;
}
export const encoded = encodeURIComponent;
export function useAPI<T>(
  key: QueryKey,
  path: string,
  options: Pick<QueryOptions<T, Error>, "enabled" | "staleTime" | "retry" | "refetchInterval"> = {},
) {
  const query = useQuery<T, Error>(() => ({
    queryKey: key,
    queryFn: ({ signal }) => api<T>(path, { signal }),
    ...options,
  }));
  return {
    get data() {
      return query.isSuccess ? query.data : undefined;
    },
    get error() {
      return query.error;
    },
    get isPending() {
      return query.isPending;
    },
  };
}
interface ActionVariables<TBody> {
  path: string;
  method?: string;
  body?: TBody;
  invalidate?: readonly QueryKey[];
}
export function useAction<T = unknown, TBody = unknown>() {
  const client = useQueryClient();
  const mutation = useMutation(() => ({
    mutationFn: ({ path, method = "POST", body }: ActionVariables<TBody>) =>
      api<T>(path, {
        method,
        body:
          path === "/preferences" && body && typeof body === "object"
            ? { ...client.getQueryData<User>(["me"])?.preferences, ...body }
            : body === undefined
              ? {}
              : body,
      }),
    onSuccess: (_, variables) => {
      if (variables.path === "/preferences")
        client.setQueryData<Partial<User>>(["me"], (user) => ({
          ...user,
          // Only the preferences form sends this endpoint's validated payload.
          preferences: { ...user?.preferences, ...(variables.body as Preferences) },
        }));
      if (variables.invalidate !== undefined)
        return Promise.all(
          variables.invalidate.map((queryKey) => client.invalidateQueries({ queryKey })),
        );
      return client.invalidateQueries({
        predicate: (query) => query.queryKey[0] !== "me",
      });
    },
  }));
  return {
    get data() {
      return mutation.data;
    },
    get error() {
      return mutation.error;
    },
    get isSuccess() {
      return mutation.isSuccess;
    },
    get isPending() {
      return mutation.isPending;
    },
    mutate(
      input: ActionVariables<TBody>,
      callbacks?: { onSuccess?: (value: T) => void; onError?: (error: unknown) => void },
    ) {
      void mutation.mutate(input).then(callbacks?.onSuccess, callbacks?.onError ?? (() => {}));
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
  const client = useQueryClient();
  createEffect(
    () => [client],
    () => {
      authClients.add(client);
      return () => {
        authClients.delete(client);
      };
    },
  );
  const me = useAPI<User | null>(["me"], "/auth/me", { retry: false, staleTime: 60_000 });
  createEffect(
    () => [me.data],
    () => {
      if (me.data) {
        setCsrf(me.data.csrf || "");
        applyLanguage(me.data.preferences?.language);
      }
    },
  );
  const session = createMemo(() => me.data, {
    equals: (a, b) => a?.id === b?.id && a?.must_change_password === b?.must_change_password,
  });
  const view = () => {
    const user = session();
    if (me.isPending)
      return (
        <main class="login">
          <h1>ARChika</h1>
          <Pending />
        </main>
      );
    if (!user)
      return (
        <Login
          error={!(me.error instanceof APIError && me.error.status === 401) ? me.error : null}
          onLogin={(user) => {
            csrf = user.csrf || "";
            client.setQueryData(["me"], user);
          }}
        />
      );
    return (
      <AuthContext
        value={{
          get user() {
            return me.data ?? user;
          },
          logout: async () => {
            await api("/auth/logout", { method: "POST", body: {} });
            csrf = "";
            client.clear();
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
  const client = useQueryClient();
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
      client.setQueryData(["me"], user);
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
