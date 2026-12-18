import { For, createMemo, createEffect, createSignal, onSettled } from "solid-js";
import type { JSX } from "@solidjs/web";
import { useTranslation } from "./i18n.ts";
import type { Page, Work } from "./types.ts";

type Container = { current: HTMLDivElement | null };
function windowRows(container: Container, count: () => number, size: (index: number) => number) {
  const [viewport, setViewport] = createSignal({ top: 0, height: window.innerHeight });
  const layout = createMemo(() => {
    let end = 0;
    return Array.from({ length: count() }, (_, index) => {
      const start = end;
      end += size(index);
      return { index, start, end };
    });
  });
  onSettled(() => {
    const el = container.current;
    if (!el) return;
    const update = () => setViewport({ top: el.scrollTop, height: el.clientHeight });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    el.addEventListener("scroll", update);
    update();
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", update);
    };
  });
  function firstAt(top: number) {
    const all = layout();
    let lo = 0,
      hi = all.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((all[mid]?.end ?? 0) <= top) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  const rows = createMemo(() => {
    const { top, height } = viewport(),
      all = layout(),
      lo = firstAt(top);
    let last = lo;
    while (last < all.length && (all[last]?.start ?? 0) < top + height) last++;
    return all.slice(Math.max(0, lo - 2), last + 2);
  });
  function scrollToIndex(index: number, center = false) {
    const el = container.current,
      row = layout()[index];
    if (el && row) el.scrollTop = center ? (row.start + row.end - el.clientHeight) / 2 : row.start;
  }
  return { rows, firstAt, height: () => layout().at(-1)?.end ?? 0, scrollToIndex };
}
export function VirtualLibraryRows(props: {
  container: Container;
  items: Work[];
  columns: number;
  renderItem: (work: Work) => JSX.Element;
  hasNextPage: boolean;
  isFetching: boolean;
  error: Error | null;
  fetchNextPage: () => Promise<unknown>;
}) {
  const virtual = windowRows(
    props.container,
    () => Math.ceil(props.items.length / props.columns),
    () => 312,
  );
  const rows = virtual.rows;
  const lastRowIndex = () => rows().at(-1)?.index;
  createEffect(
    () => [
      lastRowIndex(),
      props.items.length,
      props.columns,
      props.hasNextPage,
      props.isFetching,
      props.error,
    ],
    () => {
      if (
        (lastRowIndex() ?? -Infinity) >= Math.ceil(props.items.length / props.columns) - 2 &&
        props.hasNextPage &&
        !props.isFetching &&
        !props.error
      )
        void props.fetchNextPage();
    },
  );
  return (
    <div style={{ height: `${virtual.height()}px`, position: "relative" }}>
      <For each={rows()}>
        {(row) => (
          <div
            class="virtual-card-row"
            style={{
              transform: `translateY(${row.start}px)`,
              "grid-template-columns": `repeat(${props.columns}, minmax(0, 1fr))`,
            }}
          >
            {props.items
              .slice(row.index * props.columns, (row.index + 1) * props.columns)
              .map((work) => props.renderItem(work))}
          </div>
        )}
      </For>
    </div>
  );
}

export function VirtualContinuousPages(props: {
  pages: Page[];
  index: number;
  setIndex: (index: number) => void;
  zoom: number;
  pointerDown: (event: PointerEvent) => void;
  pointerUp: (event: PointerEvent) => void;
  pointerCancel: () => void;
  container: Container;
  width: number;
  renderPage: (page: Page) => JSX.Element;
}) {
  const { t } = useTranslation();
  let programmatic = false,
    lastReported = props.index;
  const virtual = windowRows(
    props.container,
    () => props.pages.length,
    (i) => {
      const page = props.pages[i];
      return Math.max(
        window.innerHeight * 0.35 + 16,
        page?.width && page.height
          ? (props.width * props.zoom * page.height) / page.width + 16
          : props.width * 1.4,
      );
    },
  );
  const scrollToCurrentIndex = () => {
    virtual.scrollToIndex(props.index);
  };
  onSettled(() => {
    scrollToCurrentIndex();
  });
  createEffect(
    () => [props.index],
    () => {
      if (lastReported !== props.index) {
        programmatic = true;
        scrollToCurrentIndex();
        lastReported = props.index;
        requestAnimationFrame(() => {
          programmatic = false;
        });
      }
    },
  );
  const rows = virtual.rows;
  function scroll() {
    if (programmatic) return;
    const element = props.container.current;
    if (!element) return;
    const offset = element.scrollTop;
    const current = virtual.firstAt(offset + 30);
    if (current < props.pages.length && current !== lastReported) {
      lastReported = current;
      props.setIndex(current);
    }
  }
  return (
    <div
      class="continuous-surface"
      ref={(el) => {
        props.container.current = el;
      }}
      onScroll={scroll}
      onPointerDown={props.pointerDown}
      onPointerUp={props.pointerUp}
      onPointerCancel={props.pointerCancel}
      onLostPointerCapture={props.pointerCancel}
      tabindex={0}
      aria-label={t("reader.continuousReadingSurface")}
    >
      <div
        style={{
          height: `${virtual.height()}px`,
          position: "relative",
          width: `${props.zoom * 100}%`,
        }}
      >
        <For each={rows()}>
          {(row) => {
            const page = props.pages[row.index];
            return (
              <div
                data-index={row.index}
                class="continuous-page"
                style={{ transform: `translateY(${row.start}px)` }}
              >
                {page ? props.renderPage(page) : null}
                <span class="page-number">{row.index + 1}</span>
              </div>
            );
          }}
        </For>
      </div>
    </div>
  );
}

export function VirtualPageOverview(props: {
  pages: Page[];
  index: number;
  renderPage: (page: Page, index: number) => JSX.Element;
}) {
  const container: Container = { current: null };
  const [columns, setColumns] = createSignal(2);
  onSettled(() => {
    const element = container.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      setColumns(Math.max(2, Math.floor(element.clientWidth / 150))),
    );
    observer.observe(element);
    return () => observer.disconnect();
  });
  const virtual = windowRows(
    container,
    () => Math.ceil(props.pages.length / columns()),
    () => 260,
  );
  createEffect(
    () => [columns(), props.index, virtual],
    () => {
      virtual.scrollToIndex(Math.floor(props.index / columns()), true);
    },
  );
  return (
    <div
      ref={(el) => {
        container.current = el;
      }}
      class="overview-scroll"
    >
      <div style={{ height: `${virtual.height()}px`, position: "relative" }}>
        <For each={virtual.rows()}>
          {(row) => (
            <div
              class="overview-row"
              style={{
                transform: `translateY(${row.start}px)`,
                "grid-template-columns": `repeat(${columns()}, minmax(0, 1fr))`,
              }}
            >
              {props.pages
                .slice(row.index * columns(), (row.index + 1) * columns())
                .map((page, offset) => props.renderPage(page, row.index * columns() + offset))}
            </div>
          )}
        </For>
      </div>
    </div>
  );
}
