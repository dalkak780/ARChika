import { createSignal, Errored } from "solid-js";
import type { JSX } from "@solidjs/web";
import { render } from "@solidjs/web";
import i18n, { applyLanguage } from "./i18n.ts";
import { useTranslation } from "./i18n.ts";
import { createRouter, useLocation } from "@solidjs/router";
import { Auth, useAuth, ErrorNotice, ChangePassword, useAction } from "./api.tsx";
import Library from "./library.tsx";
import Reader from "./reader.tsx";
import Admin from "./admin.tsx";
import "./style.css";

function Shell(props: { children: JSX.Element }) {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const [error, setError] = createSignal<unknown>(null);
  const location = useLocation();
  return (
    <>
      <a href="#main" class="skip-link">
        {t("nav.skipToContent")}
      </a>
      {!location.pathname.startsWith("/read/") && (
        <header class="site-header">
          <a href="/" class="brand">
            ARChika<span>.</span>
          </a>
          <nav aria-label={t("nav.main")}>
            <a href="/">{t("nav.library")}</a>
            {user.admin && (
              <a href="/admin" aria-label={t("nav.administration")}>
                <span class="wide-only">{t("nav.administration")}</span>
                <span class="narrow-only">{t("nav.admin")}</span>
              </a>
            )}
            <a href="/account">{user.name}</a>
            <button onClick={() => logout().catch(setError)}>{t("nav.signOut")}</button>
          </nav>
        </header>
      )}
      <ErrorNotice error={error()} />
      {props.children}
    </>
  );
}
function NotFound() {
  const { t } = useTranslation();
  return (
    <main id="main">
      <h1>{t("nav.notFound")}</h1>
      <a href="/">{t("nav.returnToLibrary")}</a>
    </main>
  );
}
function RouteError(props: { error: unknown }) {
  const { t } = useTranslation();
  return (
    <main>
      <ErrorNotice error={props.error} />
      <a href="/">{t("nav.library")}</a>
    </main>
  );
}
function Account() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const action = useAction();
  const [language, setLanguage] = createSignal(user.preferences?.language ?? "");
  return (
    <main id="main" class="account">
      <h1>{t("nav.account")}</h1>
      <section class="panel">
        <h2>{t("account.language")}</h2>
        <label for="language">{t("account.language")}</label>
        <select
          id="language"
          name="language"
          value={language()}
          disabled={action.isPending}
          onInput={(event) => {
            const value = event.target.value;
            setLanguage(value);
            applyLanguage(value);
            action.mutate(
              { path: "/preferences", method: "PUT", body: { language: value }, invalidate: [] },
              {
                onError: () => {
                  setLanguage(user.preferences?.language ?? "");
                  applyLanguage(user.preferences?.language);
                },
              },
            );
          }}
        >
          <option value="">{t("account.browserDefault")}</option>
          <option value="en">{t("account.english")}</option>
          <option value="ko">{t("account.korean")}</option>
        </select>
        {action.isPending && <p role="status">{t("auth.saving")}</p>}
        <ErrorNotice error={action.error} />
      </section>
      <section class="panel">
        <h2>{t("nav.changePassword")}</h2>
        <p class="muted">{t("nav.updateThePasswordForYourAccount")}</p>
        <ChangePassword />
      </section>
    </main>
  );
}

const Router = createRouter({
  routes: [
    { path: "/", component: Library },
    { path: "/read/:workId", component: Reader },
    { path: "/admin", component: Admin },
    { path: "/account", component: Account },
    { path: "*404", component: NotFound },
  ],
});
const container = document.getElementById("root");
if (!container) throw new Error(i18n.t("nav.rootElementMissing"));
render(
  () => (
    <Router>
      {(props) => (
        <Errored fallback={(error) => <RouteError error={error()} />}>
          <Auth>
            <Shell>{props.children}</Shell>
          </Auth>
        </Errored>
      )}
    </Router>
  ),
  container,
);
