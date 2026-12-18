import type { JSX } from "@solidjs/web";
import { createSignal, createEffect, onSettled } from "solid-js";
import { useTranslation } from "./i18n.ts";

import type { Page } from "./types.ts";
import { encoded } from "./api.tsx";

export function ReaderPanel(props: { title: string; close: () => void; children: JSX.Element }) {
  const { t } = useTranslation();
  let dialog: HTMLDialogElement | undefined;
  onSettled(() => {
    const opener = document.activeElement;
    const element = dialog;
    element?.showModal();
    return () => {
      element?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  });
  return (
    <dialog
      ref={(el) => {
        dialog = el;
      }}
      class="reader-dialog panel"
      aria-label={props.title}
      onCancel={(event) => {
        event.preventDefault();
        props.close();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < box.left ||
          event.clientX > box.right ||
          event.clientY < box.top ||
          event.clientY > box.bottom
        )
          props.close();
      }}
    >
      <div class="toolbar">
        <h2>{props.title}</h2>
        <button onClick={props.close}>{t("reader.close")}</button>
      </div>
      {props.children}
    </dialog>
  );
}

export function PageThumbnail({ workId, page }: { workId: string; page: Page }) {
  const { t } = useTranslation();
  let frame: HTMLSpanElement | undefined;
  const [source, setSource] = createSignal<string | undefined>(undefined);
  const [failed, setFailed] = createSignal(false);
  createEffect(
    () => [workId, page.ordinal, t],
    () => {
      const controller = new AbortController();
      let objectURL: string | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let visible = false;
      let attempts = 0;
      let transient = true;
      let busy = false;
      let retryAt = 0;
      async function load() {
        if (!visible || busy || objectURL || attempts >= 20 || controller.signal.aborted) return;
        if (Date.now() < retryAt) {
          clearTimeout(timer);
          timer = setTimeout(() => {
            void load();
          }, retryAt - Date.now());
          return;
        }
        attempts++;
        busy = true;
        let delay = 2000;
        try {
          const response = await fetch(
            `/api/works/${encoded(workId)}/pages/${page.ordinal}/thumbnail`,
            { credentials: "same-origin", signal: controller.signal },
          );
          const after = response.headers.get("Retry-After");
          if (after) {
            const seconds = Number(after);
            delay = Number.isFinite(seconds)
              ? Math.max(0, seconds * 1000)
              : Math.max(0, Date.parse(after) - Date.now());
            if (!Number.isFinite(delay)) delay = 2000;
          }
          if (!response.ok) {
            // Only a busy server is worth retrying; missing or unsupported pages stay failed.
            transient = response.status === 503;
            throw new Error(t("reader.thumbnailUnavailable"));
          }
          const blob = await response.blob();
          if (controller.signal.aborted) return;
          objectURL = URL.createObjectURL(blob);
          const decoder = new Image();
          decoder.src = objectURL;
          await decoder.decode();
          if (!controller.signal.aborted) setSource(objectURL);
        } catch {
          if (objectURL) {
            URL.revokeObjectURL(objectURL);
            objectURL = undefined;
          }
          retryAt = Date.now() + delay;
          if (controller.signal.aborted) return;
          if (transient && attempts < 20)
            timer = setTimeout(() => {
              void load();
            }, delay);
          else setFailed(true);
        } finally {
          busy = false;
        }
      }
      const observer = new IntersectionObserver(([entry]) => {
        visible = entry?.isIntersecting ?? false;
        if (visible) void load();
      });
      if (frame) observer.observe(frame);
      return () => {
        controller.abort();
        observer.disconnect();
        clearTimeout(timer);
        if (objectURL) URL.revokeObjectURL(objectURL);
      };
    },
  );
  return (
    <span
      ref={(el) => {
        frame = el;
      }}
      class="page-thumbnail"
      style={{
        "aspect-ratio": page.width && page.height ? `${page.width}/${page.height}` : "2/3",
        width: page.width && page.height ? `${(165 * page.width) / page.height}px` : "110px",
      }}
    >
      {source() && !failed() ? (
        <img
          src={source()}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      ) : (
        <span class="muted">{failed() ? t("reader.previewUnavailable") : t("auth.loading")}</span>
      )}
    </span>
  );
}

export function PageIndicator(props: {
  index: number;
  count: number;
  editing: boolean;
  setEditing: (value: boolean) => void;
  jump: (index: number) => void;
}) {
  const { t } = useTranslation();
  let input: HTMLInputElement | undefined;
  createEffect(
    () => [props.editing],
    () => {
      if (props.editing) {
        input?.focus();
        input?.select();
      }
    },
  );
  return (
    <>
      {props.editing ? (
        <form
          class="page-jump"
          onSubmit={(event) => {
            event.preventDefault();
            const value = Number(input?.value);
            if (Number.isInteger(value) && value >= 1 && value <= props.count) {
              props.jump(value - 1);
              props.setEditing(false);
            }
          }}
        >
          <input
            ref={(el) => {
              input = el;
            }}
            aria-label={t("reader.goToPage")}
            type="number"
            min={1}
            max={props.count}
            value={props.index + 1}
            required
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                props.setEditing(false);
              }
            }}
            onBlur={() => props.setEditing(false)}
          />
        </form>
      ) : (
        <button
          class="page-indicator"
          title={t("reader.goToPageG")}
          aria-label={t("reader.pageLabel", { page: props.index + 1, count: props.count })}
          onClick={() => props.setEditing(true)}
        >
          <span>{props.index + 1}</span>
          <span> / </span>
          <span>{props.count}</span>
        </button>
      )}
    </>
  );
}
