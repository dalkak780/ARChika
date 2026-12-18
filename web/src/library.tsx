import { createSignal, createEffect, createMemo, onSettled, Show } from "solid-js";
import { statusLabel, isErrorCode } from "./i18n.ts";
import { useTranslation } from "./i18n.ts";

import type { InfiniteData } from "@tanstack/solid-query";
import type {
  Work,
  WorksPage,
  Root,
  SavedSearch,
  LibrarySearch,
  Folder,
  FolderListing,
} from "./types.ts";

import { Link, getRouteApi, useNavigate } from "@tanstack/solid-router";
import { useInfiniteQuery, useQueryClient } from "@tanstack/solid-query";
import { VirtualLibraryRows } from "./virtual.tsx";
import { trimOldest } from "./lru.ts";
import { api, APIError, encoded, useAPI, useAction, ErrorNotice, Pending } from "./api.tsx";

import { Icon } from "./icons.tsx";
import { thumbnailURL } from "./images.ts";

const route = getRouteApi("/");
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
function Card({ work, search }: { work: Work; search: LibrarySearch }) {
  const { t, i18n } = useTranslation();
  const action = useAction<unknown, { favorite: boolean }>();
  const client = useQueryClient();
  const thumbnailKey = `${work.id}:${work.version}`;
  const nextFavorite = !work.favorite;
  const [failed, setFailed] = createSignal(failedThumbnails.has(thumbnailKey));
  function failThumbnail() {
    failedThumbnails.set(thumbnailKey, true);
    trimOldest(failedThumbnails, 512);
    setFailed(true);
  }
  return (
    <article class="work-card">
      <Link
        to="/read/$workId"
        params={{ workId: work.id }}
        search={{ page: 1, immersive: false }}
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
      </Link>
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
              body: { favorite: nextFavorite },
              invalidate: [],
            },
            {
              onSuccess: () => {
                const updatePage = <T extends WorksPage>(page: T): T => ({
                  ...page,
                  items: page.items.map((item) =>
                    item.id === work.id ? { ...item, favorite: nextFavorite } : item,
                  ),
                });
                client.setQueriesData<WorksPage>({ queryKey: ["works"] }, (data) =>
                  data ? updatePage(data) : data,
                );
                client.setQueriesData<InfiniteData<WorksPage & { pageNumber: number }>>(
                  { queryKey: ["works-infinite"] },
                  (data) => (data ? { ...data, pages: data.pages.map(updatePage) } : data),
                );
              },
            },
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
  const search = route.useSearch(),
    navigate = useNavigate({ from: "/" });
  const [query, setQuery] = createSignal(() => search().q),
    [savedName, setSavedName] = createSignal("");
  const roots = useAPI<Root[]>(["roots"], "/roots"),
    saved = useAPI<SavedSearch[]>(["saved-searches"], "/saved-searches"),
    action = useAction();
  const update = (patch: Partial<LibrarySearch>) =>
    navigate({
      search: (previous) => ({ ...previous, ...patch, page: patch.page ?? 1 }),
    });
  createEffect(
    () => [navigate, roots.data, search()],
    () => {
      const onlyRoot = roots.data?.length === 1 ? roots.data[0] : undefined;
      if (search().browse === "folders" && !search().root && onlyRoot) {
        void navigate({
          search: { ...search(), root: onlyRoot.id, folder: "", page: 1 },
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
            void update({ q: query() });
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
              <Link
                class="folder-card"
                to="/"
                search={{ ...search(), root: root.id, folder: "", page: 1 }}
              >
                <h3>{root.name}</h3>
              </Link>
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
    <Link class="folder-card" to="/" search={{ ...search, folder: folder.path, page: 1 }}>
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
    </Link>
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
  const result = useAPI<FolderListing>(
    ["folders", search.root, search.folder],
    `/folders?${params}`,
  );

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
                <Link to="/" search={{ ...search, root: "", folder: "", page: 1 }}>
                  {t("folders.allRoots")}
                </Link>
              )}
              {segments.length ? (
                <Link to="/" search={{ ...search, folder: "", page: 1 }}>
                  {listing.root_name}
                </Link>
              ) : (
                <span aria-current="page">{listing.root_name}</span>
              )}
              {segments.map((segment, index) =>
                index === segments.length - 1 ? (
                  <span aria-current="page">{segment}</span>
                ) : (
                  <Link
                    to="/"
                    search={{ ...search, folder: segments.slice(0, index + 1).join("/"), page: 1 }}
                  >
                    {segment}
                  </Link>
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
    result = useAPI<WorksPage>(["works", search], workPath(search, search.page));
  createEffect(
    () => [key, result.isPending],
    () => {
      if (result.isPending) return;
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
  const client = useQueryClient();
  const container: { current: HTMLDivElement | null } = { current: null },
    [columns, setColumns] = createSignal(4),
    [refreshCount, setRefreshCount] = createSignal(0),
    key = JSON.stringify(search);
  const initialPageParam = (): { page: number; cursor?: string } => ({
    page: refreshCount() ? 1 : infiniteResume.get(key)?.page || search.page,
  });
  const result = useInfiniteQuery(() => ({
    queryKey: ["works-infinite", search],
    initialPageParam: initialPageParam(),
    maxPages: 5,
    queryFn: async ({ pageParam, signal }) => ({
      ...(await api<WorksPage>(workPath(search, pageParam.page, pageParam.cursor), {
        signal,
      })),
      pageNumber: pageParam.page,
    }),
    getNextPageParam: (last) =>
      last.next_cursor ? { page: last.pageNumber + 1, cursor: last.next_cursor } : undefined,
    getPreviousPageParam: (first) =>
      first.pageNumber > 1 ? { page: first.pageNumber - 1 } : undefined,
  }));
  const data = () => (result.isSuccess ? result.data : undefined);
  const items = createMemo(() => data()?.pages.flatMap((page) => page.items) || []);
  const startPage = createMemo(() => data()?.pages[0]?.pageNumber ?? 0);
  let previousStart = 0,
    restored = false;
  function resetScroll() {
    infiniteResume.delete(key);
    previousStart = 0;
    restored = true;
    if (container.current) container.current.scrollTop = 0;
  }
  function refresh() {
    resetScroll();
    setRefreshCount((count) => count + 1);
  }
  createEffect(
    () => [result.error],
    () => {
      if (result.error instanceof APIError && result.error.code === "cursor_stale") refresh();
    },
  );
  createEffect(
    () => [client, key, refreshCount()],
    () => {
      if (refreshCount())
        void client.resetQueries({
          queryKey: ["works-infinite", JSON.parse(key)],
          exact: true,
        });
    },
  );
  createEffect(
    () => [startPage(), columns(), key, search.limit],
    () => {
      if (!restored && startPage() && container.current) {
        const capacity = Math.max(1, Math.floor(container.current.clientWidth / 180));
        const actualColumns = capacity >= 5 ? 5 : capacity >= 4 ? 4 : capacity >= 2 ? 2 : 1;
        if (columns() !== actualColumns) {
          setColumns(actualColumns);
          return;
        }
        const resume = infiniteResume.get(key);
        if (resume)
          container.current.scrollTop =
            (resume.page - startPage()) * Math.ceil(search.limit / columns()) * 312 + resume.offset;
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
    () => [startPage(), columns(), search.limit],
    () => {
      if (previousStart && startPage() && previousStart !== startPage() && container.current) {
        container.current.scrollTop +=
          (previousStart - startPage()) * Math.ceil(search.limit / columns()) * 312;
      }
      previousStart = startPage();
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
      <ErrorNotice error={result.error} />
      <div class="results-count">
        {t("library.infiniteResults", {
          countText: data()?.pages[0]?.total.toLocaleString(i18n.language) ?? "…",
        })}
      </div>
      <div class="toolbar">
        <button
          disabled={!result.hasPreviousPage || result.isFetching}
          onClick={() => result.fetchPreviousPage()}
        >
          {t("library.loadEarlierResults")}
        </button>
        <button disabled={result.isFetching} onClick={refresh}>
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
          renderItem={(work) => <Card work={work} search={search} />}
          hasNextPage={result.hasNextPage}
          isFetching={result.isFetching}
          error={result.error}
          fetchNextPage={result.fetchNextPage}
        />
        {result.isPending && <Pending />}
      </div>
      <button
        disabled={!result.hasNextPage || result.isFetching}
        onClick={() => result.fetchNextPage()}
      >
        {result.isFetching
          ? t("auth.loading")
          : result.hasNextPage
            ? t("library.loadMore")
            : t("library.endOfResults")}
      </button>
    </>
  );
}
