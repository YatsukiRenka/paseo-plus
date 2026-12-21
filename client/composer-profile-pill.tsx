import {
  useAgent, useTranslation,
  type PluginComposerPillItemProps,
  type PluginComposerPillPopoverProps,
} from "@getpaseo/plugin/client";
import { ComposerPill } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import {
  METADATA_PROFILE_ID_KEY,
  METADATA_PROFILE_NAME_KEY,
  METADATA_SOURCE_KEY,
  NONE_PROFILE_ID,
  profileSummary,
  type ProfileSource,
} from "../shared/auto-profile";
import { messages } from "./translations";
import { useAgentProfiles } from "./use-agent-profiles";

const sourceKeys: Record<ProfileSource, "composerProfile.source.default" | "composerProfile.source.manual" | "composerProfile.source.builtin" | "composerProfile.source.none"> = {
  default: "composerProfile.source.default",
  manual: "composerProfile.source.manual",
  builtin: "composerProfile.source.builtin",
  none: "composerProfile.source.none",
};

function useActiveProfile(agentId: string) {
  const { t } = useTranslation(messages);
  const profileId = useAgent(agentId, (agent) => agent.metadata[METADATA_PROFILE_ID_KEY]);
  const savedName = useAgent(agentId, (agent) => agent.metadata[METADATA_PROFILE_NAME_KEY]);
  const savedSource = useAgent(agentId, (agent) => agent.metadata[METADATA_SOURCE_KEY]);
  const profiles = useAgentProfiles();
  const hasProfile = typeof profileId === "string" && profileId !== NONE_PROFILE_ID;
  const profile = hasProfile ? profiles.data?.find((candidate) => candidate.id === profileId) : undefined;
  const name = hasProfile
    ? profile?.name ?? (typeof savedName === "string" ? savedName : t("common.noProfile"))
    : t("common.noProfile");
  const source: ProfileSource = hasProfile && (savedSource === "default" || savedSource === "manual" || savedSource === "builtin")
    ? savedSource : "none";
  return { t, name, source, profile, hasProfile };
}

function ActiveProfilePopoverContent({ theme, agentId }: PluginComposerPillPopoverProps) {
  const { t, name, source, profile, hasProfile } = useActiveProfile(agentId);
  return (
    <View style={{ padding: 16, gap: 8, backgroundColor: theme.colors.surface0 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "600" }}>{name}</Text>
      <Text style={{ color: theme.colors.foregroundMuted }}>
        {t("composerProfile.sourceLabel", { source: t(sourceKeys[source]) })}
      </Text>
      {profile ? <Text style={{ color: theme.colors.foreground }}>{profileSummary(profile)}</Text>
        : hasProfile ? <Text style={{ color: theme.colors.foregroundMuted }}>{t("common.profileDeleted")}</Text> : null}
      <Text style={{ color: theme.colors.foregroundMuted }}>{t("composerProfile.promptNote")}</Text>
    </View>
  );
}

function ActiveProfilePopover(props: PluginComposerPillPopoverProps) {
  return <ActiveProfilePopoverContent key={props.host.id} {...props} />;
}

function ActiveProfilePill({ agentId, openPopover }: PluginComposerPillItemProps) {
  const { t, name } = useActiveProfile(agentId);
  return (
    <ComposerPill
      icon="UserCog"
      label={name}
      title={t("composerProfile.titleWithMessage", { message: name })}
      onPress={() => openPopover(ActiveProfilePopover)}
    />
  );
}

export function ComposerProfilePill(props: PluginComposerPillItemProps) {
  if (!props.layout.compact || !props.agentId) return null;
  return <ActiveProfilePill key={`${props.host.id}:${props.agentId}`} {...props} />;
}
