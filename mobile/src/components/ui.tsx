/**
 * CampCart UI kit. Cream paper, ink type, a single cobalt accent; Anton for display headings and
 * Inter for everything you read. Every touch target is ≥ 44pt and every icon-only control has an
 * accessibility label.
 */
import Feather from '@expo/vector-icons/Feather'
import { Image } from 'expo-image'
import { router } from 'expo-router'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react'
import {
  ActivityIndicator,
  Alert,
  Animated,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'

import { errorMessage, mediaUrl } from '@/lib/api'
import { humanize, initials } from '@/lib/format'
import { colors, fonts, radius, space } from '@/theme'

export type IconName = ComponentProps<typeof Feather>['name']
export const Icon = Feather

// ----------------------------------------------------------------------------- type
type TProps = { children: ReactNode; style?: StyleProp<TextStyle>; numberOfLines?: number; selectable?: boolean }

export function Display({ children, size = 40, color = colors.ink, style, numberOfLines }: TProps & { size?: number; color?: string }) {
  return (
    <Text
      accessibilityRole="header"
      numberOfLines={numberOfLines}
      style={[{ fontFamily: fonts.display, fontSize: size, lineHeight: size * 1.02, color, textTransform: 'uppercase', letterSpacing: 0.2 }, style]}
    >
      {children}
    </Text>
  )
}

export function Title({ children, style, numberOfLines }: TProps) {
  return (
    <Text accessibilityRole="header" numberOfLines={numberOfLines} style={[s.title, style]}>
      {children}
    </Text>
  )
}

export function Body({ children, style, numberOfLines, selectable, muted }: TProps & { muted?: boolean }) {
  return (
    <Text numberOfLines={numberOfLines} selectable={selectable} style={[s.body, muted && { color: colors.ink2 }, style]}>
      {children}
    </Text>
  )
}

export function Small({ children, style, numberOfLines }: TProps) {
  return (
    <Text numberOfLines={numberOfLines} style={[s.small, style]}>
      {children}
    </Text>
  )
}

/** Uppercase eyebrow label. */
export function Micro({ children, style, color }: TProps & { color?: string }) {
  return <Text style={[s.micro, color ? { color } : null, style]}>{children}</Text>
}

// ----------------------------------------------------------------------------- layout
type ScreenProps = {
  children: ReactNode
  scroll?: boolean
  refreshing?: boolean
  onRefresh?: () => void
  padded?: boolean
  edges?: ('top' | 'bottom' | 'left' | 'right')[]
  footer?: ReactNode
  style?: StyleProp<ViewStyle>
  keyboard?: boolean
  header?: ReactNode
}

export function Screen({ children, scroll = true, refreshing, onRefresh, padded = true, edges = ['top'], footer, style, keyboard, header }: ScreenProps) {
  const content = scroll ? (
    <ScrollView
      contentContainerStyle={[padded && { padding: space.lg, paddingBottom: space.xxl * 2 }, style]}
      keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.cobalt} /> : undefined}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[{ flex: 1 }, padded && { padding: space.lg }, style]}>{children}</View>
  )
  const body = keyboard ? (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {content}
      {footer}
    </KeyboardAvoidingView>
  ) : (
    <>
      {content}
      {footer}
    </>
  )
  return (
    <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: colors.paper }}>
      {header}
      {body}
    </SafeAreaView>
  )
}

/** Sticky bottom action area (above the home indicator). */
export function Footer({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets()
  return <View style={[s.footer, { paddingBottom: Math.max(insets.bottom, space.md) }]}>{children}</View>
}

export function Header({ title, back = true, right, onBack }: { title?: string; back?: boolean; right?: ReactNode; onBack?: () => void }) {
  return (
    <View style={s.header}>
      {back ? (
        <IconButton
          icon="arrow-left"
          label="Go back"
          onPress={onBack ?? (() => (router.canGoBack() ? router.back() : router.replace('/')))}
        />
      ) : (
        <View style={{ width: 44 }} />
      )}
      <Text style={s.headerTitle} numberOfLines={1} accessibilityRole="header">
        {title}
      </Text>
      <View style={{ minWidth: 44, alignItems: 'flex-end' }}>{right}</View>
    </View>
  )
}

export function Row({ children, gap = space.sm, style, wrap }: { children: ReactNode; gap?: number; style?: StyleProp<ViewStyle>; wrap?: boolean }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap }, wrap && { flexWrap: 'wrap' }, style]}>{children}</View>
}

export function Gap({ h = space.lg }: { h?: number }) {
  return <View style={{ height: h }} />
}

export function Card({ children, style, onPress, tone = 'surface', label }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; tone?: 'surface' | 'ink' | 'cobalt' | 'sunken'; label?: string }) {
  const bg = { surface: colors.surface, ink: colors.ink, cobalt: colors.cobalt, sunken: colors.sunken }[tone]
  const base = [s.card, { backgroundColor: bg }, tone !== 'surface' && { borderColor: bg }, style]
  if (!onPress) return <View style={base}>{children}</View>
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [base, pressed && { opacity: 0.85 }]}>
      {children}
    </Pressable>
  )
}

export function SectionHeader({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  return (
    <Row style={{ justifyContent: 'space-between', marginTop: space.xl, marginBottom: space.md }}>
      <Display size={24}>{title}</Display>
      {action && onAction ? (
        <Pressable onPress={onAction} hitSlop={12} accessibilityRole="link">
          <Text style={s.link}>{action}</Text>
        </Pressable>
      ) : null}
    </Row>
  )
}

export function Divider() {
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginVertical: space.md }} />
}

// ----------------------------------------------------------------------------- buttons
type Variant = 'primary' | 'accent' | 'secondary' | 'ghost' | 'danger'
type ButtonProps = {
  title: string
  onPress?: () => void | Promise<unknown>
  variant?: Variant
  icon?: IconName
  disabled?: boolean
  loading?: boolean
  size?: 'md' | 'sm'
  style?: StyleProp<ViewStyle>
  full?: boolean
  label?: string
}

const BTN: Record<Variant, { bg: string; fg: string; border: string }> = {
  primary: { bg: colors.ink, fg: colors.onInk, border: colors.ink },
  accent: { bg: colors.cobalt, fg: colors.white, border: colors.cobalt },
  secondary: { bg: 'transparent', fg: colors.ink, border: colors.ink },
  ghost: { bg: 'transparent', fg: colors.ink, border: 'transparent' },
  danger: { bg: 'transparent', fg: colors.danger, border: colors.danger },
}

/** Runs async handlers and shows a spinner until they settle (prevents double-taps). */
function useBusy(onPress?: () => void | Promise<unknown>) {
  const [busy, setBusy] = useState(false)
  const mounted = useRef(true)
  useEffect(() => () => void (mounted.current = false), [])
  const run = useCallback(async () => {
    if (!onPress || busy) return
    const r = onPress()
    if (r && typeof (r as Promise<unknown>).then === 'function') {
      setBusy(true)
      try {
        await r
      } finally {
        if (mounted.current) setBusy(false)
      }
    }
  }, [onPress, busy])
  return [busy, run] as const
}

export function Button({ title, onPress, variant = 'primary', icon, disabled, loading, size = 'md', style, full, label }: ButtonProps) {
  const [busy, run] = useBusy(onPress)
  const c = BTN[variant]
  const isLoading = loading || busy
  const off = disabled || isLoading
  return (
    <Pressable
      onPress={run}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={label ?? title}
      accessibilityState={{ disabled: !!off, busy: isLoading }}
      style={({ pressed }) => [
        s.btn,
        size === 'sm' && s.btnSm,
        { backgroundColor: c.bg, borderColor: c.border },
        full && { alignSelf: 'stretch' },
        off && { opacity: 0.45 },
        pressed && !off && { opacity: 0.8 },
        style,
      ]}
    >
      {isLoading ? <ActivityIndicator color={c.fg} size="small" /> : icon ? <Icon name={icon} size={size === 'sm' ? 15 : 17} color={c.fg} /> : null}
      <Text style={[s.btnText, size === 'sm' && { fontSize: 13 }, { color: c.fg }]}>{title}</Text>
    </Pressable>
  )
}

/** The brand call-to-action: an ink pill with a cobalt arrow disc (from the chosen reference UI). */
export function CtaButton({ title, onPress, disabled, loading, style }: { title: string; onPress?: () => void | Promise<unknown>; disabled?: boolean; loading?: boolean; style?: StyleProp<ViewStyle> }) {
  const [busy, run] = useBusy(onPress)
  const off = disabled || loading || busy
  return (
    <Pressable
      onPress={run}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: !!off, busy: loading || busy }}
      style={({ pressed }) => [s.cta, off && { opacity: 0.45 }, pressed && !off && { opacity: 0.85 }, style]}
    >
      <Text style={s.ctaText}>{title}</Text>
      <View style={s.ctaDisc}>{loading || busy ? <ActivityIndicator color={colors.white} size="small" /> : <Icon name="arrow-right" size={20} color={colors.white} />}</View>
    </Pressable>
  )
}

export function IconButton({ icon, label, onPress, color = colors.ink, badge, filled }: { icon: IconName; label: string; onPress?: () => void; color?: string; badge?: number; filled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={badge ? `${label}, ${badge} unread` : label}
      hitSlop={6}
      style={({ pressed }) => [s.iconBtn, filled && { backgroundColor: colors.surface, borderColor: colors.line, borderWidth: 1 }, pressed && { backgroundColor: colors.sunken }]}
    >
      <Icon name={icon} size={21} color={color} />
      {badge ? (
        <View style={s.badgeDot}>
          <Text style={s.badgeText}>{badge > 99 ? '99+' : badge}</Text>
        </View>
      ) : null}
    </Pressable>
  )
}

// ----------------------------------------------------------------------------- form
type InputProps = TextInputProps & { label: string; error?: string; hint?: string; prefix?: string; secureToggle?: boolean; required?: boolean }

export function Input({ label, error, hint, prefix, secureToggle, required, style, multiline, ...rest }: InputProps) {
  const [hidden, setHidden] = useState(!!secureToggle)
  const [focused, setFocused] = useState(false)
  return (
    <View style={{ marginBottom: space.md }}>
      <Text style={s.label}>
        {label}
        {required ? <Text style={{ color: colors.danger }}> *</Text> : null}
      </Text>
      <View style={[s.inputWrap, multiline && { alignItems: 'flex-start' }, focused && { borderColor: colors.cobalt }, !!error && { borderColor: colors.danger }]}>
        {prefix ? <Text style={s.prefix}>{prefix}</Text> : null}
        <TextInput
          placeholderTextColor={colors.ink3}
          accessibilityLabel={label}
          accessibilityHint={hint}
          secureTextEntry={secureToggle ? hidden : rest.secureTextEntry}
          onFocus={(e) => {
            setFocused(true)
            rest.onFocus?.(e)
          }}
          onBlur={(e) => {
            setFocused(false)
            rest.onBlur?.(e)
          }}
          multiline={multiline}
          style={[s.input, multiline && { minHeight: 110, textAlignVertical: 'top', paddingTop: 12 }, style]}
          {...rest}
        />
        {secureToggle ? (
          <Pressable onPress={() => setHidden((h) => !h)} accessibilityRole="button" accessibilityLabel={hidden ? 'Show password' : 'Hide password'} hitSlop={10} style={{ padding: 8 }}>
            <Icon name={hidden ? 'eye' : 'eye-off'} size={18} color={colors.ink2} />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <Text style={s.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : hint ? (
        <Text style={s.hint}>{hint}</Text>
      ) : null}
    </View>
  )
}

export function Chip({ label, selected, onPress, icon }: { label: string; selected?: boolean; onPress?: () => void; icon?: IconName }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      style={({ pressed }) => [s.chip, selected && { backgroundColor: colors.ink, borderColor: colors.ink }, pressed && { opacity: 0.8 }]}
    >
      {icon ? <Icon name={icon} size={14} color={selected ? colors.onInk : colors.ink} /> : null}
      <Text style={[s.chipText, selected && { color: colors.onInk }]}>{label}</Text>
    </Pressable>
  )
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string; badge?: number }[]; onChange: (v: T) => void }) {
  return (
    <View style={s.segment} accessibilityRole="tablist">
      {options.map((o) => {
        const on = o.value === value
        return (
          <Pressable key={o.value} onPress={() => onChange(o.value)} accessibilityRole="tab" accessibilityState={{ selected: on }} style={[s.segmentItem, on && { backgroundColor: colors.ink }]}>
            <Text style={[s.segmentText, on && { color: colors.onInk }]} numberOfLines={1}>
              {o.label}
              {o.badge ? ` · ${o.badge}` : ''}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

export function Check({ checked, onChange, label, description }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string }) {
  return (
    <Pressable onPress={() => onChange(!checked)} accessibilityRole="checkbox" accessibilityState={{ checked }} style={{ flexDirection: 'row', gap: space.md, paddingVertical: space.sm, alignItems: 'flex-start' }}>
      <View style={[s.checkBox, checked && { backgroundColor: colors.cobalt, borderColor: colors.cobalt }]}>{checked ? <Icon name="check" size={15} color={colors.white} /> : null}</View>
      <View style={{ flex: 1 }}>
        <Body style={{ fontFamily: fonts.medium }}>{label}</Body>
        {description ? <Small>{description}</Small> : null}
      </View>
    </Pressable>
  )
}

/** A field that opens a list of options in a sheet (used for university, department, category...). */
export function Picker<T extends string | number>({ label, value, options, onChange, placeholder = 'Choose…', error, required }: { label: string; value: T | null | undefined; options: { value: T; label: string; hint?: string }[]; onChange: (v: T) => void; placeholder?: string; error?: string; required?: boolean }) {
  const [open, setOpen] = useState(false)
  const current = options.find((o) => o.value === value)
  return (
    <View style={{ marginBottom: space.md }}>
      <Text style={s.label}>
        {label}
        {required ? <Text style={{ color: colors.danger }}> *</Text> : null}
      </Text>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={`${label}: ${current?.label ?? 'not chosen'}`} style={[s.inputWrap, !!error && { borderColor: colors.danger }]}>
        <Text style={[s.input, { paddingVertical: 14 }, !current && { color: colors.ink3 }]} numberOfLines={1}>
          {current?.label ?? placeholder}
        </Text>
        <Icon name="chevron-down" size={18} color={colors.ink2} style={{ marginRight: 12 }} />
      </Pressable>
      {error ? <Text style={s.error}>{error}</Text> : null}
      <Sheet visible={open} onClose={() => setOpen(false)} title={label}>
        <ScrollView style={{ maxHeight: 420 }}>
          {options.map((o) => (
            <Pressable
              key={String(o.value)}
              onPress={() => {
                onChange(o.value)
                setOpen(false)
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: o.value === value }}
              style={({ pressed }) => [s.option, pressed && { backgroundColor: colors.sunken }]}
            >
              <View style={{ flex: 1 }}>
                <Body>{o.label}</Body>
                {o.hint ? <Small>{o.hint}</Small> : null}
              </View>
              {o.value === value ? <Icon name="check" size={18} color={colors.cobalt} /> : null}
            </Pressable>
          ))}
        </ScrollView>
      </Sheet>
    </View>
  )
}

// ----------------------------------------------------------------------------- status
type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'ink'
const TONES: Record<Tone, { bg: string; fg: string; icon: IconName }> = {
  neutral: { bg: colors.sunken, fg: colors.ink2, icon: 'circle' },
  info: { bg: colors.cobaltSoft, fg: colors.cobalt, icon: 'clock' },
  success: { bg: colors.successSoft, fg: colors.success, icon: 'check-circle' },
  warning: { bg: colors.warningSoft, fg: colors.warning, icon: 'alert-circle' },
  danger: { bg: colors.dangerSoft, fg: colors.danger, icon: 'x-circle' },
  ink: { bg: colors.ink, fg: colors.onInk, icon: 'lock' },
}

const STATUS_TONE: Record<string, Tone> = {
  approved: 'success',
  verified: 'success',
  completed: 'success',
  accepted: 'success',
  sold: 'ink',
  reserved: 'info',
  submitted: 'info',
  under_review: 'info',
  pending: 'info',
  pending_verification: 'info',
  countered: 'warning',
  awaiting_confirmation: 'warning',
  exchange_scheduled: 'info',
  handover_pending: 'warning',
  changes_requested: 'warning',
  draft: 'neutral',
  expired: 'neutral',
  withdrawn: 'neutral',
  archived: 'neutral',
  rejected: 'danger',
  cancelled: 'neutral',
  disputed: 'danger',
  suspended: 'danger',
  blocked: 'danger',
  resolved: 'success',
  dismissed: 'neutral',
  under_investigation: 'info',
}

const STATUS_LABEL: Record<string, string> = {
  approved: 'Live',
  submitted: 'Awaiting approval',
  under_review: 'In review',
  pending_verification: 'Pending verification',
  pending: 'Awaiting reply',
  countered: 'Countered',
  awaiting_confirmation: 'Confirm meet-up',
  exchange_scheduled: 'Meet-up set',
  handover_pending: 'Handover',
}

export function StatusPill({ status, label, tone }: { status: string; label?: string; tone?: Tone }) {
  const t = TONES[tone ?? STATUS_TONE[status] ?? 'neutral']
  const text = label ?? STATUS_LABEL[status] ?? humanize(status)
  return (
    <View style={[s.pill, { backgroundColor: t.bg }]} accessible accessibilityLabel={`Status: ${text}`}>
      <Icon name={t.icon} size={12} color={t.fg} />
      <Text style={[s.pillText, { color: t.fg }]}>{text}</Text>
    </View>
  )
}

export function Notice({ tone = 'info', title, children, icon }: { tone?: Tone; title?: string; children?: ReactNode; icon?: IconName }) {
  const t = TONES[tone]
  return (
    <View style={[s.notice, { backgroundColor: t.bg }]} accessibilityRole="alert">
      <Icon name={icon ?? t.icon} size={18} color={t.fg} style={{ marginTop: 1 }} />
      <View style={{ flex: 1, gap: 2 }}>
        {title ? <Text style={[s.noticeTitle, { color: t.fg }]}>{title}</Text> : null}
        {typeof children === 'string' ? <Text style={[s.small, { color: tone === 'ink' ? colors.onInk : colors.ink }]}>{children}</Text> : children}
      </View>
    </View>
  )
}

// ----------------------------------------------------------------------------- people & media
export function Avatar({ name, url, size = 40 }: { name?: string | null; url?: string | null; size?: number }) {
  const src = mediaUrl(url)
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.cobalt, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }} accessibilityElementsHidden>
      {src ? (
        <Image source={{ uri: src }} style={{ width: size, height: size }} contentFit="cover" />
      ) : (
        <Text style={{ color: colors.white, fontFamily: fonts.semibold, fontSize: size * 0.38 }}>{initials(name)}</Text>
      )}
    </View>
  )
}

export function Thumb({ url, size = 64, rounded = radius.sm }: { url?: string | null; size?: number; rounded?: number }) {
  const src = mediaUrl(url)
  return (
    <View style={{ width: size, height: size, borderRadius: rounded, backgroundColor: colors.sunken, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
      {src ? <Image source={{ uri: src }} style={{ width: size, height: size }} contentFit="cover" transition={150} accessibilityIgnoresInvertColors /> : <Icon name="image" size={size * 0.32} color={colors.ink3} />}
    </View>
  )
}

export function VerifiedMark({ size = 14 }: { size?: number }) {
  return (
    <View accessibilityLabel="Verified student" style={{ width: size + 4, height: size + 4, borderRadius: (size + 4) / 2, backgroundColor: colors.cobalt, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name="check" size={size - 3} color={colors.white} />
    </View>
  )
}

// ----------------------------------------------------------------------------- states
export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <View style={{ padding: space.xxl, alignItems: 'center', gap: space.md }} accessibilityLabel={label} accessibilityRole="progressbar">
      <ActivityIndicator color={colors.cobalt} />
    </View>
  )
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <View style={{ padding: space.xl, alignItems: 'center', gap: space.md }}>
      <Icon name="wifi-off" size={28} color={colors.ink3} />
      <Body style={{ textAlign: 'center' }}>{errorMessage(error)}</Body>
      {onRetry ? <Button title="Try again" variant="secondary" size="sm" onPress={onRetry} /> : null}
    </View>
  )
}

export function EmptyState({ icon = 'inbox', title, body, action, onAction }: { icon?: IconName; title: string; body?: string; action?: string; onAction?: () => void }) {
  return (
    <View style={{ paddingVertical: space.xxl, paddingHorizontal: space.lg, alignItems: 'center', gap: space.sm }}>
      <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: colors.sunken, alignItems: 'center', justifyContent: 'center', marginBottom: space.sm }}>
        <Icon name={icon} size={24} color={colors.ink2} />
      </View>
      <Text style={[s.title, { textAlign: 'center', fontSize: 17 }]}>{title}</Text>
      {body ? <Body muted style={{ textAlign: 'center', maxWidth: 320 }}>{body}</Body> : null}
      {action && onAction ? <Button title={action} onPress={onAction} size="sm" style={{ marginTop: space.md }} /> : null}
    </View>
  )
}

// ----------------------------------------------------------------------------- overlays
export function Sheet({ visible, onClose, title, children }: { visible: boolean; onClose: () => void; title?: string; children: ReactNode }) {
  const insets = useSafeAreaInsets()
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={{ flex: 1, backgroundColor: colors.overlay }} onPress={onClose} accessibilityLabel="Close" accessibilityRole="button" />
        <View style={[s.sheet, { paddingBottom: Math.max(insets.bottom, space.lg) }]} accessibilityViewIsModal>
          <View style={s.grabber} />
          {title ? (
            <Row style={{ justifyContent: 'space-between', marginBottom: space.md }}>
              <Display size={26} style={{ flex: 1 }}>
                {title}
              </Display>
              <IconButton icon="x" label="Close" onPress={onClose} />
            </Row>
          ) : null}
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

/** Cross-platform confirm (Alert.alert is a no-op on react-native-web). */
export function confirmAsync(title: string, message: string, confirmLabel = 'Confirm', destructive = false): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(globalThis.confirm?.(`${title}\n\n${message}`) ?? false)
  return new Promise((resolve) =>
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: confirmLabel, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) }),
  )
}

// ----------------------------------------------------------------------------- toast
type ToastKind = 'success' | 'error' | 'info'
const ToastCtx = createContext<(message: string, kind?: ToastKind) => void>(() => {})

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ message: string; kind: ToastKind; key: number } | null>(null)
  const [opacity] = useState(() => new Animated.Value(0))
  const insets = useSafeAreaInsets()
  const show = useCallback(
    (message: string, kind: ToastKind = 'success') => {
      setToast({ message, kind, key: Date.now() })
    },
    [],
  )
  useEffect(() => {
    if (!toast) return
    Animated.timing(opacity, { toValue: 1, duration: 160, useNativeDriver: Platform.OS !== 'web' }).start()
    const t = setTimeout(() => {
      Animated.timing(opacity, { toValue: 0, duration: 200, useNativeDriver: Platform.OS !== 'web' }).start(() => setToast(null))
    }, toast.kind === 'error' ? 4500 : 2600)
    return () => clearTimeout(t)
  }, [toast, opacity])
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {toast ? (
        <Animated.View pointerEvents="none" style={[s.toast, { top: insets.top + 8, opacity }, toast.kind === 'error' && { backgroundColor: colors.danger }]} accessibilityLiveRegion="polite" accessibilityRole="alert">
          <Icon name={toast.kind === 'error' ? 'alert-triangle' : toast.kind === 'info' ? 'info' : 'check'} size={18} color={colors.white} />
          <Text style={s.toastText}>{toast.message}</Text>
        </Animated.View>
      ) : null}
    </ToastCtx.Provider>
  )
}

export const useToast = () => useContext(ToastCtx)

// ----------------------------------------------------------------------------- data rows
export function KeyValue({ label, value }: { label: string; value?: ReactNode }) {
  if (value === null || value === undefined || value === '') return null
  return (
    <View style={s.kv}>
      <Text style={[s.small, { flex: 1 }]}>{label}</Text>
      {typeof value === 'string' || typeof value === 'number' ? <Text style={[s.body, { flex: 1.4, textAlign: 'right' }]}>{value}</Text> : <View style={{ flex: 1.4, alignItems: 'flex-end' }}>{value}</View>}
    </View>
  )
}

export function ListItem({ icon, title, subtitle, onPress, right, danger }: { icon?: IconName; title: string; subtitle?: string; onPress?: () => void; right?: ReactNode; danger?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined} style={({ pressed }) => [s.listItem, pressed && { backgroundColor: colors.sunken }]}>
      {icon ? (
        <View style={s.listIcon}>
          <Icon name={icon} size={18} color={danger ? colors.danger : colors.ink} />
        </View>
      ) : null}
      <View style={{ flex: 1 }}>
        <Text style={[s.body, { fontFamily: fonts.medium }, danger && { color: colors.danger }]}>{title}</Text>
        {subtitle ? <Small>{subtitle}</Small> : null}
      </View>
      {right ?? (onPress ? <Icon name="chevron-right" size={18} color={colors.ink3} /> : null)}
    </Pressable>
  )
}

/** Big number tile for dashboards. All numbers come from the API. */
export function Stat({ label, value, tone = 'surface', onPress, sub }: { label: string; value: string | number; tone?: 'surface' | 'ink' | 'cobalt'; onPress?: () => void; sub?: string }) {
  const fg = tone === 'surface' ? colors.ink : tone === 'ink' ? colors.onInk : colors.white
  return (
    <Card tone={tone} onPress={onPress} label={`${label}: ${value}`} style={{ flex: 1, minWidth: 140, padding: space.lg }}>
      <Micro color={tone === 'surface' ? colors.ink3 : fg}>{label}</Micro>
      <Text style={{ fontFamily: fonts.semibold, fontSize: 28, color: fg, marginTop: 6, fontVariant: ['tabular-nums'] }}>{value}</Text>
      {sub ? <Text style={[s.small, { color: tone === 'surface' ? colors.ink3 : fg, marginTop: 2 }]}>{sub}</Text> : null}
    </Card>
  )
}

export const s = StyleSheet.create({
  title: { fontFamily: fonts.semibold, fontSize: 18, color: colors.ink, lineHeight: 24 },
  body: { fontFamily: fonts.regular, fontSize: 15, color: colors.ink, lineHeight: 22 },
  small: { fontFamily: fonts.regular, fontSize: 13, color: colors.ink2, lineHeight: 18 },
  micro: { fontFamily: fonts.semibold, fontSize: 11, letterSpacing: 1.1, textTransform: 'uppercase', color: colors.ink3 },
  link: { fontFamily: fonts.semibold, fontSize: 14, color: colors.cobalt },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.sm, paddingVertical: space.xs, gap: space.xs, backgroundColor: colors.paper },
  headerTitle: { flex: 1, textAlign: 'center', fontFamily: fonts.semibold, fontSize: 16, color: colors.ink },
  card: { backgroundColor: colors.surface, borderRadius: radius.md, padding: space.lg, borderWidth: 1, borderColor: colors.line },
  footer: { paddingHorizontal: space.lg, paddingTop: space.md, backgroundColor: colors.paper, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, gap: space.sm },
  btn: { minHeight: 48, borderRadius: radius.pill, paddingHorizontal: space.xl, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, borderWidth: 1.5 },
  btnSm: { minHeight: 38, paddingHorizontal: space.lg },
  btnText: { fontFamily: fonts.semibold, fontSize: 15 },
  cta: { minHeight: 60, borderRadius: radius.pill, backgroundColor: colors.ink, flexDirection: 'row', alignItems: 'center', paddingLeft: space.xl, paddingRight: 6 },
  ctaText: { flex: 1, color: colors.onInk, fontFamily: fonts.semibold, fontSize: 16 },
  ctaDisc: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.cobalt, alignItems: 'center', justifyContent: 'center' },
  iconBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  badgeDot: { position: 'absolute', top: 4, right: 2, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: colors.cobalt, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4, borderWidth: 2, borderColor: colors.paper },
  badgeText: { color: colors.white, fontSize: 10, fontFamily: fonts.bold },
  label: { fontFamily: fonts.medium, fontSize: 13, color: colors.ink2, marginBottom: 6 },
  inputWrap: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderRadius: radius.sm, borderWidth: 1.5, borderColor: colors.line, minHeight: 50 },
  input: { flex: 1, fontFamily: fonts.regular, fontSize: 16, color: colors.ink, paddingHorizontal: 14, paddingVertical: 12 },
  prefix: { fontFamily: fonts.medium, fontSize: 16, color: colors.ink2, paddingLeft: 14 },
  error: { color: colors.danger, fontFamily: fonts.medium, fontSize: 13, marginTop: 4 },
  hint: { color: colors.ink3, fontFamily: fonts.regular, fontSize: 12, marginTop: 4 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, paddingHorizontal: 14, minHeight: 36 },
  chipText: { fontFamily: fonts.medium, fontSize: 13, color: colors.ink },
  segment: { flexDirection: 'row', backgroundColor: colors.sunken, borderRadius: radius.pill, padding: 4 },
  segmentItem: { flex: 1, minHeight: 36, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  segmentText: { fontFamily: fonts.semibold, fontSize: 13, color: colors.ink2 },
  checkBox: { width: 24, height: 24, borderRadius: 7, borderWidth: 1.5, borderColor: colors.ink2, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  option: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: space.sm, borderRadius: radius.sm, gap: space.md },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4, alignSelf: 'flex-start' },
  pillText: { fontFamily: fonts.semibold, fontSize: 12 },
  notice: { flexDirection: 'row', gap: space.md, borderRadius: radius.md, padding: space.lg },
  noticeTitle: { fontFamily: fonts.semibold, fontSize: 14 },
  sheet: { backgroundColor: colors.paper, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: space.lg, maxHeight: '92%' },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.line, marginBottom: space.md },
  toast: { position: 'absolute', left: space.lg, right: space.lg, backgroundColor: colors.ink, borderRadius: radius.md, padding: space.lg, flexDirection: 'row', gap: space.md, alignItems: 'center', zIndex: 1000, elevation: 10 },
  toastText: { flex: 1, color: colors.white, fontFamily: fonts.medium, fontSize: 14 },
  kv: { flexDirection: 'row', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, gap: space.md, alignItems: 'flex-start' },
  listItem: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 14, paddingHorizontal: space.sm, borderRadius: radius.sm, minHeight: 56 },
  listIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.sunken, alignItems: 'center', justifyContent: 'center' },
})
