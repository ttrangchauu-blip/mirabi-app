import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, BackHandler, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Path } from 'react-native-svg';
import { ApiError, newIdempotencyKey } from '../../api/client';
import type { User } from '../../auth/AuthContext';
import { Text } from '../../components/Typography';
import { gardenCache, inventoryApi } from '../../inventory/api';
import type { CareKind, GardenData, GardenPlot, InventoryItem, PlantedPlot, Seed as OwnedSeed } from '../../inventory/types';
import { formatNumber } from '../../ui/kit';
import { useToast } from '../../ui/Toast';
import { makeStyles, useTheme } from '../../ui/theme';
import { ErrorState, LoadingState, OptionRow, OptionSheet } from '../together/ui';
import { GardenWorld, type GardenFx } from './GardenWorld';
import { GardenShop } from './GardenShop';
import { CARE, careOf, careText, ICON_ONLY_BELOW, isReady, MENU, planted, plantActions, PlotDetail, PlotMenu, type PlotAction, readyText, TOOL_HEIGHT, ToolBar, type Tool, useNextStage } from './gardenUi';
import { duration } from './tiers';

type Seed = Pick<InventoryItem, 'id' | 'variant'>;
type Props = { user: User; onOpenInventory: () => void;
  /** "Khám phá": where the pet brings seeds back from. */ onOpenExplore?: () => void;
  /** A seed chosen with "Trồng" in the inventory: the next empty plot tapped plants it. */ initialSeed?: Seed | null;
  /** Points under what the space's switcher takes, and over the menu bar. */ top?: number; bottom?: number;
  /** Hatching or out on its walk: the garden without the pet. */ petAway?: boolean;
  /** Out on its walk: says so, or an empty yard looks like something is wrong. */ petWalking?: boolean;
  /** Changes when a walk's gifts were received: the seeds on show may be old. */ version?: number;
  /** Coins or EXP changed here (a purchase, a harvest): the app reads the user's numbers again. */ onRewarded?: () => void };
/** The quick modes of the tool bar: each acts on every plot tapped next, until it is put down. */
type ToolId = 'plant' | CareKind | 'harvest';
/** One tap's worth of work for the backend. */
type Job = { kind: 'plant'; plot: number; seed: Seed } | { kind: CareKind | 'harvest'; plot: number };

/** The row with the coins, the seeds and the shop under the switcher, the one hint and the tools: what the scene keeps free for them, always the same, so a plot never moves. */
const SEED_CARD = 34;
const DOCK = 8 + TOOL_HEIGHT + 8 + 26 + 8;

/** Whether a tool can do anything right now. */
function toolOff(id: ToolId, data: GardenData, offline: boolean) {
  if (offline) return true;
  if (id === 'plant') return !data.seeds.length || !data.plots.some((p) => p.empty);
  if (id === 'harvest') return !planted(data.plots).some(isReady);
  return !planted(data.plots).some((p) => !careOf(p, id).done);
}
/** Whether the plot is one the tool would act on (outlined in the scene). */
function targetOf(tool: ToolId | null, plot: GardenPlot, seed: boolean) {
  if (plot.empty) return tool === 'plant' && seed;
  if (tool === 'harvest') return isReady(plot);
  return (tool === 'water' || tool === 'tend') && !careOf(plot, tool).done;
}
/** Whether a waiting tap still makes sense in the garden as the last answer left it (one before it may have changed that). */
function stillValid(job: Job, garden: GardenData) {
  const plot = garden.plots[job.plot];
  if (!plot) return false;
  if (job.kind === 'plant') return plot.empty && garden.seeds.some((x) => sameSeed(job.seed, x) && x.available > 0);
  if (plot.empty) return false;
  return job.kind === 'harvest' ? isReady(plot) : !careOf(plot, job.kind).done;
}
const sameJob = (a: Job, b: Job) => a.plot === b.plot && a.kind === b.kind;

const Sprout = () => <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><Svg width={20} height={20} viewBox="0 0 24 24">
  <Path d="M12 21V11" stroke="#6B4A2B" strokeWidth={2.2} strokeLinecap="round" />
  <Path d="M12 13C7 13.4 4.6 10.6 4.2 6.6c4.2-.2 7.3 1.8 7.8 6.4Z" fill="#7FC24F" stroke="#3F8A35" strokeWidth={1.2} strokeLinejoin="round" />
  <Path d="M12 10.4c.5-4 3-6.4 7.8-6.6.1 4.2-2.4 6.9-7.8 6.6Z" fill="#A3D95F" stroke="#3F8A35" strokeWidth={1.2} strokeLinejoin="round" />
</Svg></View>;

/** The garden's own green: its filled buttons (white on it), the same in light and dark. */
const GREEN = '#2E8C3A';

const sameSeed = (a: Seed | null, b: Seed) => !!a && a.id === b.id && a.variant === b.variant;
/** A seed in a list: its tier, how long it grows and how many are left, from the backend's catalog. */
const seedLine = (x: OwnedSeed) => [x.plant?.tier_label ?? x.rarity_label, x.plant ? duration(x.plant.grow_seconds) : null,
  x.plant ? `+${x.plant.harvest_exp} EXP · +${x.plant.harvest_coins} xu` : null, `còn ${x.available}`].filter(Boolean).join(' · ');
/** Newer or as new: an answer that left the server before the one on screen must not bring the older garden back. */
const notOlder = (shown: GardenData | null, next: GardenData) => !shown?.server_now || !next.server_now || Date.parse(next.server_now) >= Date.parse(shown.server_now);
const say = (text: string) => { void AccessibilityInfo.announceForAccessibility?.(text); };

/**
 * Vườn nhà, one of the four places of Cuộc sống Mirabi: the garden scene (GardenWorld) first, with the coins, the
 * seeds and the shop over its sky and the tools on the grass. Three ways of being in it:
 * - looking: the plants only, and how they are doing shown in the scene, not in words: a small drop by a plant not
 *   watered today, sparkles over a ready one, a small (+) on an empty plot. A tap on an empty plot opens the seeds.
 * - one plant: a tap on it outlines it and opens a small menu over it with only what it can take now (Tưới, Chăm,
 *   Thu hoạch) and its detail. One plant at a time; a tap elsewhere closes it.
 * - a tool (Trồng, Tưới, Chăm, Thu hoạch): every plot it can act on is outlined, and each tap acts at once, no menu;
 *   "Xong" or the tool again puts it down.
 * Every tap goes to the backend in turn, in the order it came: taps made while one is out wait (their plot says so),
 * none is lost and none is sent twice. Each keeps its request id until the backend answers, so a retry never plants,
 * waters or pays twice. What it did plays on its plot once the backend says so, with what the backend paid floating up,
 * never before. Offline it shows the last garden the server confirmed, and changes wait.
 */
export function GardenScreen(props: Props) {
  return <MyGarden {...props} />;
}

// ------------------------------------------------------------------------------------------------ Vườn của tôi
function MyGarden({ user, onOpenInventory, onOpenExplore, initialSeed = null, top = 0, bottom = 0, petAway = false, petWalking = false, version = 0, onRewarded }: Props) {
  const toast = useToast();
  const { t } = useTheme();
  const s = useStyles();
  const [data, setData] = useState<GardenData | null>(null);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [tool, setTool] = useState<ToolId | null>(initialSeed ? 'plant' : null);
  const [seed, setSeed] = useState<Seed | null>(initialSeed);
  // The one plant whose menu is open.
  const [selected, setSelected] = useState<number | null>(null);
  // How wide the garden is: a narrow one shows the menu's actions as icons alone.
  const [wide, setWide] = useState(390);
  // The plot whose request is out, and the ones tapped since, in turn.
  const [busy, setBusy] = useState<number | null>(null);
  const [waiting, setWaiting] = useState<number[]>([]);
  // An empty plot waiting for a seed to be chosen, or the plant whose detail is open.
  const [choosing, setChoosing] = useState<number | null>(null);
  const [detail, setDetail] = useState<number | null>(null);
  // "Trồng" with several kinds of seed: which one it plants. And the (+) on the card.
  const [pickingSeed, setPickingSeed] = useState(false);
  const [gettingSeeds, setGettingSeeds] = useState(false);
  const [shopOpen, setShopOpen] = useState(false);
  // One request id per plot and action, kept until the backend answers, so a retry never plants or waters twice.
  const requests = useRef(new Map<string, string>());
  // Set at once, not at the next render: two taps in one frame both see `busy` still empty.
  const acting = useRef(false);
  const queue = useRef<Job[]>([]);
  const running = useRef<Job | null>(null);
  // "No more harvest EXP today" is said once, not after every harvest.
  const cappedSaid = useRef(false);

  const shown = useRef<GardenData | null>(null);
  const show = useCallback((next: GardenData) => {
    if (!notOlder(shown.current, next)) return;
    shown.current = next;
    // Something grows in a plot: the planting whose answer was lost is over. Its id must not plant that plot again later
    // (the backend would answer "replayed" and plant nothing).
    for (const p of next.plots) {
      if (p.empty) continue;
      for (const key of [...requests.current.keys()]) if (key.startsWith(`plant:${p.plot}:`)) requests.current.delete(key);
    }
    setData(next); setOffline(false); setError(null); void gardenCache.store(user.id, next);
  }, [user.id]);
  // A care the server confirmed, played once on its plot (never before the answer: no pretend watering).
  const [fx, setFx] = useState<GardenFx | null>(null);
  const fxKey = useRef(0);
  const load = useCallback(async () => {
    try {
      const fresh = await inventoryApi.garden();
      if (!Array.isArray(fresh?.plots)) throw new Error('Unexpected garden');
      show(fresh);
    } catch (e) {
      const cached = await gardenCache.load(user.id);
      if (cached) { setData((current) => current ?? cached); setOffline(true); } else setError(e);
    }
  }, [user.id, show]);
  // Opening it, a walk's gifts received, and back in the app: the seeds may have changed elsewhere.
  useEffect(() => { void load(); }, [load, version]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => { if (next === 'active') void load(); });
    return () => sub.remove();
  }, [load]);
  useNextStage(data, load);
  // A tool that can no longer do anything is put down (the last seed planted, everything watered, the connection lost).
  useEffect(() => {
    if (data && tool && toolOff(tool, data, offline)) { setTool(null); setSeed(null); }
  }, [data, tool, offline]);
  // The chosen plant was harvested (here or on another device): its menu goes with it.
  useEffect(() => {
    if (selected !== null && data && (data.plots[selected]?.empty ?? true)) setSelected(null);
  }, [data, selected]);
  // Back closes the menu or puts the tool down before it leaves the garden.
  useEffect(() => {
    if (selected === null && !tool) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { setSelected(null); setTool(null); setSeed(null); return true; });
    return () => sub.remove();
  }, [selected, tool]);

  const chosen = seed ? data?.seeds.find((x) => sameSeed(seed, x)) : undefined;
  const requestId = (key: string) => { const id = requests.current.get(key) ?? newIdempotencyKey(); requests.current.set(key, id); return id; };

  /** One job sent and answered. 'lost': the answer never came (the connection), so the jobs after it are dropped too. */
  async function perform(job: Job, garden: GardenData): Promise<'done' | 'refused' | 'lost'> {
    const plot = garden.plots[job.plot];
    if (job.kind === 'plant') {
      const key = `plant:${job.plot}:${job.seed.id}.${job.seed.variant}`;
      try {
        const result = await inventoryApi.plant(job.plot, job.seed.id, job.seed.variant, requestId(key));
        requests.current.delete(key);
        show(result.garden);
        const now = result.garden.plots[job.plot];
        if (result.planted) { setFx({ plot: job.plot, kind: 'plant', key: ++fxKey.current }); say(`Đã trồng ${now && !now.empty ? now.name : 'hạt giống'}`); }
        if (!result.garden.seeds.some((x) => sameSeed(job.seed, x))) setSeed(null);
        return 'done';
      } catch (e) {
        if (e instanceof ApiError) {
          requests.current.delete(key); // a final answer: a new tap is a new request
          toast(e.code === 'plot_taken' ? 'Ô đất này đã có cây rồi.' : e.code === 'not_enough_items' ? 'Bạn đã dùng hết hạt giống này.' : 'Chưa trồng được, bạn thử lại nhé.', 'info');
          void load();
          return 'refused';
        }
        toast('Chưa kết nối được, bạn thử lại nhé.', 'info'); // it may have reached the server: a retry is the same request, so it never plants twice
        return 'lost';
      }
    }
    if (!plot || plot.empty) return 'refused';
    if (job.kind === 'harvest') {
      const key = `harvest:${plot.plot}:${plot.planted_at}`;
      try {
        const result = await inventoryApi.harvest(plot.plot, requestId(key));
        requests.current.delete(key);
        show(result.garden);
        const h = result.harvest;
        // The backend's numbers float up from the plot; nothing is shown as paid before it says so.
        setFx({ plot: plot.plot, kind: 'harvest', key: ++fxKey.current, harvest: { item_id: h.item_id, art: h.art, exp: h.exp, coins: h.coins, capped: h.exp_capped } });
        say(`Thu hoạch ${h.name}: cộng ${h.exp} EXP, cộng ${h.coins} xu${h.exp_capped ? ". Đã đủ EXP thu hoạch hôm nay" : ""}`);
        if (h.exp_capped && !cappedSaid.current) { cappedSaid.current = true; toast('Đã đủ EXP thu hoạch hôm nay, xu vẫn được cộng.', 'info'); }
        onRewarded?.();
        return 'done';
      } catch (e) {
        if (e instanceof ApiError) {
          requests.current.delete(key);
          toast(e.code === 'not_ready' ? `${plot.name} chưa sẵn sàng thu hoạch.` : e.code === 'plot_empty' ? 'Cây này đã được thu hoạch rồi.' : 'Chưa thu hoạch được, bạn thử lại nhé.', 'info');
          void load();
          return 'refused';
        }
        toast('Chưa kết nối được. Thử lại nhé: mỗi cây chỉ được nhận thưởng một lần.', 'info'); // the same request id: never paid twice
        return 'lost';
      }
    }
    const kind = job.kind;
    const key = `${kind}:${plot.plot}:${plot.planted_at}`;
    try {
      const result = await inventoryApi.care(plot.plot, kind, requestId(key));
      requests.current.delete(key);
      show(result.garden);
      if (result.cared) { setFx({ plot: plot.plot, kind, key: ++fxKey.current }); say(`Đã ${CARE[kind].label.toLowerCase()} cho ${plot.name}`); }
      else toast(`${plot.name} đã được ${CARE[kind].label.toLowerCase()} hôm nay rồi.`, 'info');
      // Nothing left to do for it: its menu closes by itself.
      const now = result.garden.plots[plot.plot];
      if (!now || now.empty || !plantActions(now).length) setSelected((open) => (open === plot.plot ? null : open));
      return 'done';
    } catch (e) {
      if (e instanceof ApiError) { requests.current.delete(key); toast(e.code === 'plot_empty' ? 'Ô đất này không còn cây.' : 'Chưa chăm được, bạn thử lại nhé.', 'info'); void load(); return 'refused'; }
      toast('Chưa kết nối được, bạn thử lại nhé.', 'info');
      return 'lost';
    }
  }
  /** Sends the waiting jobs one at a time, in order, each checked against the garden the answer before it left. */
  async function drain() {
    if (acting.current) return;
    acting.current = true;
    try {
      for (let job = queue.current.shift(); job; job = queue.current.shift()) {
        setWaiting(queue.current.map((j) => j.plot));
        const garden = shown.current;
        if (!garden || !stillValid(job, garden)) continue;
        running.current = job; setBusy(job.plot);
        const outcome = await perform(job, garden);
        running.current = null;
        if (outcome === 'lost') queue.current = [];
      }
    } finally { acting.current = false; running.current = null; setBusy(null); setWaiting([]); }
  }
  function enqueue(job: Job) {
    if (offline) {
      toast(job.kind === 'plant' ? 'Cần kết nối mạng để trồng cây.' : job.kind === 'harvest' ? 'Cần kết nối mạng để thu hoạch.' : 'Cần kết nối mạng để chăm cây.', 'info');
      return;
    }
    // The same tap twice (a double tap, or again before the answer): once.
    if ((running.current && sameJob(running.current, job)) || queue.current.some((j) => sameJob(j, job))) return;
    queue.current.push(job);
    if (acting.current) setWaiting(queue.current.map((j) => j.plot));
    void drain();
  }

  function tapPlot(plot: GardenPlot) {
    if (plot.empty) {
      setSelected(null);
      if (tool === 'plant') { if (chosen) enqueue({ kind: 'plant', plot: plot.plot, seed: chosen }); }
      else if (tool) return; // watering or harvesting: an empty plot has nothing to give
      else if (data?.seeds.length) setChoosing(plot.plot);
      else setGettingSeeds(true);
      return;
    }
    if (tool === 'water' || tool === 'tend') {
      if (careOf(plot, tool).done) toast(`${plot.name}: ${careText(plot, tool).toLowerCase()}.`, 'info');
      else enqueue({ kind: tool, plot: plot.plot });
      return;
    }
    if (tool === 'harvest') {
      if (isReady(plot)) enqueue({ kind: 'harvest', plot: plot.plot });
      else toast(`${plot.name} chưa sẵn sàng thu hoạch: ${readyText(plot).toLowerCase()}.`, 'info');
      return;
    }
    if (tool === 'plant') { toast('Chọn một ô trống để trồng.', 'info'); return; }
    setSelected((open) => (open === plot.plot ? null : plot.plot));
  }
  function onDetailAction(plot: PlantedPlot, id: string) {
    setDetail(null);
    enqueue({ kind: id as CareKind | 'harvest', plot: plot.plot });
  }

  if (!data) return error ? <ErrorState error={error} onRetry={() => { setError(null); void load(); }} /> : <LoadingState label="Đang ra vườn…" />;

  const seedCount = data.seeds.reduce((n, x) => n + x.available, 0);
  const coins = data.coins ?? user.coins;
  const tools: Tool[] = [
    { id: 'plant', label: 'Trồng', icon: 'add-circle', color: GREEN, bg: '#E3F5E6', tone: 'leaf', disabled: toolOff('plant', data, offline) },
    { id: 'water', label: CARE.water.short, icon: CARE.water.icon, color: CARE.water.color, bg: CARE.water.bg, tone: CARE.water.tone, disabled: toolOff('water', data, offline) },
    { id: 'tend', label: CARE.tend.short, icon: CARE.tend.icon, color: CARE.tend.color, bg: CARE.tend.bg, tone: CARE.tend.tone, disabled: toolOff('tend', data, offline) },
    { id: 'harvest', label: 'Thu hoạch', icon: 'basket', color: '#A86F00', bg: '#FFF1CC', tone: 'sun', disabled: toolOff('harvest', data, offline) },
  ];
  /** A tool in hand (the open menu closes). "Trồng" asks which seed first, unless there is only one kind. */
  const pickTool = (id: string | null) => {
    setSelected(null);
    if (id !== 'plant') { setTool(id as ToolId | null); setSeed(null); return; }
    if (data.seeds.length === 1) { setSeed(data.seeds[0]); setTool('plant'); } else setPickingSeed(true);
  };
  const ready = (plot: GardenPlot) => targetOf(tool, plot, !!chosen);
  const left = tool ? data.plots.filter(ready).length : 0;
  // Words only while a tool is in hand (and while the pet is away): looking at the garden needs none.
  const hint = tool === 'plant' ? (chosen ? `Chạm ô trống để trồng ${chosen.name}.` : 'Chọn hạt giống, rồi chạm ô trống.')
    : tool === 'harvest' ? `Chạm cây lấp lánh để thu hoạch · còn ${left}`
    : tool ? `Chạm cây để ${CARE[tool].label.toLowerCase()} · còn ${left}`
    : petWalking ? 'Pet đang đi dạo, về nhà sẽ ra vườn chơi.' : null;
  const labelFor = (plot: GardenPlot) => {
    if (plot.empty) return `Ô đất trống ${plot.plot + 1}${tool === 'plant' && chosen ? `, chạm để trồng ${chosen.name}` : ''}`;
    const care = plot.care ? `, ${careText(plot, 'water').toLowerCase()}, ${careText(plot, 'tend').toLowerCase()}` : '';
    const action = tool === 'water' || tool === 'tend' ? (careOf(plot, tool).done ? CARE[tool].done.toLowerCase() : `chạm để ${CARE[tool].label.toLowerCase()}`)
      : tool === 'harvest' ? (isReady(plot) ? 'chạm để thu hoạch' : 'chưa thu hoạch được')
      : tool === 'plant' ? 'đã có cây'
      : selected === plot.plot ? 'đang chọn, chạm để bỏ chọn' : 'chạm để chọn';
    return `${plot.name}${plot.tier_label ? `, ${plot.tier_label}` : ''}, ${plot.stage_label}${isReady(plot) ? '' : `, ${readyText(plot).toLowerCase()}`}${care}, ${action}`;
  };
  const open = detail !== null ? data.plots[detail] : undefined;
  const openPlant = open && !open.empty ? open : null;
  const picked = selected !== null ? data.plots[selected] : undefined;
  const pickedPlant = picked && !picked.empty ? picked : null;
  const pickedActions = pickedPlant && !offline ? plantActions(pickedPlant) : [];
  // Its name and when it is ready, no more: the tier and the rewards are in its detail (i).
  const menu = pickedPlant ? <PlotMenu title={pickedPlant.name} caption={readyText(pickedPlant)}
    actions={pickedActions.map((id) => MENU[id])} iconOnly={wide < ICON_ONLY_BELOW} busy={busy === pickedPlant.plot || waiting.includes(pickedPlant.plot)}
    note={offline ? 'Cần kết nối mạng để chăm cây.' : pickedActions.length ? undefined : 'Hôm nay đã tưới và chăm rồi.'}
    onAction={(id) => enqueue({ kind: id as CareKind | 'harvest', plot: pickedPlant.plot })} onInfo={() => setDetail(pickedPlant.plot)} /> : null;
  // The detail lists what can be done now, like the menu: the harvest (with what the backend says it gives) and the care not done today.
  const detailActions = (plot: PlantedPlot): PlotAction[] => offline ? [] : plantActions(plot).map((id) => (id === 'harvest'
    ? { id, label: 'Thu hoạch', icon: 'basket', color: '#B07800', tone: 'sun', note: plot.harvest ? `+${plot.harvest.exp} EXP · +${plot.harvest.coins} xu` : undefined }
    : { id, label: CARE[id].label, icon: CARE[id].icon, color: CARE[id].color, tone: CARE[id].tone }));

  return (
    <View style={s.fill} testID="garden-screen" onLayout={(e) => { const w = e.nativeEvent.layout.width; setWide((was) => (was === w ? was : w)); }}>
      <GardenWorld plots={data.plots} busy={busy} waiting={waiting} ready={ready} labelFor={labelFor} onPress={tapPlot} top={top + 8 + SEED_CARD} bottom={bottom + DOCK}
        pet={petAway ? null : { id: user.pet, level: user.level }} fx={fx} selected={selected} menu={menu} onPressScene={selected !== null ? () => setSelected(null) : undefined}>
        <View style={[s.top, { top: top + 8 }]} pointerEvents="box-none">
          <View style={s.topRow} pointerEvents="box-none">
            <View style={s.seedCard} accessible accessibilityRole="text" accessibilityLabel={`${coins} xu`} testID="garden-coins">
              <Ionicons name="cash" size={15} color="#C08A1E" />
              <Text style={s.coinsText} numberOfLines={1}>{formatNumber(coins)}</Text>
            </View>
            <View style={s.seedCard} accessible accessibilityRole="text" accessibilityLabel={`Hạt giống: ${seedCount}`} testID="garden-seed-count">
              <Sprout />
              <Text style={s.seedCardText} numberOfLines={1}>{seedCount}</Text>
              <Pressable onPress={() => setGettingSeeds(true)} hitSlop={10} style={({ pressed }) => [s.seedMore, pressed && s.seedMorePressed]} accessibilityRole="button" accessibilityLabel="Nhận thêm hạt giống">
                <Ionicons name="add" size={18} color={t.onPrimary} />
              </Pressable>
            </View>
            <Pressable onPress={() => setShopOpen(true)} style={({ pressed }) => [s.seedCard, s.shopButton, pressed && s.seedMorePressed]} accessibilityRole="button" accessibilityLabel="Mở Cửa hàng" testID="garden-open-shop">
              <Ionicons name="storefront" size={15} color={t.onPrimary} />
              <Text style={s.shopText} numberOfLines={1}>Cửa hàng</Text>
            </Pressable>
          </View>
          {offline ? <Pressable onPress={() => { void load(); }} style={s.offline} accessibilityRole="button" accessibilityLabel="Đang ngoại tuyến, chạm để thử lại">
            <Ionicons name="cloud-offline-outline" size={14} color={t.warning} />
            <Text style={s.offlineText}>Ngoại tuyến · vườn đã lưu. Cần kết nối để trồng và chăm cây.</Text>
          </Pressable> : null}
        </View>
        <View style={[s.dock, { bottom: bottom + 8 }]} pointerEvents="box-none">
          {hint ? <View style={s.hintRow} pointerEvents="box-none">
            <Text style={s.hintText} accessibilityLiveRegion="polite" numberOfLines={1}>{hint}</Text>
            {tool ? <Pressable onPress={() => { setTool(null); setSeed(null); }} hitSlop={10} accessibilityRole="button" accessibilityLabel="Xong" testID="garden-tool-done"
              style={({ pressed }) => [s.done, pressed && s.seedMorePressed]}>
              <Text style={s.doneText}>Xong</Text>
            </Pressable> : null}
          </View> : null}
          <ToolBar tools={tools} active={tool} onChange={pickTool} compact={wide < ICON_ONLY_BELOW} />
        </View>
      </GardenWorld>

      <OptionSheet visible={choosing !== null} title="Trồng hạt giống nào?" onClose={() => setChoosing(null)}>
        {data.seeds.map((x) => <OptionRow key={`${x.id}.${x.variant}`} icon="leaf-outline" label={x.name} description={seedLine(x)}
          onPress={() => { const plot = choosing!; setChoosing(null); setSeed(x); enqueue({ kind: 'plant', plot, seed: x }); }} />)}
      </OptionSheet>
      <OptionSheet visible={pickingSeed} title="Chọn hạt giống để trồng" onClose={() => setPickingSeed(false)}>
        {data.seeds.map((x) => <OptionRow key={`${x.id}.${x.variant}`} icon="leaf-outline" label={x.name} description={seedLine(x)}
          onPress={() => { setPickingSeed(false); setSeed(x); setTool('plant'); }} />)}
      </OptionSheet>
      {/* Where seeds come from: the shop, the pet's walks, and what is already in the inventory. */}
      <OptionSheet visible={gettingSeeds} title="Nhận thêm hạt giống" onClose={() => setGettingSeeds(false)}>
        <OptionRow icon="storefront-outline" label="Cửa hàng hạt giống" description="Mua hạt bằng xu: cây càng hiếm, thu hoạch càng nhiều."
          onPress={() => { setGettingSeeds(false); setShopOpen(true); }} />
        {onOpenExplore ? <OptionRow icon="compass-outline" label="Đến Khám phá" description="Pet có thể mang hạt giống về sau những chuyến khám phá."
          onPress={() => { setGettingSeeds(false); onOpenExplore(); }} /> : null}
        <OptionRow icon="cube-outline" label="Mở Kho đồ" description="Xem hạt giống và các vật phẩm bạn đang có."
          onPress={() => { setGettingSeeds(false); onOpenInventory(); }} />
      </OptionSheet>
      <OptionSheet visible={!!openPlant} title={openPlant?.name ?? ''} onClose={() => setDetail(null)}>
        {openPlant ? <PlotDetail plot={openPlant} onAction={(id) => onDetailAction(openPlant, id)} actions={detailActions(openPlant)}
          note={offline ? 'Cần kết nối mạng để chăm cây.' : undefined} /> : null}
      </OptionSheet>
      <GardenShop visible={shopOpen} onClose={() => setShopOpen(false)} onBought={() => { void load(); onRewarded?.(); }} />
    </View>
  );
}
/** The garden's shadow on its grass, black under a dark panel. */
const SHADOW = (dark: boolean) => (dark ? '#000000' : '#23452A');
const useStyles = makeStyles(({ t, tones, dark }) => StyleSheet.create({
  fill: { flex: 1 },
  top: { position: 'absolute', left: 12, right: 12, gap: 6, alignItems: 'flex-end' },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  coinsText: { color: tones.sun.ink, fontSize: 13, lineHeight: 18, fontWeight: '900', paddingRight: 6 },
  shopButton: { backgroundColor: GREEN, paddingRight: 11 },
  shopText: { color: t.onPrimary, fontSize: 12.5, lineHeight: 18, fontWeight: '800' },
  seedCard: { flexDirection: 'row', alignItems: 'center', gap: 6, height: SEED_CARD, paddingLeft: 9, paddingRight: 4, borderRadius: SEED_CARD / 2, backgroundColor: t.glass,
    shadowColor: SHADOW(dark), shadowOpacity: 0.16, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  seedCardText: { color: tones.leaf.ink, fontSize: 13, lineHeight: 18, fontWeight: '800' },
  seedMore: { width: 26, height: 26, borderRadius: 13, marginLeft: 2, alignItems: 'center', justifyContent: 'center', backgroundColor: GREEN },
  seedMorePressed: { opacity: 0.8, transform: [{ scale: 0.94 }] },
  dock: { position: 'absolute', left: 12, right: 12, gap: 8 },
  offline: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 9, paddingVertical: 6, borderRadius: 12, backgroundColor: t.warningBg },
  offlineText: { flexShrink: 1, color: t.warning, fontSize: 11, lineHeight: 15, fontWeight: '600' },
  hintRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 26 },
  done: { height: 26, paddingHorizontal: 12, borderRadius: 13, justifyContent: 'center', backgroundColor: GREEN },
  doneText: { color: t.onPrimary, fontSize: 12, lineHeight: 16, fontWeight: '800' },
  hintText: { flexShrink: 1, maxWidth: '100%', paddingHorizontal: 12, paddingVertical: 4, borderRadius: 13, overflow: 'hidden', backgroundColor: t.glass, color: tones.leaf.ink, fontSize: 12, lineHeight: 18, fontWeight: '700' },
}));
