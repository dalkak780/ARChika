import { createSignal, createEffect, createMemo, onSettled, Show } from "solid-js";
import { statusLabel, isErrorCode } from "./i18n.ts";
import { useTranslation } from "./i18n.ts";

import type {
  Work,
  WorksPage,
  Root,
  SavedSearch,
  LibrarySearch,
  Folder,
  FolderListing,
} from "./types.ts";

import { useNavigate, useLocation } from "@solidjs/router";
import { VirtualLibraryRows } from "./virtual.tsx";
import { trimOldest } from "./lru.ts";
import { api, APIError, encoded, useAPI, useAction, ErrorNotice, Pending } from "./api.tsx";

import { Icon } from "./icons.tsx";
import { thumbnailURL } from "./images.ts";

export function libraryURL(filters: LibrarySearch) {
  return (
    "/?" +
    new URLSearchParams({ ...filters, page: String(filters.page), limit: String(filters.limit) })
  );
}
export function readerURL(id: string, immersive = false) {
  return `/read/${encoded(id)}?page=1&immersive=${immersive}`;
}
function librarySearch(raw: string): LibrarySearch {
  const search = new URLSearchParams(raw);
  const sort = search.get("sort") ?? "recent",
    limit = Number(search.get("limit"));
  return {
    browse: search.get("browse") === "folders" ? "folders" : "all",
    folder: (search.get("folder") ?? "").replace(/^\/+|\/+$/g, ""),
    q: search.get("q") ?? "",
    sort: ["recent", "title", "mtime"].includes(sort) ? sort : "recent",
    direction: search.get("direction") === "asc" ? "asc" : "desc",
    page: Math.max(1, Math.min(1_000_000, Math.floor(Number(search.get("page")) || 1))),
    limit: [20, 40, 80, 100].includes(limit) ? limit : 40,
    root: search.get("root") ?? "",
    view: search.get("view") === "infinite" ? "infinite" : "pages",
  };
}
export const libraryOrigins = new Map<string, LibrarySearch>();
const scrollPositions = new Map<string, number>();
const failedThumbnails = new Map<string, boolean>();
const infiniteResume = new Map<string, { page: number; offset: number }>();
function workPath(search: LibrarySearch, page: number, cursor?: string) {
  const params = new URLSearchParams({
    q: search.q,
    sort: search.sort,
    direction: search.direction,
    page: String(page),
    limit: String(search.limit),
  });
  if (search.root) params.set("root", search.root);
  if (search.browse === "folders" && search.root) params.set("folder", search.folder);
  if (cursor) params.set("cursor", cursor);
  return `/works?${params}`;
}
function Card({
  work,
  search,
  onFavorite,
}: {
  work: Work;
  search: LibrarySearch;
  onFavorite?: (id: string, favorite: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const action = useAction<unknown, { favorite: boolean }>();
  const thumbnailKey = `${work.id}:${work.version}`;

  const [failed, setFailed] = createSignal(failedThumbnails.has(thumbnailKey));
  function failThumbnail() {
    failedThumbnails.set(thumbnailKey, true);
    trimOldest(failedThumbnails, 512);
    setFailed(true);
  }
  return (
    <article class="work-card">
      <a
        href={readerURL(work.id)}
        onClick={() => {
          libraryOrigins.set(String(work.id), search);
          trimOldest(libraryOrigins, 64);
        }}
        class="work-link"
      >
        <div class="cover">
          {failed() ? (
            <span class="cover-placeholder" aria-label={t("library.coverUnavailable")}>
              ▧
              <small>
                {work.cover_unresolved ? t("library.coverNeedsSelection") : t("library.noPreview")}
              </small>
            </span>
          ) : (
            <img
              src={thumbnailURL(work.id)}
              loading="lazy"
              decoding="async"
              alt=""
              onError={failThumbnail}
            />
          )}
          <span class={`status ${work.index_status}`}>
            {statusLabel(work.index_status || "registered", t)}
          </span>
        </div>
        <h3 title={work.title}>{work.title}</h3>
        <p title={work.relative_path}>
          {work.root_name} · {work.relative_path}
        </p>
        {work.error_code && (
          <small class="error-text" title={work.error_message}>
            {i18n.resolvedLanguage === "ko" && isErrorCode(work.error_code)
              ? t(`errors.${work.error_code}`)
              : work.error_code}
          </small>
        )}
      </a>
      <button
        class="favorite-toggle"
        aria-label={`${work.favorite ? t("library.removeFavorite") : t("library.addFavorite")}: ${work.title}`}
        aria-pressed={work.favorite ? "true" : "false"}
        disabled={action.isPending}
        onClick={() =>
          action.mutate(
            {
              path: `/works/${encoded(work.id)}/favorite`,
              method: "PUT",
              body: { favorite: !work.favorite },
              invalidate: ["/works"],
            },
            { onSuccess: () => onFavorite?.(work.id, !work.favorite) },
          )
        }
      >
        {work.favorite ? "★" : "☆"}
      </button>
      <ErrorNotice error={action.error} />
    </article>
  );
}
export default function Library() {
  const { t } = useTranslation();
  const location = useLocation(),
    search = createMemo(() => librarySearch(location.search)),
    navigate = useNavigate();
  const [query, setQuery] = createSignal(() => search().q),
    [savedName, setSavedName] = createSignal("");
  const roots = useAPI<Root[]>("/roots"),
    saved = useAPI<SavedSearch[]>("/saved-searches"),
    action = useAction();
  const update = (patch: Partial<LibrarySearch>) =>
    navigate(libraryURL({ ...search(), ...patch, page: patch.page ?? 1 }));
  createEffect(
    () => [roots.data, search()] as const,
    ([available, filters]) => {
      const onlyRoot = available?.length === 1 ? available[0] : undefined;
      if (filters.browse === "folders" && !filters.root && onlyRoot) {
        navigate(libraryURL({ ...filters, root: onlyRoot.id, folder: "", page: 1 }), {
          replace: true,
        });
      }
    },
  );
  function save(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
    event.preventDefault();
    action.mutate(
      {
        path: "/saved-searches",
        body: { name: savedName(), query: search().q, sort: search().sort },
      },
      { onSuccess: () => setSavedName("") },
    );
  }
  return (
    <main id="main" class="library">
      <div class="page-heading">
        <div>
          <div class="eyebrow">{t("library.browseYourCollection")}</div>
          <h1>{t("nav.library")}</h1>
        </div>
        <div class="toolbar library-controls">
          <div class="segmented" aria-label={t("library.browseMode")}>
            <button
              aria-pressed={search().browse === "all" ? "true" : "false"}
              onClick={() => update({ browse: "all", root: "", folder: "" })}
            >
              {t("library.allWorks")}
            </button>
            <button
              aria-pressed={search().browse === "folders" ? "true" : "false"}
              onClick={() => update({ browse: "folders", folder: "" })}
            >
              {t("library.folders")}
            </button>
          </div>
          <button
            class="favorites-filter"
            aria-pressed={search().q === "favorite:true" ? "true" : "false"}
            onClick={() => update({ q: search().q === "favorite:true" ? "" : "favorite:true" })}
          >
            <Icon name="favorite" />
            {t("library.favorites")}
          </button>
          <div class="segmented" aria-label={t("library.libraryView")}>
            <button
              aria-pressed={search().view === "pages" ? "true" : "false"}
              onClick={() => update({ view: "pages" })}
            >
              {t("library.pages")}
            </button>
            <button
              aria-pressed={search().view === "infinite" ? "true" : "false"}
              onClick={() => update({ view: "infinite" })}
            >
              {t("library.infinite")}
            </button>
          </div>
        </div>
      </div>
      <section class="panel filters" aria-label={t("library.libraryFilters")}>
        <form
          class="search-form"
          onSubmit={(event) => {
            event.preventDefault();
            update({ q: query() });
          }}
        >
          <label class="grow">
            {t("library.search")}
            <input
              type="search"
              value={query()}
              onInput={(event) => setQuery(event.target.value)}
              placeholder={t("library.titlePathTag")}
            />
          </label>
          <button class="primary">{t("library.search")}</button>
        </form>
        <div class="toolbar">
          <label>
            {t("library.root")}
            <select
              value={search().root}
              onInput={(e) => update({ root: e.target.value, folder: "" })}
            >
              <option value="">{t("library.allAccessibleRoots")}</option>
              {roots.data?.map((root) => (
                <option value={root.id}>
                  {root.name} · {statusLabel(root.status, t)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("library.sort")}
            <select value={search().sort} onInput={(e) => update({ sort: e.target.value })}>
              <option value="recent">{t("library.recentlyIndexed")}</option>
              <option value="title">{t("library.title")}</option>
              <option value="mtime">{t("library.fileModified")}</option>
            </select>
          </label>
          <label>
            {t("library.direction")}
            <select
              value={search().direction}
              onInput={(e) => update({ direction: e.target.value })}
            >
              <option value="desc">{t("library.descending")}</option>
              <option value="asc">{t("library.ascending")}</option>
            </select>
          </label>
          <label>
            {t("library.pageSize")}
            <select
              value={search().limit}
              onInput={(e) => update({ limit: Number(e.target.value) })}
            >
              {[20, 40, 80, 100].map((n) => (
                <option>{n}</option>
              ))}
            </select>
          </label>
        </div>
        <details>
          <summary>{t("library.searchSyntaxSavedSearches")}</summary>
          <p class="small muted">{t("library.combineAndOrNotAndParenthesesUseQuotedPhrases")}</p>
          <div class="chips">
            {saved.data?.map((item) => (
              <span>
                <button onClick={() => update({ q: item.query, sort: item.sort || "recent" })}>
                  {item.name}
                </button>
                <button
                  aria-label={t("library.deleteSearch", { name: item.name })}
                  onClick={() =>
                    action.mutate({
                      path: `/saved-searches/${encoded(item.id)}`,
                      method: "DELETE",
                    })
                  }
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          <form class="inline" onSubmit={save}>
            <input
              aria-label={t("library.savedSearchName")}
              value={savedName()}
              onInput={(e) => setSavedName(e.target.value)}
              placeholder={t("library.nameThisSearch")}
              required
              maxlength={100}
            />
            <button disabled={action.isPending}>{t("library.saveCurrentSearch")}</button>
          </form>
        </details>
      </section>
      <ErrorNotice error={roots.error || saved.error || action.error} />
      {search().browse === "folders" ? (
        search().root ? (
          <Show keyed when={search()}>
            {(value) => <FolderBrowser search={value} roots={roots.data || []} update={update} />}
          </Show>
        ) : (
          <section class="card-grid" aria-label={t("library.roots")}>
            {roots.data?.map((root) => (
              <a
                class="folder-card"
                href={libraryURL({ ...search(), root: root.id, folder: "", page: 1 })}
              >
                <h3>{root.name}</h3>
              </a>
            ))}
          </section>
        )
      ) : (
        <Show keyed when={search()}>
          {(value) => <LibraryWorks search={value} update={update} />}
        </Show>
      )}
    </main>
  );
}
function FolderCard({ folder, search }: { folder: Folder; search: LibrarySearch }) {
  const { t } = useTranslation();
  const [failed, setFailed] = createSignal(false);
  return (
    <a class="folder-card" href={libraryURL({ ...search, folder: folder.path, page: 1 })}>
      <div class="cover">
        {failed() ? (
          <span class="cover-placeholder" aria-label={t("library.coverUnavailable")}>
            ▧<small>{t("library.noPreview")}</small>
          </span>
        ) : (
          <img
            src={thumbnailURL(folder.cover_work_id)}
            loading="lazy"
            decoding="async"
            alt=""
            onError={() => setFailed(true)}
          />
        )}
        <span class="folder-badge">{t("folders.folder")}</span>
      </div>
      <h3>{folder.name}</h3>
      <p>{t("common.workCount", { count: folder.works })}</p>
    </a>
  );
}
function FolderBrowser({
  search,
  roots,
  update,
}: {
  search: LibrarySearch;
  roots: Root[];
  update: (patch: Partial<LibrarySearch>) => void;
}) {
  const { t } = useTranslation();
  const params = new URLSearchParams({ root: search.root, path: search.folder });
  const result = useAPI<FolderListing>(`/folders?${params}`);

  const segments = search.folder ? search.folder.split("/") : [];
  return (
    <>
      <ErrorNotice error={result.error} />
      {result.isPending && <Pending />}
      <Show when={result.data} keyed>
        {(listing) => (
          <>
            <nav class="folder-path" aria-label={t("folders.folderPath")}>
              {roots.length > 1 && (
                <a href={libraryURL({ ...search, root: "", folder: "", page: 1 })}>
                  {t("folders.allRoots")}
                </a>
              )}
              {segments.length ? (
                <a href={libraryURL({ ...search, folder: "", page: 1 })}>{listing.root_name}</a>
              ) : (
                <span aria-current="page">{listing.root_name}</span>
              )}
              {segments.map((segment, index) =>
                index === segments.length - 1 ? (
                  <span aria-current="page">{segment}</span>
                ) : (
                  <a
                    href={libraryURL({
                      ...search,
                      folder: segments.slice(0, index + 1).join("/"),
                      page: 1,
                    })}
                  >
                    {segment}
                  </a>
                ),
              )}
            </nav>
            {listing.folders.length > 0 && (
              <section class="card-grid folder-grid" aria-label={t("library.folders")}>
                {listing.folders.map((folder) => (
                  <FolderCard folder={folder} search={search} />
                ))}
              </section>
            )}
            <LibraryWorks
              search={search}
              update={update}
              hideEmpty={listing.works === 0 && listing.folders.length > 0}
            />
          </>
        )}
      </Show>
    </>
  );
}
function LibraryWorks({
  search,
  update,
  hideEmpty = false,
}: {
  search: LibrarySearch;
  update: (patch: Partial<LibrarySearch>) => void;
  hideEmpty?: boolean;
}) {
  return search.view === "infinite" ? (
    <InfiniteLibrary search={search} />
  ) : (
    <PagedLibrary search={search} update={update} hideEmpty={hideEmpty} />
  );
}
function PagedLibrary({
  search,
  update,
  hideEmpty,
}: {
  hideEmpty: boolean;
  search: LibrarySearch;
  update: (patch: Partial<LibrarySearch>) => void;
}) {
  const { t, i18n } = useTranslation();
  const key = JSON.stringify(search),
    result = useAPI<WorksPage>(workPath(search, search.page));
  createEffect(
    () => result.isPending,
    (pending) => {
      if (pending) return;
      window.scrollTo(0, scrollPositions.get(key) || 0);
      const save = () => {
        scrollPositions.set(key, window.scrollY);
        trimOldest(scrollPositions, 64);
      };
      window.addEventListener("scroll", save, { passive: true });
      return () => window.removeEventListener("scroll", save);
    },
  );
  return (
    <>
      <ErrorNotice error={result.error} />
      {result.isPending ? (
        <Pending />
      ) : (
        result.data && (
          <>
            <div class="results-count" role="status">
              {t("library.results", {
                countText: result.data.total.toLocaleString(i18n.language),
                page: search.page,
              })}
            </div>
            <div class="card-grid">
              {result.data.items.map((work) => (
                <Card work={work} search={search} />
              ))}
            </div>
            {!result.data.items.length && !hideEmpty && (
              <div class="empty">
                <h2>{t("library.noMatchingWorks")}</h2>
                <p>{t("library.changeTheSearchOrAskAnAdministratorToExplicitly")}</p>
              </div>
            )}
            <nav class="pagination" aria-label={t("library.pages")}>
              <button disabled={search.page <= 1} onClick={() => update({ page: search.page - 1 })}>
                {t("library.previous")}
              </button>
              <form
                class="inline"
                onSubmit={(event) => {
                  event.preventDefault();
                  update({
                    page: Number(new FormData(event.currentTarget).get("page")),
                  });
                }}
              >
                <label>
                  {t("library.page")}
                  <input
                    name="page"
                    type="number"
                    min="1"
                    max={Math.max(1, Math.ceil(result.data.total / search.limit))}
                    value={search.page}
                  />
                </label>
                <span>/ {Math.max(1, Math.ceil(result.data.total / search.limit))}</span>
                <button>{t("library.go")}</button>
              </form>
              <button
                disabled={search.page * search.limit >= result.data.total}
                onClick={() => update({ page: search.page + 1 })}
              >
                {t("library.next")}
              </button>
            </nav>
          </>
        )
      )}
    </>
  );
}
function InfiniteLibrary({ search }: { search: LibrarySearch }) {
  const { t, i18n } = useTranslation();
  const container: { current: HTMLDivElement | null } = { current: null },
    [columns, setColumns] = createSignal(4),
    key = JSON.stringify(search);
  const [pages, setPages] = createSignal<WorksPage[]>([]);
  const [error, setError] = createSignal<unknown>(null);
  const [busy, setBusy] = createSignal(false);
  const items = createMemo(() => pages().flatMap((page) => page.items));
  function updateFavorite(id: string, favorite: boolean) {
    setPages((batch) =>
      batch.map((page) => ({
        ...page,
        items: page.items.map((work) => (work.id === id ? { ...work, favorite } : work)),
      })),
    );
  }
  const startPage = () => pages()[0]?.page ?? 0;
  const hasNext = () => !!pages().at(-1)?.next_cursor;
  let previousStart = 0,
    restored = false;
  let request: AbortController | undefined;
  async function load(direction: "first" | "previous" | "next", initial = 1) {
    if (request) return;
    const last = pages().at(-1);
    const cursor = direction === "next" ? last?.next_cursor : undefined;
    const page =
      direction === "first"
        ? initial
        : direction === "previous"
          ? startPage() - 1
          : (last?.page ?? 0) + 1;
    if (page < 1 || (direction === "next" && !cursor)) return;
    const controller = new AbortController();
    request = controller;
    setBusy(true);
    setError(null);
    try {
      const value = await api<WorksPage>(workPath(search, page, cursor), {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (direction !== "first" && value.generation !== last?.generation) {
        request = undefined;
        return refresh();
      }
      const result = { ...value, page };
      setPages((previous) =>
        direction === "first"
          ? [result]
          : direction === "previous"
            ? [result, ...previous].slice(0, 5)
            : [...previous, result].slice(-5),
      );
    } catch (err) {
      if (controller.signal.aborted) return;
      if (direction !== "first" && err instanceof APIError && err.code === "cursor_stale") {
        request = undefined;
        return refresh();
      }
      setError(err);
    } finally {
      if (request === controller) {
        request = undefined;
        setBusy(false);
      }
    }
  }
  function refresh() {
    infiniteResume.delete(key);
    previousStart = 0;
    restored = true;
    if (container.current) container.current.scrollTop = 0;
    void load("first");
  }
  onSettled(() => {
    void load("first", infiniteResume.get(key)?.page || search.page);
    return () => request?.abort();
  });
  createEffect(
    () => [startPage(), columns()] as const,
    ([first, cols]) => {
      if (!restored && first && container.current) {
        const capacity = Math.max(1, Math.floor(container.current.clientWidth / 180));
        const actualColumns = capacity >= 5 ? 5 : capacity >= 4 ? 4 : capacity >= 2 ? 2 : 1;
        if (cols !== actualColumns) {
          setColumns(actualColumns);
          return;
        }
        const resume = infiniteResume.get(key);
        if (resume)
          container.current.scrollTop =
            (resume.page - first) * Math.ceil(search.limit / cols) * 312 + resume.offset;
        restored = true;
      }
    },
  );
  function saveScroll(event: Event & { currentTarget: HTMLDivElement }) {
    const top = event.currentTarget.scrollTop,
      pageHeight = Math.ceil(search.limit / columns()) * 312;
    if (startPage())
      infiniteResume.set(key, {
        page: startPage() + Math.floor(top / pageHeight),
        offset: top % pageHeight,
      });
    trimOldest(infiniteResume, 64);
  }
  createEffect(
    () => [startPage(), columns()] as const,
    ([first, cols]) => {
      if (previousStart && first && previousStart !== first && container.current) {
        container.current.scrollTop +=
          (previousStart - first) * Math.ceil(search.limit / cols) * 312;
      }
      previousStart = first;
    },
  );
  onSettled(() => {
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const capacity = Math.max(1, Math.floor(entry.contentRect.width / 180));
      setColumns(capacity >= 5 ? 5 : capacity >= 4 ? 4 : capacity >= 2 ? 2 : 1);
    });
    if (container.current) observer.observe(container.current);
    return () => observer.disconnect();
  });
  return (
    <>
      <ErrorNotice error={error()} />
      <div class="results-count">
        {t("library.infiniteResults", {
          countText: pages()[0]?.total.toLocaleString(i18n.language) ?? "…",
        })}
      </div>
      <div class="toolbar">
        <button disabled={startPage() <= 1 || busy()} onClick={() => load("previous")}>
          {t("library.loadEarlierResults")}
        </button>
        <button disabled={busy()} onClick={refresh}>
          {t("library.refreshResults")}
        </button>
      </div>
      <div
        class="infinite-list"
        ref={(el) => {
          container.current = el;
        }}
        onScroll={saveScroll}
        tabindex={0}
        aria-label={t("library.scrollableLibraryResults")}
      >
        <VirtualLibraryRows
          container={container}
          items={items()}
          columns={columns()}
          renderItem={(work) => <Card work={work} search={search} onFavorite={updateFavorite} />}
          hasNextPage={hasNext()}
          isFetching={busy()}
          error={error()}
          fetchNextPage={() => load("next")}
        />
        {busy() && !items().length && <Pending />}
      </div>
      <button disabled={!hasNext() || busy()} onClick={() => load("next")}>
        {busy() ? t("auth.loading") : hasNext() ? t("library.loadMore") : t("library.endOfResults")}
      </button>
    </>
  );
}
