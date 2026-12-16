/// <reference lib="dom" />
import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useLayoutEffect, useRef } from "react";

export interface SidebarContextMenuItem {
  label: string;
  icon: string;
  danger?: boolean;
  disabled?: boolean;
  onPress?: () => void;
}

export interface SidebarContextMenuProps {
  theme: PluginSidebarViewProps["theme"];
  x: number;
  y: number;
  title: string;
  workspaceName?: string;
  items: readonly SidebarContextMenuItem[];
  onDismiss(): void;
}

const EDGE = 8;

export function SidebarContextMenu({ theme, x, y, title, workspaceName, items, onDismiss }: SidebarContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const dismiss = useRef(onDismiss);
  const latestItems = useRef(items);
  useLayoutEffect(() => {
    dismiss.current = onDismiss;
    latestItems.current = items;
  });
  const { colors, fontSize } = theme;

  useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel) return;
    const parent = panel.parentElement;
    const doc = panel.ownerDocument;
    const view = doc.defaultView;
    if (!view) return;
    doc.body.append(panel);

    const clamp = () => {
      const bounds = panel.getBoundingClientRect();
      const left = Math.max(EDGE, Math.min(x, view.innerWidth - bounds.width - EDGE));
      const top = Math.max(EDGE, Math.min(y, view.innerHeight - bounds.height - EDGE));
      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
    };
    const outside = (event: Event) => {
      if (!event.composedPath().includes(panel)) dismiss.current();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      dismiss.current();
    };
    const windowDismiss = () => {
      dismiss.current();
    };
    const preventMenu = (event: Event) => {
      event.preventDefault();
    };
    const click = (event: MouseEvent) => {
      const target = event.target instanceof Element
        ? event.target.closest<HTMLButtonElement>("button[data-menu-index]") : null;
      if (!target || !panel.contains(target) || target.disabled) return;
      const item = latestItems.current[Number(target.dataset.menuIndex)];
      if (!item || item.disabled) return;
      event.preventDefault();
      event.stopPropagation();
      dismiss.current();
      item.onPress?.();
    };
    let hovered: HTMLButtonElement | null = null;
    const paint = (button: HTMLButtonElement | null) => {
      const next = button && !button.disabled ? button : null;
      if (hovered === next) return;
      if (hovered) hovered.style.background = "transparent";
      hovered = next;
      if (hovered) hovered.style.background = colors.surface2;
    };
    const pointerMove = (event: PointerEvent) => {
      const target = event.target instanceof Element
        ? event.target.closest<HTMLButtonElement>("button[data-menu-index]") : null;
      paint(target && panel.contains(target) ? target : null);
    };
    const pointerLeave = () => {
      paint(null);
    };

    clamp();
    panel.focus({ preventScroll: true });
    panel.addEventListener("contextmenu", preventMenu);
    panel.addEventListener("click", click);
    panel.addEventListener("pointermove", pointerMove);
    panel.addEventListener("pointerleave", pointerLeave);
    doc.addEventListener("pointerdown", outside, true);
    doc.addEventListener("contextmenu", outside, true);
    doc.addEventListener("keydown", escape, true);
    view.addEventListener("blur", windowDismiss);
    view.addEventListener("resize", windowDismiss);
    view.addEventListener("scroll", windowDismiss, true);
    return () => {
      panel.removeEventListener("contextmenu", preventMenu);
      panel.removeEventListener("click", click);
      panel.removeEventListener("pointermove", pointerMove);
      panel.removeEventListener("pointerleave", pointerLeave);
      doc.removeEventListener("pointerdown", outside, true);
      doc.removeEventListener("contextmenu", outside, true);
      doc.removeEventListener("keydown", escape, true);
      view.removeEventListener("blur", windowDismiss);
      view.removeEventListener("resize", windowDismiss);
      view.removeEventListener("scroll", windowDismiss, true);
      if (parent) parent.append(panel);
    };
  }, [x, y]);

  return (
    <div ref={ref} role="menu" data-testid="sidebar-context-menu" aria-label={`会话操作：${title}`} tabIndex={-1}
      style={{
        position: "fixed", left: x, top: y, zIndex: 1000, minWidth: 188, maxWidth: 280, boxSizing: "border-box",
        padding: 4, display: "flex", flexDirection: "column", gap: 2, background: colors.surface1,
        border: `1px solid ${colors.border}`, borderRadius: 8, boxShadow: "0 8px 24px rgba(0, 0, 0, 0.18)",
        color: colors.foreground, fontSize: fontSize?.sm ?? 12, outline: "none", userSelect: "none",
      }}>
      <div style={{ display: "grid", gap: 2, padding: "6px 8px 8px", marginBottom: 2,
        borderBottom: `1px solid ${colors.border}` }}>
        <span style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {title}
        </span>
        {workspaceName && (
          <span style={{ color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 11,
            overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {`工作区：${workspaceName}`}
          </span>
        )}
      </div>
      {items.map((item, index) => {
        const tone = item.disabled ? colors.foregroundMuted
          : item.danger ? colors.statusDanger : colors.foreground;
        return (
          <button key={item.label} type="button" role="menuitem" data-menu-index={index} disabled={item.disabled}
            style={{
              display: "flex", alignItems: "center", gap: 8, width: "100%", minHeight: 28, padding: "6px 8px",
              border: "none", borderRadius: 6, background: "transparent", color: tone,
              cursor: item.disabled ? "default" : "pointer", font: "inherit", textAlign: "left",
              opacity: item.disabled ? 0.5 : 1,
            }}>
            <Icon name={item.icon} size={14} color={tone} />
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}
