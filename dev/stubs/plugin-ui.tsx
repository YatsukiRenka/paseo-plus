import { icons } from 'lucide-react';
import { Pressable, Text, View } from 'react-native';
import type { IconProps, SidebarRowProps, PluginProviderIconProps } from '@getpaseo/plugin/client/ui';
import { theme } from '../fixtures';
export { FlatList, ScrollView, TextInput } from 'react-native';

const { colors } = theme;
export function Icon({ name, icon, size = 16, color = colors.foreground }: IconProps) {
  const value = name ?? icon;
  const Glyph = typeof value === 'string' ? icons[value as keyof typeof icons] : value;
  if (typeof Glyph === 'object' && 'svg' in Glyph) throw new Error('预览仅支持图标名称或组件');
  return <Glyph size={size} color={color} />;
}
export function ProviderIcon({ provider, size, color }: PluginProviderIconProps) {
  return <Icon name={provider === 'claude' ? 'Asterisk' : 'Terminal'} size={size} color={color} />;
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
