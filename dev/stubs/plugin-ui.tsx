import { icons } from 'lucide-react';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { IconProps, SidebarRowProps, PluginProviderIconProps, SettingsSectionProps,
  SettingsSwitchProps } from '@getpaseo/plugin/client/ui';
import { theme } from '../fixtures';
export { FlatList, ScrollView, TextInput } from 'react-native';

const { colors, fontSize } = theme;
export function Icon({ name, icon, size = 16, color = colors.foreground }: IconProps) {
  const value = name ?? icon;
  const Glyph = typeof value === 'string' ? icons[value as keyof typeof icons] : value;
  if (typeof Glyph === 'object' && 'svg' in Glyph) throw new Error('预览仅支持图标名称或组件');
  return <Glyph size={size} color={color} />;
}
export function ProviderIcon({ provider, size, color }: PluginProviderIconProps) {
  return <Icon name={provider === 'claude' ? 'Asterisk' : 'Terminal'} size={size} color={color} />;
}
export function SettingsSection({ title, info, trailing, children, testID }: SettingsSectionProps) {
  return <View testID={testID} style={{ gap: 8, padding: 16 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text style={{ color: colors.foreground, fontSize: fontSize?.lg ?? 18, fontWeight: '600' }}>{title}</Text>
      {trailing}
    </View>
    {info ? <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 }}>{info}</Text> : null}
    {children}
  </View>;
}

export function SettingsCard({ children, testID }: { children: ReactNode; testID?: string }) {
  return <View testID={testID} style={{ backgroundColor: colors.surface1, borderWidth: 1,
    borderColor: colors.border, borderRadius: 12, overflow: 'hidden' }}>{children}</View>;
}

export function SettingsSwitch({ label, hint, error, value, onValueChange, disabled, testID }: SettingsSwitchProps) {
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12,
    borderBottomWidth: 1, borderColor: colors.border }}>
    <View style={{ flex: 1, gap: 4 }}>
      <Text style={{ color: colors.foreground, fontSize: fontSize?.base ?? 14 }}>{label}</Text>
      {hint ? <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 }}>{hint}</Text> : null}
      {error ? <Text style={{ color: colors.statusDanger, fontSize: fontSize?.sm ?? 12 }}>{error}</Text> : null}
    </View>
    <Pressable testID={testID} accessibilityRole="switch" accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }} aria-checked={value} disabled={disabled}
      onPress={() => onValueChange(!value)}
      style={{ width: 44, height: 24, borderRadius: 12, padding: 3, flexShrink: 0,
        alignItems: value ? 'flex-end' : 'flex-start', justifyContent: 'center',
        backgroundColor: value ? colors.accent : colors.surface2, opacity: disabled ? 0.5 : 1 }}>
      <View style={{ width: 18, height: 18, borderRadius: 9,
        backgroundColor: value ? colors.accentForeground : colors.foregroundMuted }} />
    </Pressable>
  </View>;
}

export function SidebarRow({ icon, label, active, onPress, trailing }: SidebarRowProps) {
  return <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12,
    borderRadius: 8, backgroundColor: active ? colors.surface2 : colors.surface1 }}>
    <Pressable accessibilityRole="button" onPress={onPress}
      style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, height: 40 }}>
      {icon && <Icon icon={icon} />}
      <Text style={{ color: colors.foreground }}>{label ?? '团队看板'}</Text>
    </Pressable>
    {trailing}
  </View>;
}
