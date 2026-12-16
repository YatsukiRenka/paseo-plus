import {
  useAgent,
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
import { useAgentProfiles } from "./use-agent-profiles";

const sourceLabels: Record<ProfileSource, string> = {
  default: "默认",
  manual: "手动选择",
  builtin: "内置选择器",
  none: "无",
};

function useActiveProfile(agentId: string) {
  const profileId = useAgent(agentId, (agent) => agent.metadata[METADATA_PROFILE_ID_KEY]);
  const savedName = useAgent(agentId, (agent) => agent.metadata[METADATA_PROFILE_NAME_KEY]);
  const savedSource = useAgent(agentId, (agent) => agent.metadata[METADATA_SOURCE_KEY]);
  const profiles = useAgentProfiles();
  const hasProfile = typeof profileId === "string" && profileId !== NONE_PROFILE_ID;
  const profile = hasProfile ? profiles.data?.find((candidate) => candidate.id === profileId) : undefined;
  const name = hasProfile
    ? profile?.name ?? (typeof savedName === "string" ? savedName : "无配置")
    : "无配置";
  const source: ProfileSource = hasProfile && (savedSource === "default" || savedSource === "manual" || savedSource === "builtin")
    ? savedSource : "none";
  return { name, source, profile, hasProfile };
}

function ActiveProfilePopoverContent({ theme, agentId }: PluginComposerPillPopoverProps) {
  const { name, source, profile, hasProfile } = useActiveProfile(agentId);
  return (
    <View style={{ padding: 16, gap: 8, backgroundColor: theme.colors.surface0 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "600" }}>{name}</Text>
      <Text style={{ color: theme.colors.foregroundMuted }}>
        {`来源：${sourceLabels[source]}`}
      </Text>
      {profile ? <Text style={{ color: theme.colors.foreground }}>{profileSummary(profile)}</Text>
        : hasProfile ? <Text style={{ color: theme.colors.foregroundMuted }}>配置文件已删除</Text> : null}
      <Text style={{ color: theme.colors.foregroundMuted }}>配置提示词仅在创建会话时生效。</Text>
    </View>
  );
}

function ActiveProfilePopover(props: PluginComposerPillPopoverProps) {
  return <ActiveProfilePopoverContent key={props.host.id} {...props} />;
}

function ActiveProfilePill({ agentId, openPopover }: PluginComposerPillItemProps) {
  const { name } = useActiveProfile(agentId);
  return (
    <ComposerPill
      icon="UserCog"
      label={name}
      title={`配置文件：${name}`}
      onPress={() => openPopover(ActiveProfilePopover)}
    />
  );
}

export function ComposerProfilePill(props: PluginComposerPillItemProps) {
  if (!props.layout.compact || !props.agentId) return null;
  return <ActiveProfilePill key={`${props.host.id}:${props.agentId}`} {...props} />;
}
