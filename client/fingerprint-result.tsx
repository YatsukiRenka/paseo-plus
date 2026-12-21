import { useTranslation, type PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useState, type ReactNode } from "react";
import { Platform, Text, View } from "react-native";
import type { AnalysisSummary, DetectionRecord, Diagnostic, SampleRecord, VerdictCode } from "../shared/fingerprint-schema";
import { Button } from "./agent-detail";
import { messages, type Translate } from "./translations";
import {
  formatDuration,
  formatPercent,
  formatScore,
  languageLabel,
  sampleStateLabel,
  verdictLabel,
} from "./use-fingerprint";

type Theme = PluginScreenProps["theme"];
type Tone = "success" | "warning" | "danger" | "muted";

const VERDICT_META: Record<VerdictCode, { icon: string; tone: Tone; alert: boolean }> = {
  match: { icon: "ShieldCheck", tone: "success", alert: false },
  same_family_downgrade: { icon: "TriangleAlert", tone: "warning", alert: true },
  cross_family_substitution: { icon: "ShieldX", tone: "danger", alert: true },
  out_of_bank: { icon: "Info", tone: "muted", alert: false },
  insufficient_evidence: { icon: "CircleAlert", tone: "muted", alert: false },
  not_model: { icon: "Ban", tone: "danger", alert: true },
};

function toneColor(theme: Theme, tone: Tone): string {
  if (tone === "success") return theme.colors.statusSuccess;
  if (tone === "warning") return theme.colors.statusWarning;
  if (tone === "danger") return theme.colors.statusDanger;
  return theme.colors.foregroundMuted;
}

function verdictSubtitle(record: DetectionRecord, t: Translate): string {
  const verdict = record.verdict;
  if (!verdict) return "";
  const top = verdict.top;
  const topName = top?.display_name ?? "—";
  const probability = top?.probability ?? record.analysis?.probability ?? null;
  const percent = formatPercent(probability);
  const claimed = verdict.claimed || verdict.claimedEntry?.model || "—";
  switch (verdict.reason) {
    case "unscorable":
      return t("fingerprint.result.reasons.unscorable");
    case "partial_ranking":
      return t("fingerprint.result.reasons.partialRanking");
    case "uncalibrated":
      return t("fingerprint.result.reasons.uncalibrated");
    case "low_probability":
      return t("fingerprint.result.reasons.lowProbability", { percent });
    case "claimed_not_in_bank":
      return t("fingerprint.result.reasons.claimedNotInBank", { claimed, topName });
    case "top_matches_claimed":
      return t("fingerprint.result.reasons.topMatchesClaimed", { claimed, topName, percent });
    case "same_family_other_model":
      return t("fingerprint.result.reasons.sameFamilyOtherModel", { claimed, topName, percent });
    case "cross_family":
      return t("fingerprint.result.reasons.crossFamily", { claimed, family: top?.family_name ?? "—", topName, percent });
    case "non_model_sequence":
      return t("fingerprint.result.reasons.nonModelSequence");
  }
}

function comparisonChip(theme: Theme, record: DetectionRecord, t: Translate): { text: string; color: string } | null {
  const comparison = record.comparison;
  if (!comparison) return null;
  const currentVerdict = record.verdict ? verdictLabel(record.verdict.code, t) : "—";
  if (comparison.verdictChanged) {
    const previous = comparison.previousVerdict ? verdictLabel(comparison.previousVerdict, t) : "—";
    return {
      text: t("fingerprint.result.comparison.verdictChanged", { previous, current: currentVerdict }),
      color: theme.colors.statusWarning,
    };
  }
  if (comparison.predictionChanged) {
    const previous = comparison.previousPrediction ?? "—";
    const next = record.analysis?.prediction_name ?? record.analysis?.prediction ?? "—";
    return {
      text: t("fingerprint.result.comparison.predictionChanged", { previous, next }),
      color: theme.colors.foregroundMuted,
    };
  }
  return { text: t("fingerprint.result.comparison.consistent"), color: theme.colors.foregroundMuted };
}

export function VerdictBanner({ theme, record }: { theme: Theme; record: DetectionRecord }) {
  const { t } = useTranslation(messages);
  const { colors, fontSize } = theme;
  const body = { color: colors.foreground, fontSize: fontSize?.base ?? 14 };
  const caption = { color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 };
  const verdict = record.verdict;
  if (!verdict) {
    if (record.status !== "failed") return null;
    return (
      <View
        testID="fingerprint-verdict"
        accessibilityRole="alert"
        style={{ backgroundColor: colors.surface1, borderColor: colors.border, borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Icon name="CircleX" size={20} color={colors.statusDanger} />
          <Text style={{ flex: 1, color: colors.statusDanger, fontSize: fontSize?.lg ?? 16, fontWeight: "600" }}>
            {t("fingerprint.result.failedTitle")}
          </Text>
        </View>
        <Text accessibilityRole="alert" style={[body, { color: colors.statusDanger }]}>
          {t("fingerprint.result.failedDetail", { error: record.error ?? t("fingerprint.run.unknownError") })}
        </Text>
      </View>
    );
  }
  const meta = VERDICT_META[verdict.code];
  const color = toneColor(theme, meta.tone);
  const chip = comparisonChip(theme, record, t);
  return (
    <View
      testID="fingerprint-verdict"
      accessibilityRole={meta.alert ? "alert" : undefined}
      role={meta.alert ? undefined : "status"}
      style={{ backgroundColor: colors.surface1, borderColor: colors.border, borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Icon name={meta.icon} size={20} color={color} />
        <Text style={{ flex: 1, color, fontSize: fontSize?.lg ?? 16, fontWeight: "600" }}>
          {verdictLabel(verdict.code, t)}
        </Text>
      </View>
      <Text style={body}>{verdictSubtitle(record, t)}</Text>
      {chip && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <View style={{ backgroundColor: colors.surface2, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 4 }}>
            <Text style={{ color: chip.color, fontSize: fontSize?.sm ?? 12, fontWeight: "600" }}>{chip.text}</Text>
          </View>
        </View>
      )}
      {verdict.responseModelMismatch && (
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 6 }}>
          <Icon name="TriangleAlert" size={16} color={colors.statusWarning} />
          <Text style={{ flex: 1, color: colors.statusWarning, fontSize: fontSize?.sm ?? 12 }}>
            {t("fingerprint.result.responseModelMismatch", { models: verdict.responseModels.join(", ") })}
          </Text>
        </View>
      )}
      {!record.analysis && <Text style={caption}>{t("fingerprint.result.noAnalysis")}</Text>}
    </View>
  );
}

export function CandidateTable({ theme, compact, analysis, claimedModel }: {
  theme: Theme;
  compact: boolean;
  analysis: AnalysisSummary | null;
  claimedModel: string | null;
}) {
  const { t } = useTranslation(messages);
  const { colors, fontSize } = theme;
  const top = analysis?.top ?? [];
  const base = fontSize?.base ?? 14;
  const small = fontSize?.sm ?? 12;
  const scoreWidth = compact ? 46 : 56;
  const probabilityWidth = compact ? 62 : 72;
  const head = { color: colors.foregroundMuted, fontSize: small, fontWeight: "600" as const };
  const numeric = {
    color: colors.foreground,
    fontSize: base,
    textAlign: "right" as const,
    fontVariant: ["tabular-nums"] as "tabular-nums"[],
  };
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: colors.foreground, fontSize: base, fontWeight: "600" }}>{t("fingerprint.result.candidateTitle")}</Text>
      <View style={{ backgroundColor: colors.surface1, borderColor: colors.border, borderWidth: 1, borderRadius: 12, overflow: "hidden" }}>
        <View style={{
          flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 8,
          backgroundColor: colors.surface2,
        }}>
          {compact ? (
            <Text style={[head, { flex: 1 }]}>{t("fingerprint.result.modelFamily")}</Text>
          ) : (
            <>
              <Text style={[head, { width: 28 }]}>#</Text>
              <Text style={[head, { flex: 2, minWidth: 0 }]}>{t("fingerprint.result.model")}</Text>
              <Text style={[head, { flex: 1.2, minWidth: 0 }]}>{t("fingerprint.result.family")}</Text>
            </>
          )}
          <Text style={[head, { width: scoreWidth, textAlign: "right" }]}>{t("fingerprint.result.score")}</Text>
          <Text style={[head, { width: probabilityWidth, textAlign: "right" }]}>{t("fingerprint.result.calibratedProbability")}</Text>
        </View>
        {top.length === 0 ? (
          <View style={{ padding: 12 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: small }}>{t("fingerprint.result.noCandidates")}</Text>
          </View>
        ) : top.map((entry, index) => {
          const claimedMark = claimedModel && entry.model === claimedModel ? "*" : "";
          const displayName = `${entry.display_name}${claimedMark}`;
          return (
            <View
              key={`${entry.model}-${index}`}
              style={{
                flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 8,
                borderTopWidth: 1, borderColor: colors.border,
              }}
            >
              {compact ? (
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text style={{ color: colors.foreground, fontSize: base }}>
                    <Text style={{ color: colors.foregroundMuted }}>{`#${index + 1} `}</Text>
                    {displayName}
                  </Text>
                  <Text style={{ color: colors.foregroundMuted, fontSize: small }}>{entry.family_name}</Text>
                </View>
              ) : (
                <>
                  <Text style={{ width: 28, color: colors.foregroundMuted, fontSize: small, fontVariant: ["tabular-nums"] }}>
                    {index + 1}
                  </Text>
                  <Text style={{ flex: 2, minWidth: 0, color: colors.foreground, fontSize: base }}>{displayName}</Text>
                  <Text style={{ flex: 1.2, minWidth: 0, color: colors.foregroundMuted, fontSize: base }}>
                    {entry.family_name}
                  </Text>
                </>
              )}
              <Text style={[numeric, { width: scoreWidth }]}>{formatScore(entry.score)}</Text>
              <Text style={[numeric, { width: probabilityWidth }]}>{formatPercent(entry.probability)}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function diagnosticText(diagnostic: Diagnostic | null, sample: SampleRecord, t: Translate): string {
  if (!diagnostic) return sample.error ? t("fingerprint.result.diagnostics.unavailable") : t("fingerprint.result.diagnostics.none");
  if (diagnostic.accepted && diagnostic.raw_out_of_range_count === 0) return t("fingerprint.result.diagnostics.none");
  const details = t("fingerprint.result.diagnostics.details", {
    parsed: diagnostic.parsed_numbers,
    minimum: diagnostic.minimum_numbers,
    outOfRange: diagnostic.raw_out_of_range_count,
  });
  const status = diagnostic.accepted
    ? t("fingerprint.result.diagnostics.accepted")
    : t("fingerprint.result.diagnostics.rejected");
  return t("fingerprint.result.diagnostics.withDetails", { status, details });
}

function SampleBlock({ theme, label, value }: { theme: Theme; label: string; value: string }) {
  const { colors, fontSize } = theme;
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: colors.foreground, fontSize: fontSize?.sm ?? 12, fontWeight: "600" }}>{label}</Text>
      <View style={{
        backgroundColor: colors.surface0, borderColor: colors.border, borderWidth: 1, borderRadius: 8, padding: 8,
      }}>
        <Text selectable style={{
          color: colors.foreground,
          fontSize: fontSize?.code ?? 13,
          fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
        }}>
          {value}
        </Text>
      </View>
    </View>
  );
}

export function SampleDetails({ theme, compact, record }: { theme: Theme; compact: boolean; record: DetectionRecord }) {
  const { t } = useTranslation(messages);
  const { colors, fontSize } = theme;
  const [expanded, setExpanded] = useState<number | null>(record.samples.length > 0 ? 0 : null);
  useEffect(() => {
    setExpanded(record.samples.length > 0 ? 0 : null);
  }, [record.id, record.samples.length]);
  const base = fontSize?.base ?? 14;
  const small = fontSize?.sm ?? 12;
  const diagnostics = record.analysis?.diagnostics ?? [];
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: colors.foreground, fontSize: base, fontWeight: "600" }}>{t("fingerprint.result.sampleDetails")}</Text>
      {record.samples.map(sample => {
        const open = expanded === sample.index;
        const stateNote = sample.state === "complete" ? "" : t("fingerprint.result.stateNote", { state: sampleStateLabel(sample.state, t) });
        const header = t("fingerprint.result.sampleHeader", {
          index: sample.index + 1,
          language: languageLabel(sample.language, t),
          count: sample.count,
          expected: sample.expected_count,
          duration: formatDuration(sample.duration_ms),
          stateNote,
        });
        const diagnostic = diagnostics.find(item => item.index === sample.index)
          ?? diagnostics.find(item => item.index === sample.index + 1)
          ?? null;
        return (
          <View
            key={sample.index}
            style={{ backgroundColor: colors.surface1, borderColor: colors.border, borderWidth: 1, borderRadius: 8, overflow: "hidden" }}
          >
            <Button
              theme={theme}
              accessibilityRole="button"
              accessibilityState={{ expanded: open }}
              aria-expanded={open}
              onPress={() => setExpanded(open ? null : sample.index)}
              style={{
                flexDirection: "row", alignItems: "center", gap: 8, padding: 12,
                minHeight: compact ? 44 : 36, borderRadius: 0,
              }}
            >
              <Icon name={open ? "ChevronDown" : "ChevronRight"} size={16} color={colors.foregroundMuted} />
              <Text style={{ flex: 1, color: colors.foreground, fontSize: base, fontVariant: ["tabular-nums"] }}>
                {header}
              </Text>
            </Button>
            {open && (
              <View style={{ paddingHorizontal: 12, paddingBottom: 12, gap: 8 }}>
                {sample.error && (
                  <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: small }}>
                    {t("fingerprint.result.errorLine", { error: sample.error })}
                  </Text>
                )}
                <SampleBlock theme={theme} label={t("fingerprint.result.promptLabel")} value={sample.prompt || "—"} />
                <SampleBlock
                  theme={theme}
                  label={t("fingerprint.result.parsedLabel")}
                  value={t("fingerprint.result.parsedValue", { values: sample.parsed.join(", "), count: sample.parsed.length })}
                />
                <SampleBlock theme={theme} label={t("fingerprint.result.rawLabel")} value={sample.raw_text || "—"} />
                <Text style={{ color: colors.foreground, fontSize: small }}>
                  {t("fingerprint.result.diagnosticLine", { text: diagnosticText(diagnostic, sample, t) })}
                </Text>
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}

export function FingerprintDisclaimer({ theme }: { theme: Theme }) {
  const { t } = useTranslation(messages);
  const { colors, fontSize } = theme;
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 6 }}>
      <Icon name="Info" size={14} color={colors.foregroundMuted} />
      <Text testID="fingerprint-disclaimer" style={{ flex: 1, color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 }}>
        {t("fingerprint.result.disclaimer")}
      </Text>
    </View>
  );
}

export function FingerprintResult({ theme, compact, record, header, showDisclaimer = true }: {
  theme: Theme;
  compact: boolean;
  record: DetectionRecord;
  header?: ReactNode;
  showDisclaimer?: boolean;
}) {
  return (
    <View style={{ gap: 12 }}>
      <VerdictBanner theme={theme} record={record} />
      {header}
      <CandidateTable
        theme={theme}
        compact={compact}
        analysis={record.analysis}
        claimedModel={record.verdict?.claimedEntry?.model ?? null}
      />
      {record.samples.length > 0 && <SampleDetails theme={theme} compact={compact} record={record} />}
      {showDisclaimer && <FingerprintDisclaimer theme={theme} />}
    </View>
  );
}
