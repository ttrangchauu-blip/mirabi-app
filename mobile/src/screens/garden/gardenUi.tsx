import React, { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/Typography';
import type { CareKind, GardenPlot, PlantedPlot, PlotCare } from '../../inventory/types';
import type { IconName } from '../../ui/kit';
import { makeStyles, useTheme, type Tone } from '../../ui/theme';
import { plantArt } from './gardenArt';
import { TierPill, timeLeft } from './tiers';

/** The pieces both gardens share (yours and a friend's), besides the scene itself: the summary bar, the tools and a plant's detail. */

/** `color` fills a chosen tool (white on it) and, with `bg`, draws the badges in the scene; text and icons on a card or a
 * sheet take the theme's `tone`, so they read in light and dark. */
export const CARE: Record<CareKind, { label: string; short: string; done: string; icon: IconName; color: string; bg: string; tone: Tone }> = {
  water: { label: 'Tưới nước', short: 'Tưới', done: 'Đã tưới', icon: 'water', color: '#1B6FA8', bg: '#DCEFFB', tone: 'sky' },
  // A leaf, not sparkles: sparkles over a plant say it is ready to harvest.
  tend: { label: 'Chăm sóc', short: 'Chăm', done: 'Đã chăm', icon: 'leaf', color: '#2F7D32', bg: '#E3F5E6', tone: 'leaf' },
};
export const CARE_KINDS: CareKind[] = ['water', 'tend'];

/** Whether a plant can be harvested (`grown` in answers from before harvests). */
export const isReady = (plot: PlantedPlot) => plot.ready ?? plot.grown;
/** When it is ready, told in words: "Sẵn sàng thu hoạch", "Thu hoạch sau 12 phút". */
export function readyText(plot: PlantedPlot) {
  if (isReady(plot)) return 'Sẵn sàng thu hoạch';
  const at = plot.ready_at ?? plot.next_stage_at;
  return at ? `${plot.ready_at ? 'Thu hoạch sau' : 'Lớn tiếp sau'} ${timeLeft(at)}` : ' ';
}
export const careOf = (plot: PlantedPlot, kind: CareKind): PlotCare => plot.care?.[kind] ?? { done: false, by: null, at: null };
export const planted = (plots: GardenPlot[]) => plots.filter((p): p is PlantedPlot => !p.empty);
/** Who cared for it today, for the detail and for screen readers. */
export function careText(plot: PlantedPlot, kind: CareKind) {
  const c = careOf(plot, kind);
  if (!c.done) return kind === 'water' ? 'Chưa tưới hôm nay' : 'Chưa chăm sóc hôm nay';
  return `${CARE[kind].done} hôm nay${c.by ? ` · ${c.by.me ? 'bạn' : c.by.display_name}` : ''}`;
}

/** Asks the backend again when the next plant reaches its next stage (the backend decides, by its own clock: the wait is
 * told from its `server_now`), so a garden left open shows it growing and "Dọn ô" once it has. */
export function useNextStage(garden: { plots: GardenPlot[]; server_now?: string } | null | undefined, reload: () => unknown) {
  const stages = garden ? planted(garden.plots).flatMap((p) => (p.next_stage_at ? [Date.parse(p.next_stage_at)] : [])) : [];
  const soonest = stages.length ? Math.min(...stages) : null;
  const serverNow = garden?.server_now;
  useEffect(() => {
    if (soonest === null) return;
    const now = serverNow ? Date.parse(serverNow) : NaN;
    const wait = soonest - (Number.isNaN(now) ? Date.now() : now) + 1500;
    const id = setTimeout(() => { void reload(); }, Math.min(Math.max(wait, 1000), 2 ** 31 - 1));
    return () => clearTimeout(id);
  }, [soonest, serverNow, reload]);
}

// ------------------------------------------------------------------------------------------------ summary bar
export type Stat = { icon: IconName; text: string; label?: string; tone?: 'warn' };

/** One small line of numbers over the garden instead of separate cards. */
export function SummaryBar({ stats }: { stats: Stat[] }) {
  const { t, tones } = useTheme();
  const s = useStyles();
  return (
    <View style={s.summary} accessibilityRole="summary">
      {stats.map((x) => (
        <View key={x.text} style={s.stat} accessible accessibilityLabel={x.label ?? x.text}>
          <Ionicons name={x.icon} size={13} color={x.tone === 'warn' ? t.warning : tones.leaf.ink} />
          <Text style={[s.statText, x.tone === 'warn' && s.statWarn]} numberOfLines={1}>{x.text}</Text>
        </View>
      ))}
    </View>
  );
}

// ------------------------------------------------------------------------------------------------ tools
export type Tool = { id: string; label: string; icon: IconName; color: string; bg: string;
  /** Its icon's circle and colour when not chosen, from the theme (`bg` and `color` without one). */ tone?: Tone; disabled?: boolean };

/** How tall a tool is on screen; its finger area is taller (`TOOL_SLOP`). What floats at the bottom of a garden is told from this. */
export const TOOL_HEIGHT = 36;
const TOOL_SLOP = { top: 6, bottom: 6, left: 4, right: 4 };

/** Icon + short label, small, so they leave the plots in view; a chosen tool is applied to the plots tapped next, tapped
 * again it is put down. Each is as wide as its label needs, so four fit on a phone without cutting "Thu hoạch". On a
 * narrow screen (`compact`) only the chosen one keeps its word, the others are round icons: no label is ever cut. */
export function ToolBar({ tools, active, onChange, compact = false }: { tools: Tool[]; active: string | null; onChange: (id: string | null) => void; compact?: boolean }) {
  const { t, tones } = useTheme();
  const s = useStyles();
  return (
    <View style={s.tools} accessibilityRole="radiogroup">
      {tools.map((tool) => {
        const on = active === tool.id;
        const bare = compact && !on;
        return (
          <Pressable key={tool.id} onPress={() => onChange(on ? null : tool.id)} disabled={tool.disabled} hitSlop={TOOL_SLOP} accessibilityRole="radio"
            accessibilityState={{ selected: on, disabled: !!tool.disabled }} accessibilityLabel={tool.label}
            style={({ pressed }) => [s.tool, bare && s.toolBare, on && { backgroundColor: tool.color }, tool.disabled && s.toolOff, pressed && s.pressed]}>
            <View style={[s.toolIcon, { backgroundColor: on ? '#FFFFFF33' : tool.tone ? tones[tool.tone].from : tool.bg }]}>
              <Ionicons name={tool.icon} size={13} color={on ? t.onPrimary : tool.tone ? tones[tool.tone].ink : tool.color} />
            </View>
            {bare ? null : <Text style={[s.toolText, on && s.toolTextOn]} numberOfLines={1}>{tool.label}</Text>}
          </Pressable>
        );
      })}
    </View>
  );
}

// ------------------------------------------------------------------------------------------------ a plant's detail
export type PlotAction = { id: string; label: string; icon: IconName; color?: string; /** Its icon's colour from the theme, before `color`. */ tone?: Tone;
  disabled?: boolean; note?: string };

/** Inside an OptionSheet: the plant's tier, how it grows and what harvesting gives (the backend's numbers), today's care,
 * then what this person may do with it. */
export function PlotDetail({ plot, actions, note, onAction }: { plot: PlantedPlot; actions: PlotAction[]; note?: string; onAction: (id: string) => void }) {
  const { t, tones } = useTheme();
  const s = useStyles();
  const ready = isReady(plot);
  const progress = ready ? 1 : Math.max(0, Math.min(1, plot.progress ?? plot.stage / Math.max(1, (plot.stage_count ?? 3) - 1)));
  return (
    <View>
      <View style={s.detail}>
        <View style={s.detailArt}><Image source={plantArt(plot)} resizeMode="contain" fadeDuration={0} accessibilityIgnoresInvertColors style={s.detailImage} /></View>
        <View style={s.flex}>
          <View style={s.detailHead}>
            <Text style={s.detailStage} numberOfLines={1}>{plot.stage_label}</Text>
            {plot.tier_label ? <TierPill tier={plot.tier} label={plot.tier_label} small /> : null}
          </View>
          <View style={s.bar} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}>
            <View style={[s.barFill, { width: `${progress * 100}%` }, ready && s.barReady]} />
          </View>
          <Text style={[s.detailSub, ready && s.detailReady]}>{readyText(plot)}</Text>
          {plot.harvest ? <Text style={s.reward} testID="garden-plot-reward">Thu hoạch: +{plot.harvest.exp} EXP · +{plot.harvest.coins} xu</Text> : null}
          {CARE_KINDS.map((k) => {
            const done = careOf(plot, k).done;
            return (
              <View key={k} style={s.careLine}>
                <Ionicons name={done ? CARE[k].icon : (`${CARE[k].icon}-outline` as IconName)} size={13} color={done ? tones[CARE[k].tone].ink : t.muted} />
                <Text style={[s.careText, done && { color: tones[CARE[k].tone].ink }]} numberOfLines={1}>{careText(plot, k)}</Text>
              </View>
            );
          })}
        </View>
      </View>
      {note ? <Text style={s.note} accessibilityLiveRegion="polite">{note}</Text> : null}
      {actions.map((a) => (
        <Pressable key={a.id} onPress={() => onAction(a.id)} disabled={a.disabled} accessibilityRole="button" accessibilityLabel={a.note ? `${a.label}, ${a.note}` : a.label}
          accessibilityState={{ disabled: !!a.disabled }} style={({ pressed }) => [s.action, a.disabled && s.dimmed, pressed && s.pressed]}>
          <Ionicons name={a.icon} size={18} color={a.tone ? tones[a.tone].ink : a.color ?? t.accent} />
          <Text style={s.actionText}>{a.label}</Text>
          {a.note ? <Text style={s.actionNote} numberOfLines={1}>{a.note}</Text> : null}
        </Pressable>
      ))}
    </View>
  );
}

// ------------------------------------------------------------------------------------------------ the chosen plant's menu
export type MenuAction = { id: string; /** For screen readers. */ label: string; /** On the chip. */ short: string;
  /** Shown over an icon-only button while it is held. */ tip: string; icon: IconName; tone: Tone };

/** What a plant can be given now, in the menu's order: water, tend, then the harvest. Done care (by anyone today) and a
 * harvest not ready yet are left out rather than shown greyed. */
export function plantActions(plot: PlantedPlot): Array<CareKind | 'harvest'> {
  return [...CARE_KINDS.filter((k) => !careOf(plot, k).done), ...(isReady(plot) ? ['harvest' as const] : [])];
}
export const MENU: Record<CareKind | 'harvest', MenuAction> = {
  water: { id: 'water', label: CARE.water.label, short: CARE.water.short, tip: 'Tưới nước', icon: CARE.water.icon, tone: CARE.water.tone },
  tend: { id: 'tend', label: CARE.tend.label, short: CARE.tend.short, tip: 'Chăm sóc', icon: CARE.tend.icon, tone: CARE.tend.tone },
  harvest: { id: 'harvest', label: 'Thu hoạch', short: 'Thu', tip: 'Thu hoạch', icon: 'basket', tone: 'sun' },
};

/** The garden is narrower than this (a small phone): the menu's actions are icons only. */
export const ICON_ONLY_BELOW = 340;
/** A chip's finger area around what it shows: 30 tall and 9 more above and below makes 48. */
const CHIP_SLOP = { top: 9, bottom: 9, left: 3, right: 3 };
const ICON_SLOP = { top: 8, bottom: 8, left: 4, right: 4 };

/** The small card over a plant that was tapped: one line with its name and when it is ready, (i) for its detail, and under
 * it the actions it can take now as small chips ("Tưới", "Chăm", "Thu"), or as icons alone when the garden is narrow
 * (`iconOnly`), whose name shows while one is held. A control beside the plant, never wider than it needs: the plant and
 * the garden stay the picture. While its request is out, the chips wait. */
export function PlotMenu({ title, caption, actions, note, busy, iconOnly = false, onAction, onInfo }: { title: string; caption: string; actions: MenuAction[]; note?: string;
  busy?: boolean; iconOnly?: boolean; onAction: (id: string) => void; onInfo: () => void }) {
  const { t, tones } = useTheme();
  const s = useStyles();
  const [tip, setTip] = useState<string | null>(null);
  useEffect(() => {
    if (!tip) return;
    const id = setTimeout(() => setTip(null), 1600);
    return () => clearTimeout(id);
  }, [tip]);
  return (
    <View style={s.menu} testID="garden-plot-menu">
      <View style={s.menuHead}>
        <Text style={s.menuLine} numberOfLines={1} accessibilityLiveRegion="polite" accessibilityLabel={`Đã chọn ${title}, ${caption}`}>
          <Text style={s.menuTitle}>{title}</Text>{` · ${caption}`}
        </Text>
        <Pressable onPress={onInfo} hitSlop={14} accessibilityRole="button" accessibilityLabel={`Xem chi tiết ${title}`} style={({ pressed }) => [s.menuInfo, pressed && s.pressed]}>
          <Ionicons name="information-circle-outline" size={17} color={t.muted} />
        </Pressable>
      </View>
      {note ? <Text style={s.menuNote}>{note}</Text> : null}
      {actions.length ? <View style={[s.menuActions, iconOnly && s.menuIcons]}>
        {actions.map((a) => (
          <View key={a.id}>
            {iconOnly && tip === a.id ? <View pointerEvents="none" style={s.tip} testID={`garden-menu-tip-${a.id}`}><Text style={s.tipText} numberOfLines={1}>{a.tip}</Text></View> : null}
            <Pressable onPress={() => { setTip(null); onAction(a.id); }} onLongPress={iconOnly ? () => setTip(a.id) : undefined} delayLongPress={350}
              disabled={busy} hitSlop={iconOnly ? ICON_SLOP : CHIP_SLOP} accessibilityRole="button" accessibilityLabel={a.label}
              accessibilityState={{ disabled: !!busy, busy: !!busy }} testID={`garden-menu-${a.id}`}
              style={({ pressed }) => [iconOnly ? s.menuIcon : s.menuChip, { backgroundColor: tones[a.tone].from }, busy && s.dimmed, pressed && s.pressed]}>
              <Ionicons name={a.icon} size={15} color={tones[a.tone].ink} />
              {iconOnly ? null : <Text style={[s.menuChipText, { color: tones[a.tone].ink }]} numberOfLines={1}>{a.short}</Text>}
            </Pressable>
          </View>
        ))}
      </View> : null}
    </View>
  );
}

/** The care actions of a plant: done ones (by anyone today) stay listed but cannot be tapped. */
export function careActions(plot: PlantedPlot, blocked?: string): PlotAction[] {
  return CARE_KINDS.map((k) => {
    const done = careOf(plot, k).done;
    return { id: k, label: CARE[k].label, icon: CARE[k].icon, color: CARE[k].color, tone: CARE[k].tone, disabled: done || !!blocked,
      note: done ? `${CARE[k].done} hôm nay` : blocked };
  });
}

const useStyles = makeStyles(({ t, tones, dark }) => StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.85, transform: [{ scale: 0.97 }] },
  dimmed: { opacity: 0.45 },
  summary: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 2, paddingHorizontal: 2, paddingVertical: 2 },
  stat: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  statText: { color: tones.leaf.ink, fontSize: 11, fontWeight: '700' },
  statWarn: { color: t.warning },
  tools: { flexDirection: 'row', justifyContent: 'center', gap: 8 },
  tool: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', minWidth: 0, maxWidth: 112, height: TOOL_HEIGHT, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingHorizontal: 4,
    borderRadius: TOOL_HEIGHT / 2, backgroundColor: t.card, shadowColor: dark ? '#000000' : '#23452A', shadowOpacity: 0.16, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  toolBare: { flexGrow: 0, flexShrink: 0, width: TOOL_HEIGHT + 8, paddingHorizontal: 0 },
  toolOff: { backgroundColor: t.surfaceSecondary, opacity: 0.86, shadowOpacity: 0.06, elevation: 0 },
  toolIcon: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  toolText: { flexShrink: 1, color: t.ink, fontSize: 12, fontWeight: '700' },
  toolTextOn: { color: t.onPrimary },
  detail: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 6 },
  detailArt: { width: 72, height: 84, borderRadius: 16, backgroundColor: tones.leaf.from, padding: 4 },
  detailHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  bar: { height: 6, borderRadius: 3, backgroundColor: tones.leaf.from, overflow: 'hidden', marginVertical: 4 },
  barFill: { height: '100%', borderRadius: 3, backgroundColor: '#5DAE55' },
  barReady: { backgroundColor: '#E2A72E' },
  detailReady: { color: tones.sun.ink, fontWeight: '800' },
  reward: { color: tones.sun.ink, fontSize: 11.5, fontWeight: '700', marginBottom: 2 },
  detailImage: { width: '100%', height: '100%' },
  detailStage: { flexShrink: 1, color: t.ink, fontSize: 14, fontWeight: '800' },
  detailSub: { color: t.muted, fontSize: 11.5, fontWeight: '600', marginBottom: 3 },
  careLine: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 },
  careText: { flexShrink: 1, color: t.muted, fontSize: 11.5, fontWeight: '600' },
  note: { color: t.warning, fontSize: 11.5, fontWeight: '700', marginVertical: 4 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 4, borderTopWidth: 1, borderTopColor: t.tint },
  actionText: { flex: 1, color: t.ink, fontSize: 14, fontWeight: '700' },
  actionNote: { color: t.muted, fontSize: 11, fontWeight: '600' },
  menu: { minWidth: 120, maxWidth: 280, paddingTop: 4, paddingBottom: 6, paddingHorizontal: 6, borderRadius: 14, backgroundColor: t.card, gap: 4,
    shadowColor: dark ? '#000000' : '#23452A', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 8 },
  menuHead: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 4, height: 20 },
  menuLine: { flexShrink: 1, minWidth: 0, color: t.muted, fontSize: 11, lineHeight: 15, fontWeight: '600' },
  menuTitle: { color: t.ink, fontSize: 11.5, fontWeight: '800' },
  menuInfo: { width: 20, height: 20, marginLeft: 'auto', alignItems: 'center', justifyContent: 'center' },
  menuNote: { color: t.muted, fontSize: 11, lineHeight: 15, fontWeight: '600', paddingLeft: 4, paddingBottom: 2 },
  menuActions: { flexDirection: 'row', gap: 4 },
  menuIcons: { gap: 8, paddingLeft: 2 },
  // What a chip shows is small; CHIP_SLOP makes its finger area 48 tall.
  menuChip: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, height: 30, paddingLeft: 8, paddingRight: 10, borderRadius: 15 },
  menuChipText: { fontSize: 11.5, lineHeight: 15, fontWeight: '800' },
  menuIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  // Over the card, so it never hides the plant's name.
  tip: { position: 'absolute', bottom: 64, left: -24, right: -24, alignItems: 'center', zIndex: 2 },
  tipText: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, overflow: 'hidden', backgroundColor: t.ink, color: t.card, fontSize: 11, lineHeight: 14, fontWeight: '700' },
}));
