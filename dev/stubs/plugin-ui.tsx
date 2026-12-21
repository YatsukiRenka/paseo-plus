import { icons } from 'lucide-react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import type { ComposerPillProps, IconProps, ModalContentProps, ModalProps, SidebarRowProps, PluginProviderIconProps, SelectProps,
  SettingsRowProps, SettingsSectionProps, SettingsSelectProps, SettingsSwitchProps, ToastApi } from '@getpaseo/plugin/client/ui';
import { theme } from '../fixtures';
export { FlatList, ScrollView, TextInput } from 'react-native';

const { colors, fontSize } = theme;
const ICON_ALIASES: Record<string, string> = { Fingerprint: 'FingerprintPattern' };
export function Icon({ name, icon, size = 16, color = colors.foreground }: IconProps) {
  const value = name ?? icon;
  const resolved = typeof value === 'string' ? (ICON_ALIASES[value] ?? value) : value;
  const Glyph = typeof resolved === 'string' ? icons[resolved as keyof typeof icons] : resolved;
  if (!Glyph) throw new Error('预览缺少图标：' + String(value));
  if (typeof Glyph === 'object' && 'svg' in Glyph) throw new Error('预览仅支持图标名称或组件');
  return <Glyph size={size} color={color} />;
}
export async function copyText(text: string) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  throw new Error('预览环境不支持剪贴板');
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

export function SettingsRow({ label, hint, error, children, testID }: SettingsRowProps) {
  return <View testID={testID} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12,
    borderBottomWidth: 1, borderColor: colors.border }}>
    <View style={{ flex: 1, gap: 4 }}>
      <Text style={{ color: colors.foreground, fontSize: fontSize?.base ?? 14 }}>{label}</Text>
      {hint ? <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 }}>{hint}</Text> : null}
      {error ? <Text style={{ color: colors.statusDanger, fontSize: fontSize?.sm ?? 12 }}>{error}</Text> : null}
    </View>
    {children}
  </View>;
}

export function SettingsSelect<Value extends string>({ label, hint, error, value, options, onValueChange,
  disabled, testID }: SettingsSelectProps<Value>) {
  return <View testID={testID} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12,
    borderBottomWidth: 1, borderColor: colors.border }}>
    <View style={{ flex: 1, gap: 4 }}>
      <Text style={{ color: colors.foreground, fontSize: fontSize?.base ?? 14 }}>{label}</Text>
      {hint ? <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 }}>{hint}</Text> : null}
      {error ? <Text style={{ color: colors.statusDanger, fontSize: fontSize?.sm ?? 12 }}>{error}</Text> : null}
    </View>
    <select aria-label={label} value={value} disabled={disabled}
      onChange={event => onValueChange(event.target.value as Value)}
      style={{ background: colors.surface1, color: colors.foreground, border: '1px solid ' + colors.border,
        borderRadius: 8, padding: '6px 8px', fontSize: fontSize?.sm ?? 12, fontFamily: 'system-ui' }}>
      {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  </View>;
}

export function Select<Value extends string>({ title, icon, disabled, value, options, onValueChange }: SelectProps<Value>) {
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
    {icon ? <Icon icon={icon} size={16} color={colors.foregroundMuted} /> : null}
    <select aria-label={title} title={title} value={value} disabled={disabled}
      onChange={event => { void onValueChange({ value: event.target.value as Value }); }}
      style={{ background: colors.surface1, color: colors.foreground, border: '1px solid ' + colors.border,
        borderRadius: 8, padding: '6px 8px', fontSize: fontSize?.sm ?? 12, fontFamily: 'system-ui' }}>
      {options.map(option => <option key={option.value} value={option.value} title={option.description}>{option.label}</option>)}
    </select>
  </View>;
}

export function ComposerPill({ icon, label, title, disabled, onPress }: ComposerPillProps) {
  return <Pressable accessibilityRole="button" accessibilityLabel={title ?? label} disabled={disabled}
    onPress={() => { void onPress(); }}
    style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, minHeight: 28,
      borderWidth: 1, borderColor: colors.border, borderRadius: 14, backgroundColor: colors.surface1,
      opacity: disabled ? 0.5 : 1, alignSelf: 'flex-start' }}>
    <Icon icon={icon} size={14} color={colors.foregroundMuted} />
    <Text style={{ color: colors.foreground, fontSize: fontSize?.sm ?? 12 }}>{label}</Text>
  </Pressable>;
}

const toast: ToastApi = {
  show(message) { console.warn('预览提示：' + message); },
  error(message) { console.warn('预览错误：' + message); },
};

export function useToast() {
  return toast;
}

function ModalComponent({ title, open, onOpenChange, children }: ModalProps) {
  const { width } = useWindowDimensions();
  if (!open) return null;
  const compact = width < 880;
  return createPortal((
    <View style={{ position: 'fixed', top: 0, right: 0, bottom: 0, left: 0, zIndex: 100,
      justifyContent: compact ? 'flex-end' : 'center', alignItems: compact ? 'stretch' : 'center',
      padding: compact ? 0 : 24, backgroundColor: 'rgba(0, 0, 0, 0.4)' }}>
      <Pressable accessibilityRole="button" accessibilityLabel="关闭弹层" onPress={() => onOpenChange(false)}
        style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} />
      <View role="dialog" aria-label={title} aria-modal="true" testID="plugin-modal"
        style={{ position: 'relative', zIndex: 1, backgroundColor: colors.surface0, width: '100%',
          maxWidth: compact ? undefined : 640, overflow: 'hidden',
          borderTopLeftRadius: compact ? 16 : 12, borderTopRightRadius: compact ? 16 : 12,
          borderBottomLeftRadius: compact ? 0 : 12, borderBottomRightRadius: compact ? 0 : 12,
          borderTopWidth: 1, borderBottomWidth: compact ? 0 : 1, borderLeftWidth: compact ? 0 : 1,
          borderRightWidth: compact ? 0 : 1, borderColor: colors.border,
          paddingTop: 12, paddingBottom: 16, maxHeight: '85%' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
          paddingHorizontal: 16, paddingBottom: 8 }}>
          <Text style={{ color: colors.foreground, fontSize: fontSize?.lg ?? 16, fontWeight: '600' }}>{title}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="关闭" onPress={() => onOpenChange(false)}
            style={{ paddingHorizontal: 8, paddingVertical: 4 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.base ?? 14 }}>关闭</Text>
          </Pressable>
        </View>
        {children}
      </View>
    </View>
  ), document.body);
}

function ModalContent({ children, style, contentContainerStyle }: ModalContentProps) {
  return <View style={[{ flexShrink: 1, minHeight: 0 }, contentContainerStyle, style]}>{children}</View>;
}

export const Modal = Object.assign(ModalComponent, { Content: ModalContent });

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
