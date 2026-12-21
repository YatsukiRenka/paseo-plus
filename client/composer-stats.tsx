/// <reference lib="dom" />
import { useTranslation, type PluginComposerPillItemProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Keyboard, Pressable, Text, View } from "react-native";
import { toReadings } from "../shared/usage";
import { messages } from "./translations";
import { formatUsage, usageDetails, type UsageSection } from "./usage-format";
import { isInputPart, UsagePopover } from "./usage-popover";
import { useUsage } from "./use-usage";

const inputSelector = '[data-testid="message-input-root"]';
const paneSelector = '[data-testid^="workspace-pane-"]';

function attachFooter(anchor: HTMLElement, footer: HTMLElement) {
  const input = anchor.closest(inputSelector);
  if (input) {
    input.after(footer);
    return () => footer.remove();
  }

  // AgentTracks is in ComposerDock's content branch. Its next sibling owns the input.
  const track = anchor.closest('[data-testid="composer-track-scroll"]');
  const rail = track?.closest('[data-chat-rail-lane="true"]');
  const content = rail?.parentElement?.parentElement?.parentElement;
  const composer = content?.nextElementSibling;
  if (!composer || composer.closest(paneSelector) !== anchor.closest(paneSelector)) return;

  function sync() {
    const inputs = composer!.querySelectorAll(inputSelector);
    const target = inputs.length === 1 ? inputs[0] : null;
    if (!target || target.closest(paneSelector) !== anchor.closest(paneSelector)) {
      footer.remove();
    } else if (target.nextElementSibling !== footer) {
      target.after(footer);
    }
  }

  const observer = new MutationObserver(sync);
  observer.observe(composer, { childList: true, subtree: true });
  sync();
  return () => {
    observer.disconnect();
    footer.remove();
  };
}

type Toggle = { id: "activity" | "usage"; text: string; section: UsageSection };
type FooterProps = {
  theme: PluginComposerPillItemProps["theme"];
  items: Toggle[];
  status: string;
  open: Toggle | undefined;
  select: (id: Toggle["id"] | null) => void;
};

function WebFooter({ theme, items, status, open, select }: FooterProps) {
  const anchor = useRef<HTMLDivElement>(null);
  const footer = useRef<HTMLDivElement>(null);
  const dialogId = useId();
  const { colors } = theme;
  const { t } = useTranslation(messages);
  useLayoutEffect(() => {
    const parent = anchor.current!;
    const line = footer.current!;
    const detach = attachFooter(parent, line);
    return () => {
      detach?.();
      parent.append(line);
    };
  }, []);
  return (
    <div ref={anchor} hidden>
      <div ref={footer} className="team-usage-footer" role="group"
        aria-label={status === "…" ? t("composerStats.loadingAria") : t("composerStats.currentAria")}
        style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end",
          flexShrink: 0, minWidth: 0, gap: 4, paddingTop: 4, color: colors.foregroundMuted,
          fontSize: theme.fontSize?.sm ?? 12, fontVariantNumeric: "tabular-nums", textAlign: "right" }}>
        <style>{`
          .team-usage-footer { flex-direction: row; }
          @media (max-width: 359px) {
            .team-usage-footer { flex-direction: column; align-items: flex-end; }
          }
          .team-usage-toggle { font: inherit; font-variant-numeric: tabular-nums; color: inherit;
            display: inline-flex; align-items: center; justify-content: center; gap: 4px;
            background: transparent; padding: 0 8px; min-height: 24px; border-radius: 6px;
            max-width: 100%; overflow-wrap: anywhere; cursor: pointer; }
          .team-usage-toggle:hover { background: var(--usage-hover); }
          .team-usage-toggle:focus-visible { outline: 1px solid var(--usage-accent); }
          .team-usage-toggle[aria-expanded=true] { background: var(--usage-hover); color: var(--usage-accent); }
        `}</style>
        {status || items.map(({ id, text, section }) => (
          <button key={id} type="button" className="team-usage-toggle"
            style={{ border: `1px solid ${colors.border}`, "--usage-hover": colors.surface2,
              "--usage-accent": colors.accent } as React.CSSProperties}
            aria-haspopup="dialog" aria-label={`${section.title} ${text}`} aria-expanded={open?.id === id}
            aria-controls={open?.id === id ? dialogId : undefined}
            onClick={event => {
              event.currentTarget.focus({ preventScroll: true });
              select(open?.id === id ? null : id);
            }}>
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="2" strokeLinecap="round" style={{ flexShrink: 0 }}>
              {id === "activity" ? <path d="M4 19a10 10 0 1 1 16 0H4ZM12 14l5-6" /> : <>
                <ellipse cx="12" cy="5" rx="8" ry="3" />
                <path d="M4 5v14a8 3 0 0 0 16 0V5M4 12a8 3 0 0 0 16 0" />
              </>}
            </svg>
            <span>{text}</span>
          </button>
        ))}
      </div>
      {open && <UsagePopover key={open.id} id={dialogId} footer={footer} paneSelector={paneSelector}
        theme={theme} section={open.section} select={select} />}
    </div>
  );
}

function NativeFooter({ theme, items, status, open, select }: FooterProps) {
  const { colors } = theme;
  const { t } = useTranslation(messages);
  const [focused, setFocused] = useState<Toggle["id"] | null>(null);
  const blurFrame = useRef<number | null>(null);
  const touching = useRef(false);
  function cancelBlur() {
    if (blurFrame.current !== null) cancelAnimationFrame(blurFrame.current);
    blurFrame.current = null;
  }
  function leaveGroup() {
    if (!open || touching.current) return;
    // Focus moves between controls through blur before the next focus event.
    cancelBlur();
    blurFrame.current = requestAnimationFrame(() => select(null));
  }
  const expanded = !!open;
  useLayoutEffect(() => {
    if (!expanded) return;
    const keyboard = Keyboard.addListener("keyboardDidShow", () => select(null));
    return () => {
      cancelBlur();
      keyboard.remove();
    };
  }, [expanded, select]);
  const caption = { color: colors.foregroundMuted, fontSize: theme.fontSize?.sm ?? 12,
    lineHeight: 20, fontVariant: ["tabular-nums" as const] };
  const valueStyle = { ...caption, color: colors.foreground, textAlign: "right" as const, flexShrink: 1 };
  return (
    <View onAccessibilityEscape={() => select(null)} onFocus={cancelBlur} onBlur={leaveGroup}
      onTouchStart={() => { touching.current = true; cancelBlur(); }}
      onTouchEnd={() => { touching.current = false; }}
      onTouchCancel={() => { touching.current = false; }}
      style={{ gap: 4, flexShrink: 1, alignItems: "flex-end" }}>
      {open && <ScrollView key={open.id} style={{ width: 256, maxWidth: "100%", maxHeight: 240,
        backgroundColor: colors.surface1, borderWidth: 1, borderColor: colors.border, borderRadius: 8 }}
        contentContainerStyle={{ padding: 12, gap: 4 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8,
          ...(open.section.rows.length > 0 && { paddingBottom: 4, borderBottomWidth: 1, borderBottomColor: colors.border }) }}>
          <Text accessibilityRole="header" style={{ ...caption, color: colors.foreground, fontWeight: "600" }}>
            {open.section.title}
          </Text>
          <Text style={{ ...valueStyle, fontWeight: "600" }}>{open.section.headline}</Text>
        </View>
        {open.section.rows.map(({ label, value }) => (
          <View key={label} style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
            <Text style={[caption, { flexShrink: 1, paddingLeft: isInputPart(label) ? 12 : 0 }]}>{label}</Text>
            <Text style={valueStyle}>{value}</Text>
          </View>
        ))}
      </ScrollView>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 4 }}>
        {status ? <Text style={caption} accessibilityLabel={status === "…" ? t("composerStats.loadingAria") : status}>
          {status}
        </Text> : items.map(({ id, text, section }) => (
          <Pressable key={id} accessibilityRole="button" accessibilityLabel={`${section.title} ${text}`}
            accessibilityState={{ expanded: open?.id === id }} onPress={() => select(open?.id === id ? null : id)}
            onFocus={() => setFocused(id)} onBlur={() => setFocused(null)}
            style={({ pressed }) => ({ minHeight: 24, maxWidth: "100%", paddingHorizontal: 8,
              flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4,
              borderWidth: 1, borderColor: colors.border, borderRadius: 6,
              backgroundColor: pressed || open?.id === id ? colors.surface2 : undefined,
              outlineWidth: focused === id ? 1 : 0, outlineColor: colors.accent })}>
            <Icon name={id === "activity" ? "Gauge" : "Database"} size={14}
              color={open?.id === id ? colors.accent : colors.foregroundMuted} />
            <Text style={[caption, { flexShrink: 1 }, open?.id === id && { color: colors.accent }]}>{text}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function CurrentUsage({ agentId, host, theme, layout }: PluginComposerPillItemProps) {
  const { t, locale } = useTranslation(messages);
  const { results, loading, error } = useUsage(host.id, [agentId], true);
  const [selected, select] = useState<Toggle["id"] | null>(null);
  const stats = results.get(agentId)?.stats ?? null;
  const readings = toReadings(stats);
  const { turnsSteps, speed, tokens, cache } = formatUsage(readings, locale);
  const { activity, usage } = usageDetails(stats, locale);
  const items: Toggle[] = [];
  if (activity && (readings.turns !== null || readings.steps !== null || readings.tps !== null)) {
    items.push({ id: "activity", text: `${turnsSteps} · ${speed}`, section: activity });
  }
  if (usage && readings.total !== null) {
    items.push({ id: "usage", text: t("usage.composerSummary", { tokens, cache }), section: usage });
  }
  const status = error ? t("common.usageUnavailableRetry") : loading ? "…" : items.length ? "" : t("composerStats.noData");
  const open = status ? undefined : items.find(item => item.id === selected);
  useLayoutEffect(() => {
    if (selected && !open) select(null);
  }, [selected, open]);
  const Footer = layout.platform === "web" ? WebFooter : NativeFooter;
  return <Footer theme={theme} items={items} status={status} open={open} select={select} />;
}

export function ComposerStats(props: PluginComposerPillItemProps) {
  if (!props.agentId) return null;
  return <CurrentUsage key={`${props.host.id}:${props.agentId}`} {...props} />;
}
