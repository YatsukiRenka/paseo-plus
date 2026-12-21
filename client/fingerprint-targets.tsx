import { useRpc, useSettings, useTranslation, type PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon, Modal, ProviderIcon, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useState, type ReactNode } from "react";
import { Text, View, type TextInputProps } from "react-native";
import type {
  ApiChoice,
  PaseoModelTarget,
  PresetSaveInput,
  PresetView,
  ProfileTarget,
  RunTargetInput,
  RunView,
  TargetSnapshot,
  TargetsResult,
} from "../shared/fingerprint-schema";
import { deleteFingerprintPresetRpc, saveFingerprintPresetRpc } from "../shared/fingerprint-rpc";
import { normalizeEndpoint, parseTargetKey, targetKey } from "../shared/fingerprint-target";
import { fingerprintSettings } from "../shared/settings";
import { Button } from "./agent-detail";
import { messages, type Translate } from "./translations";
import { errorMessage, targetKindLabel } from "./use-fingerprint";

type Theme = PluginScreenProps["theme"];

export interface ExternalDraft {
  baseUrl: string;
  model: string;
  api: ApiChoice;
  apiKey: string;
  claimedModel: string;
}

export type TargetSelection =
  | {
      kind: "paseo";
      key: string;
      provider: string;
      providerLabel: string;
      model: string;
      modelLabel: string;
      aliases: string[];
      thinkingOptions: { id: string; label: string; isDefault: boolean }[];
      lowThinkingId: string | null;
      providerStatus: PaseoModelTarget["providerStatus"];
      enabled: boolean;
    }
  | {
      kind: "profile";
      key: string;
      profileId: string;
      name: string;
      provider: string;
      model: string | null;
      resolvedModel: string | null;
      thinkingOptionId: string | null;
      error: string | null;
    }
  | { kind: "preset"; key: string; presetId: string; preset: PresetView }
  | {
      kind: "external";
      key: null;
      baseUrl: string;
      model: string;
      api: ApiChoice;
      apiKey: string;
      claimedModel: string;
    };

export type FingerprintTargetsState = {
  data?: TargetsResult;
  loading: boolean;
  error: Error | null;
  reload(): void;
  refresh(): void;
  retry(): void;
};

export function TextField({ theme, compact, style, onFocus, onBlur, ...props }: TextInputProps & { theme: Theme; compact?: boolean }) {
  const [focused, setFocused] = useState(false);
  const { colors, fontSize } = theme;
  return (
    <TextInput
      {...props}
      placeholderTextColor={colors.foregroundMuted}
      onFocus={event => { setFocused(true); onFocus?.(event); }}
      onBlur={event => { setFocused(false); onBlur?.(event); }}
      style={[{
        color: colors.foreground,
        fontSize: fontSize?.base ?? 14,
        backgroundColor: colors.surface1,
        borderColor: focused ? colors.accent : colors.border,
        borderWidth: focused ? 2 : 1,
        borderRadius: 8,
        paddingHorizontal: 10,
        paddingVertical: 8,
        minHeight: compact ? 44 : 36,
      }, style]}
    />
  );
}

export function paseoSelection(target: PaseoModelTarget): TargetSelection {
  return {
    kind: "paseo",
    key: target.key,
    provider: target.provider,
    providerLabel: target.providerLabel,
    model: target.model,
    modelLabel: target.modelLabel,
    aliases: target.aliases,
    thinkingOptions: target.thinkingOptions,
    lowThinkingId: target.lowThinkingId,
    providerStatus: target.providerStatus,
    enabled: target.enabled,
  };
}

export function profileSelection(target: ProfileTarget): TargetSelection {
  return {
    kind: "profile",
    key: target.key,
    profileId: target.profileId,
    name: target.name,
    provider: target.provider,
    model: target.model,
    resolvedModel: target.resolvedModel,
    thinkingOptionId: target.thinkingOptionId,
    error: target.error,
  };
}

export function presetSelection(preset: PresetView): TargetSelection {
  return { kind: "preset", key: preset.key, presetId: preset.id, preset };
}

export function externalSelection(draft: ExternalDraft): TargetSelection {
  return {
    kind: "external",
    key: null,
    baseUrl: draft.baseUrl,
    model: draft.model,
    api: draft.api,
    apiKey: draft.apiKey,
    claimedModel: draft.claimedModel,
  };
}

export function selectionFromRun(run: RunView | null | undefined, targets?: TargetsResult): TargetSelection | null {
  if (!run) return null;
  const snapshot = run.target;
  const parsed = parseTargetKey(snapshot.key);
  if (snapshot.kind === "paseo") {
    const found = targets?.models.find(model =>
      model.key === snapshot.key || (model.provider === snapshot.provider && model.model === snapshot.model));
    if (found) return paseoSelection(found);
    return {
      kind: "paseo",
      key: snapshot.key,
      provider: snapshot.provider ?? "",
      providerLabel: snapshot.provider ?? "",
      model: snapshot.model,
      modelLabel: snapshot.model,
      aliases: [],
      thinkingOptions: [],
      lowThinkingId: null,
      providerStatus: "ready",
      enabled: true,
    };
  }
  if (snapshot.kind === "profile") {
    const profileId = parsed?.kind === "profile" ? parsed.profileId : snapshot.key.replace(/^profile:/, "");
    const found = targets?.profiles.find(profile => profile.profileId === profileId || profile.key === snapshot.key);
    if (found) return profileSelection(found);
    return {
      kind: "profile",
      key: snapshot.key,
      profileId,
      name: snapshot.label,
      provider: snapshot.provider ?? "",
      model: snapshot.model,
      resolvedModel: snapshot.model,
      thinkingOptionId: null,
      error: null,
    };
  }
  if (snapshot.kind === "preset") {
    const presetId = parsed?.kind === "preset" ? parsed.presetId : snapshot.key.replace(/^preset:/, "");
    const found = targets?.presets.find(preset => preset.id === presetId || preset.key === snapshot.key);
    if (found) return presetSelection(found);
    return presetSelection({
      id: presetId,
      key: snapshot.key,
      name: snapshot.label,
      baseUrl: snapshot.endpoint ?? "",
      model: snapshot.model,
      api: snapshot.api ?? "auto",
      detectedApi: null,
      claimedModel: snapshot.claimedModel,
      effort: "",
      secret: { kind: "env", name: "" },
      updatedAt: "",
    });
  }
  return {
    kind: "external",
    key: null,
    baseUrl: snapshot.endpoint ?? "",
    model: snapshot.model,
    api: snapshot.api ?? "auto",
    apiKey: "",
    claimedModel: snapshot.claimedModel,
  };
}

export function selectionMatchesTarget(selection: TargetSelection, target: TargetSnapshot): boolean {
  if (selection.kind !== target.kind) return false;
  if (selection.kind === "external") {
    if (selection.model.trim() !== target.model) return false;
    try {
      return normalizeEndpoint(selection.baseUrl) === target.endpoint;
    } catch {
      return false;
    }
  }
  const parsed = parseTargetKey(target.key);
  if (selection.kind === "preset") {
    const keyMatches =
      selection.key === target.key ||
      (parsed?.kind === "preset" && selection.presetId === parsed.presetId);
    if (!keyMatches || selection.preset.model !== target.model) return false;
    try {
      return normalizeEndpoint(selection.preset.baseUrl) === target.endpoint;
    } catch {
      return false;
    }
  }
  if (selection.key === target.key) return true;
  if (selection.kind === "paseo") {
    return selection.provider === target.provider && selection.model === target.model;
  }
  if (selection.kind === "profile") {
    return parsed?.kind === "profile" && selection.profileId === parsed.profileId;
  }
  return false;
}

export function selectionIdentity(selection: TargetSelection | null): string {
  if (!selection) return "";
  if (selection.kind === "external") {
    return `external|${selection.baseUrl.trim()}|${selection.model.trim()}|${selection.api}`;
  }
  if (selection.kind === "preset") {
    return `preset|${selection.key}|${selection.preset.model}|${selection.preset.baseUrl}|${selection.preset.updatedAt}`;
  }
  return `${selection.kind}|${selection.key}`;
}

export function resolveSelection(
  selection: TargetSelection | null,
  targets?: TargetsResult,
): TargetSelection | null {
  if (!selection || selection.kind !== "preset" || !targets) return selection;
  const preset = targets.presets.find((item) => item.id === selection.preset.id);
  return preset ? presetSelection(preset) : selection;
}

export function selectionTitle(selection: TargetSelection, t: Translate): string {
  switch (selection.kind) {
    case "paseo":
      return `${selection.providerLabel} · ${selection.model}`;
    case "profile":
      return `${selection.name} · ${selection.resolvedModel ?? selection.model ?? t("fingerprint.targets.defaultModel")}`;
    case "preset":
      return `${selection.preset.name} · ${selection.preset.model}`;
    case "external":
      return `${selection.model.trim() || t("fingerprint.targets.untitledModel")} @ ${selection.baseUrl.trim() || t("fingerprint.targets.untitledAddress")}`;
  }
}

export function selectionKindLabel(selection: TargetSelection, t: Translate): string {
  return targetKindLabel(selection.kind, t);
}

export function selectionClaimedModel(selection: TargetSelection): string {
  switch (selection.kind) {
    case "paseo":
      return selection.model;
    case "profile":
      return selection.resolvedModel ?? selection.model ?? "";
    case "preset":
      return selection.preset.claimedModel || selection.preset.model;
    case "external":
      return selection.claimedModel.trim() || selection.model.trim();
  }
}

export function buildRunTargetInput(
  selection: TargetSelection,
  claimedModelOverride: string | undefined,
  t: Translate,
): { input: RunTargetInput } | { error: string } {
  const override = claimedModelOverride?.trim() ?? "";
  switch (selection.kind) {
    case "paseo": {
      if (!override) return { input: { kind: "paseo", provider: selection.provider, model: selection.model } };
      return { input: { kind: "paseo", provider: selection.provider, model: selection.model, claimedModel: override } };
    }
    case "profile": {
      if (!override) return { input: { kind: "profile", profileId: selection.profileId } };
      return { input: { kind: "profile", profileId: selection.profileId, claimedModel: override } };
    }
    case "preset":
      return { input: { kind: "preset", presetId: selection.presetId } };
    case "external": {
      const baseUrl = selection.baseUrl.trim();
      const model = selection.model.trim();
      const apiKey = selection.apiKey.trim();
      const claimedModel = selection.claimedModel.trim();
      if (!baseUrl) return { error: t("fingerprint.targets.apiUrlRequired") };
      if (!model) return { error: t("fingerprint.targets.modelRequired") };
      if (!apiKey) return { error: t("fingerprint.targets.apiKeyRequired") };
      return {
        input: {
          kind: "external",
          baseUrl,
          model,
          api: selection.api,
          apiKey,
          ...(claimedModel ? { claimedModel } : {}),
        },
      };
    }
  }
}

function presetApiLabel(preset: PresetView, t: Translate): string {
  if (preset.api !== "auto") return preset.api;
  if (preset.detectedApi) return preset.detectedApi;
  return t("fingerprint.targets.apiAuto");
}

function providerStatusLabel(status: PaseoModelTarget["providerStatus"], t: Translate): string {
  if (status === "ready") return t("fingerprint.targets.provider.ready");
  if (status === "loading") return t("fingerprint.targets.provider.loading");
  if (status === "error") return t("fingerprint.targets.provider.error");
  return t("fingerprint.targets.provider.unavailable");
}

function LabeledField({ theme, label, children }: { theme: Theme; label: string; children: ReactNode }) {
  const { colors, fontSize } = theme;
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: colors.foreground, fontSize: fontSize?.sm ?? 12, fontWeight: "600" }}>{label}</Text>
      {children}
    </View>
  );
}

export function ApiChoiceRow({ theme, compact, value, onChange, testPrefix }: {
  theme: Theme;
  compact: boolean;
  value: ApiChoice;
  onChange(value: ApiChoice): void;
  testPrefix: string;
}) {
  const { t } = useTranslation(messages);
  const { colors, fontSize } = theme;
  const apiOptions: { value: ApiChoice; label: string }[] = [
    { value: "auto", label: t("fingerprint.targets.apiAuto") },
    { value: "responses", label: "Responses" },
    { value: "chat_completions", label: "Chat" },
    { value: "messages", label: "Msg" },
    { value: "gemini", label: "Gemini" },
  ];
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
      {apiOptions.map(option => {
        const active = option.value === value;
        return (
          <Button
            key={option.value}
            theme={theme}
            testID={`${testPrefix}-${option.value}`}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(option.value)}
            style={{
              minHeight: compact ? 36 : 28,
              paddingHorizontal: 8,
              borderRadius: 8,
              justifyContent: "center",
              backgroundColor: active ? colors.accent : colors.surface2,
            }}
          >
            <Text style={{ color: active ? colors.accentForeground : colors.foreground, fontSize: fontSize?.sm ?? 12 }}>
              {option.label}
            </Text>
          </Button>
        );
      })}
    </View>
  );
}

function RowIconButton({ theme, compact, icon, label, onPress, color, testID }: {
  theme: Theme;
  compact: boolean;
  icon: string;
  label: string;
  onPress(): void;
  color?: string;
  testID?: string;
}) {
  return (
    <Button
      theme={theme}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        minWidth: compact ? 44 : 36,
        minHeight: compact ? 44 : 36,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 8,
      }}
    >
      <Icon name={icon} size={16} color={color ?? theme.colors.foregroundMuted} />
    </Button>
  );
}

function TargetRow({
  theme, compact, testID, title, subtitle, subtitleTone, selected, disabled, statusText, onPress, trailing, indent, rowLabel,
}: {
  theme: Theme;
  compact: boolean;
  testID: string;
  title: string;
  subtitle?: string;
  subtitleTone?: "muted" | "danger";
  selected: boolean;
  disabled?: boolean;
  statusText?: string;
  onPress(): void;
  trailing?: ReactNode;
  indent?: boolean;
  rowLabel: string;
}) {
  const { colors, fontSize } = theme;
  const minHeight = compact ? 44 : 36;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, borderBottomWidth: 1, borderColor: colors.border }}>
      <Button
        theme={theme}
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={rowLabel}
        accessibilityState={{ selected, disabled: !!disabled }}
        disabled={disabled}
        onPress={onPress}
        style={{
          flex: 1,
          minWidth: 0,
          minHeight,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 8,
          paddingLeft: indent ? 20 : 8,
          borderRadius: 8,
          backgroundColor: selected ? colors.surface2 : "transparent",
        }}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{
            color: disabled ? colors.foregroundMuted : colors.foreground,
            fontSize: fontSize?.base ?? 14,
            fontWeight: selected ? "600" : "400",
          }}>
            {title}
          </Text>
          {subtitle ? (
            <Text style={{
              color: subtitleTone === "danger" ? colors.statusDanger : colors.foregroundMuted,
              fontSize: fontSize?.sm ?? 12,
            }}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {statusText ? (
          <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 }}>{statusText}</Text>
        ) : null}
      </Button>
      {trailing}
    </View>
  );
}

interface TargetDescriptor {
  searchText: string;
  selection: TargetSelection;
  title: string;
  subtitle?: string;
  subtitleTone?: "muted" | "danger";
  favoriteTitle: string;
  disabled?: boolean;
  statusText?: string;
  provider?: string;
  providerLabel?: string;
  providerStatus?: PaseoModelTarget["providerStatus"];
  preset?: PresetView;
  profile?: ProfileTarget;
  model?: PaseoModelTarget;
}

function describeAll(targets: TargetsResult, t: Translate): TargetDescriptor[] {
  const items: TargetDescriptor[] = [];
  for (const model of targets.models) {
    items.push({
      searchText: `${model.providerLabel} ${model.provider} ${model.model} ${model.modelLabel} ${model.aliases.join(" ")}`,
      selection: paseoSelection(model),
      title: model.model,
      favoriteTitle: `${model.provider} / ${model.model}`,
      provider: model.provider,
      providerLabel: model.providerLabel,
      providerStatus: model.providerStatus,
      model,
    });
  }
  for (const profile of targets.profiles) {
    items.push({
      searchText: `${profile.name} ${profile.provider} ${profile.model ?? ""} ${profile.resolvedModel ?? ""} ${profile.profileId}`,
      selection: profileSelection(profile),
      title: profile.name,
      subtitle: profile.error ?? `${profile.provider} / ${profile.resolvedModel ?? profile.model ?? t("fingerprint.targets.defaultModel")}`,
      subtitleTone: profile.error ? "danger" : "muted",
      favoriteTitle: t("fingerprint.targets.favoriteProfile", { name: profile.name }),
      disabled: !!profile.error,
      profile,
    });
  }
  for (const preset of targets.presets) {
    items.push({
      searchText: `${preset.name} ${preset.baseUrl} ${preset.model} ${preset.api} ${preset.claimedModel} ${presetApiLabel(preset, t)}`,
      selection: presetSelection(preset),
      title: preset.name,
      subtitle: `${preset.model} · ${presetApiLabel(preset, t)}`,
      favoriteTitle: t("fingerprint.targets.favoritePreset", { name: preset.name }),
      preset,
    });
  }
  return items;
}

function PresetEditorModal({
  theme, compact, editing, dpapiCapable, onClose, onSaved,
}: {
  theme: Theme;
  compact: boolean;
  editing: PresetView | null;
  dpapiCapable: boolean;
  onClose(): void;
  onSaved(): void;
}) {
  const { t } = useTranslation(messages);
  const { colors, fontSize } = theme;
  const savePreset = useRpc(saveFingerprintPresetRpc);
  const [name, setName] = useState(editing?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(editing?.baseUrl ?? "");
  const [model, setModel] = useState(editing?.model ?? "");
  const [api, setApi] = useState<ApiChoice>(editing?.api ?? "auto");
  const [claimedModel, setClaimedModel] = useState(editing?.claimedModel ?? "");
  const [effort, setEffort] = useState(editing?.effort ?? "");
  const [keepSecret, setKeepSecret] = useState(!!editing);
  const [secretMode, setSecretMode] = useState<"env" | "dpapi">(
    editing?.secret.kind === "env" ? "env" : dpapiCapable ? "dpapi" : "env",
  );
  const [envName, setEnvName] = useState(editing?.secret.kind === "env" ? editing.secret.name : "OPENAI_API_KEY");
  const [apiKey, setApiKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const buttonHeight = compact ? 44 : 36;
  const base = { color: colors.foreground, fontSize: fontSize?.base ?? 14 };
  const caption = { color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 };

  async function submit() {
    if (saving) return;
    if (!name.trim()) { setError(t("fingerprint.targets.presetNameRequired")); return; }
    if (!baseUrl.trim()) { setError(t("fingerprint.targets.apiUrlRequired")); return; }
    if (!model.trim()) { setError(t("fingerprint.targets.modelRequired")); return; }
    const useKeep = !!editing && keepSecret;
    let secret: PresetSaveInput["secret"];
    if (useKeep) {
      secret = { kind: "keep" };
    } else if (secretMode === "env") {
      const env = envName.trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(env)) { setError(t("fingerprint.targets.envInvalid")); return; }
      secret = { kind: "env", name: env };
    } else {
      if (!dpapiCapable) { setError(t("fingerprint.targets.dpapiUnsupported")); return; }
      const key = apiKey.trim();
      if (!key) { setError(t("fingerprint.targets.apiKeyRequired")); return; }
      secret = { kind: "dpapi", apiKey: key };
    }
    const input: PresetSaveInput = {
      ...(editing ? { id: editing.id } : {}),
      name: name.trim(),
      baseUrl: baseUrl.trim(),
      model: model.trim(),
      api,
      ...(claimedModel.trim() ? { claimedModel: claimedModel.trim() } : {}),
      ...(effort.trim() ? { effort: effort.trim() } : {}),
      secret,
    };
    setSaving(true);
    setError(null);
    try {
      await savePreset(input);
      setApiKey("");
      onSaved();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setSaving(false);
    }
  }

  const secretOption = (mode: "env" | "dpapi", label: string) => {
    const active = secretMode === mode;
    return (
      <Button
        key={mode}
        theme={theme}
        testID={`fingerprint-preset-secret-${mode}`}
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        onPress={() => setSecretMode(mode)}
        style={{
          minHeight: buttonHeight,
          paddingHorizontal: 10,
          borderRadius: 8,
          justifyContent: "center",
          backgroundColor: active ? colors.accent : colors.surface2,
        }}
      >
        <Text style={{ color: active ? colors.accentForeground : colors.foreground, fontSize: fontSize?.sm ?? 12 }}>
          {label}
        </Text>
      </Button>
    );
  };

  return (
    <Modal title={editing ? t("fingerprint.targets.presetEditTitle") : t("fingerprint.targets.presetNewTitle")} open onOpenChange={open => { if (!open) onClose(); }}>
      <Modal.Content contentContainerStyle={{ padding: compact ? 12 : 16, gap: compact ? 8 : 12 }} style={{ flexShrink: 1, minHeight: 0 }}>
        <ScrollView style={{ flexShrink: 1, minHeight: 0 }} contentContainerStyle={{ gap: compact ? 8 : 12 }} keyboardShouldPersistTaps="handled">
          <LabeledField theme={theme} label={t("fingerprint.targets.presetNameLabel")}>
            <TextField theme={theme} compact={compact} testID="fingerprint-preset-name" accessibilityLabel={t("fingerprint.targets.presetNameAria")} value={name}
              onChangeText={setName} maxLength={80} placeholder={t("fingerprint.targets.presetNamePlaceholder")} />
          </LabeledField>
          <LabeledField theme={theme} label={t("fingerprint.targets.baseUrlLabel")}>
            <TextField theme={theme} compact={compact} testID="fingerprint-preset-base-url" accessibilityLabel={t("fingerprint.targets.baseUrlAria")} value={baseUrl}
              onChangeText={setBaseUrl} maxLength={2048} placeholder="https://api.openai.com/v1" autoCapitalize="none" autoCorrect={false} />
          </LabeledField>
          <LabeledField theme={theme} label={t("fingerprint.targets.modelIdLabel")}>
            <TextField theme={theme} compact={compact} testID="fingerprint-preset-model" accessibilityLabel={t("fingerprint.targets.modelIdAria")} value={model}
              onChangeText={setModel} maxLength={256} placeholder="gpt-4o" autoCapitalize="none" autoCorrect={false} />
          </LabeledField>
          <LabeledField theme={theme} label={t("fingerprint.targets.apiProtocol")}>
            <ApiChoiceRow theme={theme} compact={compact} value={api} onChange={setApi} testPrefix="fingerprint-preset-api" />
            {editing?.detectedApi ? (
              <Text style={caption}>{t("fingerprint.targets.detectedApi", { api: editing.detectedApi })}</Text>
            ) : null}
          </LabeledField>
          <LabeledField theme={theme} label={t("fingerprint.targets.claimedOptional")}>
            <TextField theme={theme} compact={compact} testID="fingerprint-preset-claimed" accessibilityLabel={t("fingerprint.targets.claimedAria")} value={claimedModel}
              onChangeText={setClaimedModel} maxLength={512} placeholder={t("fingerprint.targets.claimedPlaceholderId")} autoCapitalize="none" autoCorrect={false} />
          </LabeledField>
          <LabeledField theme={theme} label={t("fingerprint.targets.effortOptional")}>
            <TextField theme={theme} compact={compact} testID="fingerprint-preset-effort" accessibilityLabel={t("fingerprint.targets.effortAria")} value={effort}
              onChangeText={setEffort} maxLength={32} placeholder={t("fingerprint.targets.effortPlaceholder")} autoCapitalize="none" autoCorrect={false} />
          </LabeledField>
          <LabeledField theme={theme} label={t("fingerprint.targets.secretMethod")}>
            <View style={{ gap: 8 }}>
              {editing && (
                <Button
                  theme={theme}
                  testID="fingerprint-preset-keep-secret"
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: keepSecret }}
                  onPress={() => setKeepSecret(value => !value)}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    minHeight: buttonHeight,
                    paddingHorizontal: 10,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: colors.border,
                  }}
                >
                  <Icon name={keepSecret ? "Check" : "Square"} size={16} color={keepSecret ? colors.statusSuccess : colors.foregroundMuted} />
                  <Text style={base}>{t("fingerprint.targets.keepSecret")}</Text>
                </Button>
              )}
              {!editing || !keepSecret ? (
                <>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    {secretOption("env", t("fingerprint.targets.secretEnv"))}
                    {dpapiCapable && secretOption("dpapi", t("fingerprint.targets.secretDpapi"))}
                  </View>
                  {!dpapiCapable && (
                    <Text style={caption}>{t("fingerprint.targets.dpapiUnsupported")}</Text>
                  )}
                  {secretMode === "env" ? (
                    <LabeledField theme={theme} label={t("fingerprint.targets.envNameLabel")}>
                      <TextField theme={theme} compact={compact} testID="fingerprint-preset-env-name" accessibilityLabel={t("fingerprint.targets.envNameAria")} value={envName}
                        onChangeText={setEnvName} maxLength={128} placeholder="OPENAI_API_KEY" autoCapitalize="characters" autoCorrect={false} />
                    </LabeledField>
                  ) : (
                    <LabeledField theme={theme} label={t("fingerprint.targets.apiKey")}>
                      <TextField theme={theme} compact={compact} testID="fingerprint-preset-api-key" accessibilityLabel={t("fingerprint.targets.apiKey")} value={apiKey}
                        onChangeText={setApiKey} secureTextEntry={true} maxLength={4096} placeholder={t("fingerprint.targets.apiKeyPlaceholder")}
                        autoCapitalize="none" autoCorrect={false} />
                    </LabeledField>
                  )}
                </>
              ) : null}
            </View>
          </LabeledField>
          {error ? (
            <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: fontSize?.sm ?? 12 }}>{error}</Text>
          ) : null}
        </ScrollView>
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
          <Button
            theme={theme}
            onPress={onClose}
            style={{
              minHeight: buttonHeight, paddingHorizontal: 14, justifyContent: "center", borderRadius: 8,
              backgroundColor: colors.surface2,
            }}
          >
            <Text style={base}>{t("common.cancel")}</Text>
          </Button>
          <Button
            theme={theme}
            testID="fingerprint-preset-save"
            disabled={saving}
            onPress={() => { void submit(); }}
            style={{
              minHeight: buttonHeight, paddingHorizontal: 14, justifyContent: "center", borderRadius: 8,
              backgroundColor: colors.accent,
            }}
          >
            <Text style={[base, { color: colors.accentForeground }]}>{saving ? t("fingerprint.targets.saving") : t("fingerprint.targets.save")}</Text>
          </Button>
        </View>
      </Modal.Content>
    </Modal>
  );
}

export function FingerprintTargets({
  theme, compact, hostId, targets, selectionKey, selection, onSelect, external, onExternalToggle, onExternalChange,
}: {
  theme: Theme;
  compact: boolean;
  hostId: string;
  targets: FingerprintTargetsState;
  selectionKey: string | null;
  selection: TargetSelection | null;
  onSelect(selection: TargetSelection): void;
  external: { draft: ExternalDraft; active: boolean; expanded: boolean };
  onExternalToggle(): void;
  onExternalChange(patch: Partial<ExternalDraft>): void;
}) {
  const { t } = useTranslation(messages);
  const { colors, fontSize } = theme;
  const base = fontSize?.base ?? 14;
  const small = fontSize?.sm ?? 12;
  const settings = useSettings(fingerprintSettings);
  const deletePreset = useRpc(deleteFingerprintPresetRpc);
  const [query, setQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [open, setOpen] = useState(!compact);
  const [presetEditor, setPresetEditor] = useState<{ editing: PresetView | null } | null>(null);
  const [presetError, setPresetError] = useState<string | null>(null);
  const data = targets.data;
  const favorites = settings.status === "ready" ? settings.values.favorites : [];

  async function toggleFavorite(key: string) {
    if (settings.status !== "ready") return;
    const current = settings.values.favorites;
    const next = current.includes(key) ? current.filter(item => item !== key) : [...current, key];
    await settings.save({ ...settings.values, favorites: next }, settings.revision);
  }

  async function removePreset(id: string) {
    setPresetError(null);
    try {
      await deletePreset({ id });
      targets.reload();
    } catch (error) {
      setPresetError(errorMessage(error));
    }
  }

  const minHeight = compact ? 44 : 36;
  const groupTitle = { color: colors.foregroundMuted, fontSize: small, fontWeight: "600" as const };
  const all = data ? describeAll(data, t) : [];
  const searching = query.trim().length > 0;
  const filtered = searching ? (() => {
    const lower = query.trim().toLowerCase();
    return all.filter(item => item.searchText.toLowerCase().includes(lower));
  })() : all;
  const favoriteItems: TargetDescriptor[] = [];
  for (const key of favorites) {
    const item = filtered.find(candidate => selectionKeyFor(candidate.selection) === key);
    if (item) favoriteItems.push({ ...item, title: item.favoriteTitle, subtitle: undefined, subtitleTone: "muted" });
  }
  const providerOrder: string[] = [];
  const providerModels = new Map<string, { label: string; status: PaseoModelTarget["providerStatus"]; models: TargetDescriptor[] }>();
  for (const item of filtered) {
    if (item.model) {
      const provider = item.model.provider;
      if (!providerModels.has(provider)) {
        providerOrder.push(provider);
        providerModels.set(provider, { label: item.model.providerLabel, status: item.model.providerStatus, models: [] });
      }
      providerModels.get(provider)?.models.push(item);
    }
  }
  const profileItems = filtered.filter(item => item.profile);
  const presetItems = filtered.filter(item => item.preset);
  const hasVisible = favoriteItems.length > 0 || providerModels.size > 0 || profileItems.length > 0 || presetItems.length > 0;

  const starTrailing = (item: TargetDescriptor, disabled = false, favoriteRow = false) => {
    if (item.disabled || disabled) return null;
    const key = selectionKeyFor(item.selection);
    if (!key || settings.status !== "ready") return null;
    const favorited = favorites.includes(key);
    return (
      <RowIconButton
        theme={theme}
        compact={compact}
        testID={favoriteRow ? `fingerprint-favorite-row-star-${key}` : `fingerprint-favorite-${key}`}
        icon={favorited ? "Star" : "StarOff"}
        color={favorited ? colors.accent : colors.foregroundMuted}
        label={favorited
          ? t("fingerprint.targets.favoriteRemove", { title: item.title })
          : t("fingerprint.targets.favoriteAdd", { title: item.title })}
        onPress={() => { void toggleFavorite(key); }}
      />
    );
  };

  const renderTarget = (item: TargetDescriptor, options: { favoriteRow?: boolean; indent?: boolean } = {}) => {
    const key = selectionKeyFor(item.selection);
    const selected = !!key && selectionKey === key;
    const testID = options.favoriteRow
      ? `fingerprint-favorite-target-${key ?? "external"}`
      : `fingerprint-target-${key ?? "external"}`;
    const disabled = !!item.disabled || (item.model ? item.model.providerStatus !== "ready" || !item.model.enabled : false);
    const statusText = item.model
      ? (item.model.providerStatus !== "ready"
          ? providerStatusLabel(item.model.providerStatus, t)
          : !item.model.enabled ? t("fingerprint.targets.provider.unavailable") : undefined)
      : undefined;
    const trailing = options.favoriteRow ? starTrailing(item, disabled, true) : item.preset ? (
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        {starTrailing(item, disabled)}
        <RowIconButton theme={theme} compact={compact} testID={`fingerprint-preset-edit-${item.preset.id}`} icon="Pencil"
          label={t("fingerprint.targets.editPresetAria", { name: item.preset.name })} onPress={() => setPresetEditor({ editing: item.preset ?? null })} />
        <RowIconButton theme={theme} compact={compact} testID={`fingerprint-preset-delete-${item.preset.id}`} icon="Trash2"
          color={colors.statusDanger} label={t("fingerprint.targets.deletePresetAria", { name: item.preset.name })} onPress={() => { void removePreset(item.preset?.id ?? ""); }} />
      </View>
    ) : starTrailing(item, disabled);
    return (
      <TargetRow
        key={`${item.selection.kind}-${key ?? item.title}-${options.favoriteRow ? "fav" : "row"}`}
        theme={theme}
        compact={compact}
        testID={testID}
        title={item.title}
        subtitle={item.subtitle}
        subtitleTone={item.subtitleTone}
        selected={selected}
        disabled={disabled}
        statusText={statusText}
        indent={options.indent}
        rowLabel={statusText
          ? t("fingerprint.targets.rowLabelWithStatus", { title: item.title, status: statusText })
          : t("fingerprint.targets.rowLabel", { title: item.title })}
        onPress={() => {
          if (!disabled) {
            onSelect(item.selection);
            if (compact) setOpen(false);
          }
        }}
        trailing={trailing}
      />
    );
  };

  function selectionKeyFor(selection: TargetSelection): string | null {
    if (selection.kind === "paseo") return targetKey({ kind: "paseo", provider: selection.provider, model: selection.model });
    if (selection.kind === "profile") return targetKey({ kind: "profile", profileId: selection.profileId });
    if (selection.kind === "preset") return selection.preset.key;
    return null;
  }

  const searchBox = (
    <View style={{
      flex: 1,
      minWidth: 0,
      minHeight,
      paddingHorizontal: 12,
      gap: 8,
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.surface1,
      borderRadius: 8,
      borderWidth: searchFocused ? 2 : 1,
      borderColor: searchFocused ? colors.accent : colors.border,
    }}>
      <Icon name="Search" size={16} color={colors.foregroundMuted} />
      <TextInput
        testID="fingerprint-target-search"
        accessibilityLabel={t("fingerprint.targets.searchAria")}
        placeholder={t("fingerprint.targets.searchPlaceholder")}
        placeholderTextColor={colors.foregroundMuted}
        value={query}
        onChangeText={setQuery}
        onFocus={() => setSearchFocused(true)}
        onBlur={() => setSearchFocused(false)}
        style={{ flex: 1, minWidth: 0, padding: 0, color: colors.foreground, fontSize: base }}
      />
    </View>
  );

  const refreshButton = (
    <Button
      theme={theme}
      testID="fingerprint-target-refresh"
      accessibilityRole="button"
      accessibilityLabel={t("fingerprint.targets.refreshAria")}
      disabled={targets.loading}
      onPress={() => targets.refresh()}
      style={{
        flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4,
        minHeight, paddingHorizontal: 10, borderRadius: 8, backgroundColor: colors.surface2,
        borderWidth: 1, borderColor: colors.border,
      }}
    >
      <Icon name="RefreshCw" size={14} color={colors.foreground} />
      <Text style={{ color: colors.foreground, fontSize: small }}>{t("fingerprint.targets.refresh")}</Text>
    </Button>
  );

  const panelContent = (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        {searchBox}
        {refreshButton}
      </View>
      {settings.status === "ready" && settings.saveError ? (
        <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: small }}>
          {t("fingerprint.targets.favoritesSaveFailed", { error: settings.saveError })}
        </Text>
      ) : null}
      {targets.error && data ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text accessibilityRole="alert" style={{ flex: 1, color: colors.statusDanger, fontSize: small }}>
            {t("fingerprint.targets.loadFailed", { error: errorMessage(targets.error) })}
          </Text>
          <Button theme={theme} onPress={() => targets.retry()}
            style={{ minHeight: 32, paddingHorizontal: 10, justifyContent: "center", borderRadius: 8, backgroundColor: colors.surface2 }}>
            <Text style={{ color: colors.foreground, fontSize: small }}>{t("common.retry")}</Text>
          </Button>
        </View>
      ) : null}
      {!data && targets.loading ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: base }}>{t("fingerprint.targets.loadingTargets")}</Text>
      ) : null}
      {!data && targets.error ? (
        <View style={{ gap: 8 }}>
          <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: base }}>
            {t("fingerprint.targets.loadFailed", { error: errorMessage(targets.error) })}
          </Text>
          <Button theme={theme} onPress={() => targets.retry()}
            style={{ alignSelf: "flex-start", minHeight, paddingHorizontal: 12, justifyContent: "center", borderRadius: 8, backgroundColor: colors.surface2 }}>
            <Text style={{ color: colors.foreground, fontSize: base }}>{t("common.retry")}</Text>
          </Button>
        </View>
      ) : null}
      {data && searching && !hasVisible ? (
        <View style={{ alignItems: "center", paddingVertical: 16, gap: 8 }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: base }}>{t("fingerprint.targets.noMatches")}</Text>
          <Button theme={theme} onPress={() => setQuery("")}
            style={{ minHeight, paddingHorizontal: 12, justifyContent: "center", borderRadius: 8, backgroundColor: colors.surface2 }}>
            <Text style={{ color: colors.foreground, fontSize: base }}>{t("fingerprint.targets.clearFilter")}</Text>
          </Button>
        </View>
      ) : null}
      {data && (!searching || hasVisible) ? (
        <View style={{ gap: 12 }}>
          {favoriteItems.length > 0 && (
            <View style={{ gap: 2 }}>
              <View style={{ paddingHorizontal: 8, paddingVertical: 4 }}>
                <Text style={groupTitle}>{t("fingerprint.targets.favoritesGroup", { count: favoriteItems.length })}</Text>
              </View>
              {favoriteItems.map(item => renderTarget(item, { favoriteRow: true }))}
            </View>
          )}
          {providerOrder.length > 0 && (
            <View style={{ gap: 2 }}>
              <View style={{ paddingHorizontal: 8, paddingVertical: 4 }}>
                <Text style={groupTitle}>{t("fingerprint.targets.paseoModels")}</Text>
              </View>
              {providerOrder.map(provider => {
                const group = providerModels.get(provider);
                if (!group) return null;
                const disabledProvider = group.status !== "ready";
                const statusLabel = providerStatusLabel(group.status, t);
                return (
                  <View key={provider} style={{ gap: 2 }}>
                    <View style={{
                      flexDirection: "row", alignItems: "center", gap: 6, minHeight: 28,
                      paddingHorizontal: 8, backgroundColor: colors.surface2, borderRadius: 8,
                    }}>
                      <ProviderIcon provider={provider} hostId={hostId} size={16} color={colors.foreground} />
                      <Text style={{ color: colors.foreground, fontSize: base, fontWeight: "600" }}>{group.label}</Text>
                      <Text style={{
                        color: group.status === "ready" ? colors.statusSuccess
                          : group.status === "loading" ? colors.foregroundMuted : colors.statusDanger,
                        fontSize: small,
                      }}>
                        {disabledProvider
                          ? t("fingerprint.targets.providerStatusDisabled", { status: statusLabel })
                          : t("fingerprint.targets.providerStatus", { status: statusLabel })}
                      </Text>
                    </View>
                    {group.models.map(item => renderTarget(item, { indent: true }))}
                  </View>
                );
              })}
            </View>
          )}
          {profileItems.length > 0 && (
            <View style={{ gap: 2 }}>
              <View style={{ paddingHorizontal: 8, paddingVertical: 4 }}>
                <Text style={groupTitle}>{t("fingerprint.targets.profilesGroup")}</Text>
              </View>
              {profileItems.map(item => renderTarget(item))}
            </View>
          )}
          <View style={{ gap: 2 }}>
            <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 8, paddingVertical: 4, gap: 8 }}>
              <Text style={[groupTitle, { flex: 1 }]}>{t("fingerprint.targets.presetsGroup")}</Text>
              <Button
                theme={theme}
                testID="fingerprint-preset-new"
                accessibilityRole="button"
                accessibilityLabel={t("fingerprint.targets.newPresetAria")}
                onPress={() => { setPresetError(null); setPresetEditor({ editing: null }); }}
                style={{
                  flexDirection: "row", alignItems: "center", gap: 4, minHeight: compact ? 36 : 28,
                  paddingHorizontal: 8, borderRadius: 8, backgroundColor: colors.surface2,
                }}
              >
                <Icon name="Plus" size={14} color={colors.foreground} />
                <Text style={{ color: colors.foreground, fontSize: small }}>{t("fingerprint.targets.newPreset")}</Text>
              </Button>
            </View>
            {presetError ? (
              <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: small, paddingHorizontal: 8 }}>
                {t("fingerprint.targets.presetError", { error: presetError })}
              </Text>
            ) : null}
            {presetItems.map(item => renderTarget(item))}
          </View>
        </View>
      ) : null}
      <View style={{ borderTopWidth: 1, borderColor: colors.border, paddingTop: 8, gap: 8 }}>
        <Button
          theme={theme}
          testID="fingerprint-external-toggle"
          accessibilityRole="button"
          accessibilityState={{ expanded: external.expanded }}
          aria-expanded={external.expanded}
          onPress={onExternalToggle}
          style={{
            flexDirection: "row", alignItems: "center", gap: 8, minHeight,
            paddingHorizontal: 8, borderRadius: 8,
          }}
        >
          <Icon name={external.expanded ? "ChevronDown" : "ChevronRight"} size={16} color={colors.foregroundMuted} />
          <Text style={{ flex: 1, color: colors.foreground, fontSize: base, fontWeight: "600" }}>
            {t("fingerprint.targets.externalToggle")}
          </Text>
        </Button>
        {external.expanded ? (
          <View style={{ gap: 10 }}>
            <LabeledField theme={theme} label={t("fingerprint.targets.baseUrl")}>
              <TextField
                theme={theme}
                compact={compact}
                testID="fingerprint-external-base-url"
                accessibilityLabel={t("fingerprint.targets.baseUrl")}
                value={external.draft.baseUrl}
                onChangeText={text => onExternalChange({ baseUrl: text })}
                placeholder="https://api.openai.com/v1"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </LabeledField>
            <LabeledField theme={theme} label={t("fingerprint.targets.modelIdAria")}>
              <TextField
                theme={theme}
                compact={compact}
                testID="fingerprint-external-model"
                accessibilityLabel={t("fingerprint.targets.externalModelAria")}
                value={external.draft.model}
                onChangeText={text => onExternalChange({ model: text })}
                placeholder="gpt-4o"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </LabeledField>
            <LabeledField theme={theme} label={t("fingerprint.targets.apiProtocol")}>
              <ApiChoiceRow
                theme={theme}
                compact={compact}
                value={external.draft.api}
                onChange={api => onExternalChange({ api })}
                testPrefix="fingerprint-external-api"
              />
            </LabeledField>
            <LabeledField theme={theme} label={t("fingerprint.targets.apiKey")}>
              <TextField
                theme={theme}
                compact={compact}
                testID="fingerprint-external-api-key"
                accessibilityLabel={t("fingerprint.targets.apiKey")}
                value={external.draft.apiKey}
                onChangeText={text => onExternalChange({ apiKey: text })}
                secureTextEntry={true}
                placeholder={t("fingerprint.targets.externalApiKeyPlaceholder")}
                autoCapitalize="none"
                autoCorrect={false}
              />
            </LabeledField>
            <LabeledField theme={theme} label={t("fingerprint.targets.claimedOptional")}>
              <TextField
                theme={theme}
                compact={compact}
                testID="fingerprint-external-claimed"
                accessibilityLabel={t("fingerprint.targets.externalClaimedAria")}
                value={external.draft.claimedModel}
                onChangeText={text => onExternalChange({ claimedModel: text })}
                placeholder={t("fingerprint.targets.claimedPlaceholderId")}
                autoCapitalize="none"
                autoCorrect={false}
              />
            </LabeledField>
          </View>
        ) : null}
      </View>
    </View>
  );

  const currentBar = compact ? (
    <View style={{
      backgroundColor: colors.surface1, borderColor: colors.border, borderWidth: 1, borderRadius: 12,
      padding: 12, flexDirection: "row", alignItems: "center", gap: 8,
    }}>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ color: colors.foreground, fontSize: base, fontWeight: "600" }}>
          {t("fingerprint.targets.currentTarget", { title: selection ? selectionTitle(selection, t) : t("fingerprint.targets.noSelection") })}
        </Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: small }}>
          {selection ? selectionKindLabel(selection, t) : t("fingerprint.targets.noTargetSelected")}
        </Text>
      </View>
      <Button
        theme={theme}
        testID="fingerprint-target-toggle"
        accessibilityRole="button"
        accessibilityLabel={t("fingerprint.targets.changeTargetAria")}
        onPress={() => setOpen(value => !value)}
        style={{
          minHeight: 44, paddingHorizontal: 12, justifyContent: "center", borderRadius: 8,
          backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.border,
        }}
      >
        <Text style={{ color: colors.foreground, fontSize: base }}>{t("fingerprint.targets.changeTarget")}</Text>
      </Button>
    </View>
  ) : null;

  return (
    <View style={{ gap: 12 }}>
      {currentBar}
      {(!compact || open) ? (
        compact ? (
          <View style={{
            backgroundColor: colors.surface1, borderColor: colors.border, borderWidth: 1, borderRadius: 12, padding: 12,
          }}>
            {panelContent}
          </View>
        ) : panelContent
      ) : null}
      {presetEditor ? (
        <PresetEditorModal
          theme={theme}
          compact={compact}
          editing={presetEditor.editing}
          dpapiCapable={data?.capabilities.dpapi ?? false}
          onClose={() => setPresetEditor(null)}
          onSaved={() => {
            setPresetEditor(null);
            targets.reload();
          }}
        />
      ) : null}
    </View>
  );
}
