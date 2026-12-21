/// <reference lib="dom" />
import type { PluginComposerPillItemProps } from "@getpaseo/plugin/client";
import { useLayoutEffect, useRef, type RefObject } from "react";
import { resources } from "./translations-data.ts";
import type { UsageSection } from "./usage-format";

const inputParts = new Set<string>(Object.values(resources).flatMap(({ usageDetail }) => [
  usageDetail.uncachedInput, usageDetail.cacheRead, usageDetail.cacheWrite,
]));

export function isInputPart(label: string) {
  return inputParts.has(label);
}

function position(panel: HTMLElement, footer: HTMLElement, button: HTMLElement, pane: Element, view: Window) {
  const bounds = pane.getBoundingClientRect();
  const line = footer.getBoundingClientRect();
  const anchor = button.getBoundingClientRect();
  const viewport = view.visualViewport;
  const x = viewport?.offsetLeft ?? 0;
  const y = viewport?.offsetTop ?? 0;
  const left = Math.max(bounds.left, x) + 8;
  const right = Math.min(bounds.right, x + (viewport?.width ?? view.innerWidth)) - 8;
  const top = Math.max(bounds.top, y) + 8;
  const bottom = Math.min(bounds.bottom, y + (viewport?.height ?? view.innerHeight)) - 8;
  const above = Math.min(bottom, line.top - 4) - top;
  const below = bottom - Math.max(top, line.bottom + 4);
  const width = Math.min(256, right - left);
  if (!anchor.width || width <= 0 || Math.max(above, below) <= 0) return false;
  panel.style.width = `${width}px`;
  panel.style.left = `${Math.max(left, Math.min(anchor.right, right) - width)}px`;
  const up = above >= panel.scrollHeight + 2 || above >= below;
  panel.style.maxHeight = `${up ? above : below}px`;
  panel.style.top = `${up ? top + above - panel.getBoundingClientRect().height : bottom - below}px`;
  return true;
}

type Props = {
  id: string;
  footer: RefObject<HTMLDivElement | null>;
  paneSelector: string;
  theme: PluginComposerPillItemProps["theme"];
  section: UsageSection;
  select: (id: null) => void;
};

export function UsagePopover({ id, footer, paneSelector, theme, section, select }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const { colors } = theme;
  useLayoutEffect(() => {
    const panel = ref.current!;
    const parent = panel.parentElement!;
    const doc = panel.ownerDocument;
    const view = doc.defaultView!;
    const line = footer.current!;
    const button = line.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')!;
    const pane = button.closest(paneSelector) ?? doc.documentElement;
    // Escape the dock's clipping ancestors while keeping the original React-owned parent for cleanup.
    doc.body.append(panel);
    function place() {
      if (!position(panel, line, button, pane, view)) select(null);
    }
    function outside(event: Event) {
      const path = event.composedPath();
      if (!path.includes(panel) && !path.includes(button)) select(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      select(null);
      button.focus({ preventScroll: true });
    }
    const observer = new ResizeObserver(place);
    observer.observe(pane);
    observer.observe(button);
    observer.observe(line);
    observer.observe(panel);
    place();
    panel.focus({ preventScroll: true });
    doc.addEventListener("keydown", escape, true);
    doc.addEventListener("pointerdown", outside, true);
    doc.addEventListener("focusin", outside, true);
    view.addEventListener("resize", place);
    view.addEventListener("scroll", place, true);
    view.visualViewport?.addEventListener("resize", place);
    view.visualViewport?.addEventListener("scroll", place);
    return () => {
      observer.disconnect();
      doc.removeEventListener("keydown", escape, true);
      doc.removeEventListener("pointerdown", outside, true);
      doc.removeEventListener("focusin", outside, true);
      view.removeEventListener("resize", place);
      view.removeEventListener("scroll", place, true);
      view.visualViewport?.removeEventListener("resize", place);
      view.visualViewport?.removeEventListener("scroll", place);
      parent.append(panel);
    };
  }, [footer, paneSelector, select]);
  return (
    <div ref={ref} id={id} role="dialog" aria-label={section.title} tabIndex={-1}
      style={{ position: "fixed", zIndex: 1000, boxSizing: "border-box", overflowY: "auto",
        background: colors.surface1, border: `1px solid ${colors.border}`, borderRadius: 8,
        color: colors.foreground, fontSize: theme.fontSize?.sm ?? 12, fontVariantNumeric: "tabular-nums",
        lineHeight: "20px", overflowWrap: "anywhere", outlineWidth: 1, outlineColor: colors.accent }}>
      <div style={{ display: "grid", gap: 4, padding: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontWeight: 600,
          ...(section.rows.length > 0 && { paddingBottom: 4, borderBottom: `1px solid ${colors.border}` }) }}>
          <span style={{ flexShrink: 0 }}>{section.title}</span>
          <span style={{ textAlign: "right" }}>{section.headline}</span>
        </div>
        {section.rows.map(({ label, value }) => (
          <div key={label} style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
            <span style={{ color: colors.foregroundMuted, paddingLeft: isInputPart(label) ? 12 : 0 }}>{label}</span>
            <span style={{ textAlign: "right" }}>{value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
