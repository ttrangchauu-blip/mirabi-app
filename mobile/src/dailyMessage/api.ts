import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ApiError, NetworkError } from '../api/client';
import { request } from '../screens/main/shared';
import type { IconName } from '../ui/kit';

/**
 * Thông điệp mỗi ngày on the device: server state only. The backend picks the day's message and keeps it
 * (/api/daily-message/today); the app never chooses or makes up one, it shows what the backend gave. One store per
 * signed-in user, so Home's card, the card's screen, Tinh thần and the history always agree.
 *
 * The last day read is kept on this device, so a message already loaded can be read again offline. It is shown as
 * today's only while the device's Vietnam date (the server calendar, UTC+7 without daylight saving) is still that day.
 * Saving is optimistic: the heart turns at once and turns back if the backend says no.
 */
export type DailyCategory = 'RECOVERY' | 'ENERGY' | 'LET_GO' | 'REFLECTION' | 'CONNECTION';
export type DailyMessage = {
  date: string; opened: boolean; opened_at: string | null;
  message: { id: number; code: string; category: DailyCategory; category_label: string; category_icon: string; content: string; saved: boolean; saved_at: string | null };
};
export type DailyHistory = { items: DailyMessage[]; page: number; page_size: number; total: number; has_more: boolean };

/** Each category's name, emoji and drawn symbol (Ionicons), so a category never relies on its colour alone. */
export const CATEGORIES: { id: DailyCategory; label: string; icon: string; symbol: IconName; outline: IconName; decoration: IconName }[] = [
  { id: 'RECOVERY', label: 'Phục hồi', icon: '🌱', symbol: 'leaf', outline: 'leaf-outline', decoration: 'leaf-outline' },
  { id: 'ENERGY', label: 'Năng lượng', icon: '🔥', symbol: 'sunny', outline: 'sunny-outline', decoration: 'sunny-outline' },
  { id: 'LET_GO', label: 'Buông bỏ', icon: '☁️', symbol: 'cloud', outline: 'cloud-outline', decoration: 'cloud-outline' },
  { id: 'REFLECTION', label: 'Nhìn vào trong', icon: '🌙', symbol: 'moon', outline: 'moon-outline', decoration: 'moon-outline' },
  { id: 'CONNECTION', label: 'Kết nối', icon: '❤️', symbol: 'heart', outline: 'heart-outline', decoration: 'heart-outline' },
];
export const categoryOf = (id: string) => CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[0];

/** The server's calendar day (Asia/Ho_Chi_Minh, UTC+7 all year) as the device reckons it. */
export const vietnamDay = (now = Date.now()) => new Date(now + 7 * 3600_000).toISOString().slice(0, 10);

export const isMessage = (v: any): v is DailyMessage => !!v && typeof v.date === 'string' && typeof v.opened === 'boolean'
  && !!v.message && typeof v.message.content === 'string' && typeof v.message.category === 'string';
const isOffline = (e: unknown) => e instanceof NetworkError || (e instanceof TypeError && /network/i.test(e.message));
const cacheKey = (userId: number) => `mirabi.dailyMessage:${userId}`;
const savedKey = (userId: number) => `mirabi.dailyMessage.saved:${userId}`;

/**
 * `failure`: why there is no message to show. 'offline' (nothing kept on this device), 'error' (the request really
 * failed: the backend answered with an error or something that isn't a day's message) or 'unavailable' (the backend says
 * this account doesn't have the feature, e.g. its grade changed on another device: the card is simply not shown).
 */
export type DailyFailure = 'offline' | 'error' | 'unavailable';
type State = { today: DailyMessage | null; loading: boolean; failure: DailyFailure | null; offline: boolean };

/** What went wrong, for the developer: a 404 here usually means a backend without /api/daily-message (not deployed or not restarted). */
function report(what: string, e: unknown) {
  if (!__DEV__) return;
  const detail = e instanceof ApiError ? `${e.status} ${e.code}: ${e.message}` : e instanceof Error ? e.message : String(e);
  console.warn(`[daily-message] ${what} failed (${detail})`);
}
/** Milliseconds until the next Vietnam midnight (plus a second, so the backend's day has turned too). */
export const untilNextVietnamDay = (now = Date.now()) => 86_400_000 - ((now + 7 * 3600_000) % 86_400_000) + 1000;
type Listener = () => void;

class Store {
  state: State = { today: null, loading: false, failure: null, offline: false };
  private listeners = new Set<Listener>();
  /** Told about every day whose saved state changed, so a list on screen updates it in place. */
  private changes = new Set<(day: DailyMessage, final: boolean) => void>();
  private reading: Promise<void> | null = null;
  constructor(private userId: number) {}
  subscribe = (l: Listener) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  onChange = (l: (day: DailyMessage, final: boolean) => void) => { this.changes.add(l); return () => { this.changes.delete(l); }; };
  get = () => this.state;
  private set(next: Partial<State>) { this.state = { ...this.state, ...next }; this.listeners.forEach((l) => l()); }
  private keep(answer: DailyMessage) {
    // Opening is one-way on the backend: a read that left before the opening was recorded (and comes back after it)
    // must not turn the day's card face down again.
    const current = this.state.today;
    const today = current && current.date === answer.date && current.opened && !answer.opened
      ? { ...answer, opened: true, opened_at: current.opened_at } : answer;
    this.set({ today, failure: null, offline: false, loading: false });
    void AsyncStorage.setItem(cacheKey(this.userId), JSON.stringify(today)).catch(() => {});
  }
  /** Today's message from the backend; offline, the copy kept on this device if it is still today's. */
  load(): Promise<void> {
    if (this.reading) return this.reading;
    this.set({ loading: true });
    this.reading = (async () => {
      try {
        const answer = await request('/api/daily-message/today');
        if (isMessage(answer)) this.keep(answer);
        else { report('GET /api/daily-message/today', new Error('the answer is not a day message')); this.set({ loading: false, failure: 'error' }); }
      } catch (e) {
        report('GET /api/daily-message/today', e);
        if (e instanceof ApiError && e.status === 403 && e.code === 'daily_message_unavailable') {
          this.set({ loading: false, offline: false, today: null, failure: 'unavailable' });
          return;
        }
        let cached: DailyMessage | null = null;
        try { const raw = await AsyncStorage.getItem(cacheKey(this.userId)); cached = raw ? JSON.parse(raw) : null; } catch { cached = null; }
        const day = vietnamDay();
        const usable = this.state.today?.date === day ? this.state.today : isMessage(cached) && cached.date === day ? cached : null;
        this.set({ loading: false, offline: !!usable, today: usable, failure: usable ? null : isOffline(e) ? 'offline' : 'error' });
      } finally { this.reading = null; }
    })();
    return this.reading;
  }
  /** Turns the card over (the backend records it; it never picks another message). */
  async open(): Promise<DailyMessage> {
    const answer = await request('/api/daily-message/today/open', { method: 'POST' });
    if (!isMessage(answer)) throw new Error('Không mở được thông điệp');
    this.keep(answer);
    return answer;
  }
  /** Saves or un-saves a day: shown at once, turned back if the backend says no (and the error is passed on). */
  async setSaved(item: DailyMessage, saved: boolean): Promise<DailyMessage> {
    const today = item.date === this.state.today?.date;
    const optimistic: DailyMessage = { ...item, message: { ...item.message, saved, saved_at: saved ? item.message.saved_at ?? new Date().toISOString() : null } };
    this.announce(optimistic, today, false);
    try {
      const path = today ? '/api/daily-message/today/save' : `/api/daily-message/${item.date}/save`;
      const answer = await request(path, { method: saved ? 'POST' : 'DELETE' });
      if (!isMessage(answer)) throw new Error('Không lưu được thông điệp');
      this.announce(answer, today, true);
      return answer;
    } catch (e) {
      this.announce(item, today, true);
      throw e;
    }
  }
  /** `final`: the backend's answer (or the rollback), not the optimistic guess. */
  private announce(day: DailyMessage, today: boolean, final: boolean) {
    if (today) this.keep(day);
    this.changes.forEach((l) => l(day, final));
  }
}

const stores = new Map<number, Store>();
export const dailyStore = (userId: number) => {
  let s = stores.get(userId);
  if (!s) { s = new Store(userId); stores.set(userId, s); }
  return s;
};

/** Today's message for Home, the card's screen and Tinh thần. `enabled` false (not eligible): nothing is asked of the backend. */
export function useDailyMessage(userId: number, enabled = true) {
  const store = dailyStore(userId);
  const state = useSyncExternalStore(store.subscribe, store.get);
  useEffect(() => {
    if (!enabled) return;
    void store.load();
    // Back in the app, maybe on a new day.
    const sub = AppState.addEventListener('change', (next) => { if (next === 'active') void store.load(); });
    // Still on screen at midnight: the new day's card comes face down without leaving the screen.
    let timer: ReturnType<typeof setTimeout>;
    const atMidnight = () => { timer = setTimeout(() => { void store.load(); atMidnight(); }, untilNextVietnamDay()); };
    atMidnight();
    return () => { sub.remove(); clearTimeout(timer); };
  }, [store, enabled]);
  // A day kept from before midnight: read the new one (once per stale day, so a phone offline doesn't keep asking).
  const staleDay = state.today && state.today.date !== vietnamDay() ? state.today.date : null;
  useEffect(() => { if (enabled && staleDay) void store.load(); }, [enabled, staleDay, store]);
  const open = useCallback(() => store.open(), [store]);
  const setSaved = useCallback((item: DailyMessage, saved: boolean) => store.setSaved(item, saved), [store]);
  const reload = useCallback(() => store.load(), [store]);
  return { ...state, today: enabled ? state.today : null, open, setSaved, reload };
}

export async function fetchHistory(userId: number, params: { page?: number; category?: DailyCategory | null; savedOnly?: boolean }): Promise<DailyHistory & { offline?: boolean }> {
  const query = new URLSearchParams({ page: String(params.page ?? 1), page_size: '20' });
  if (params.category) query.set('category', params.category);
  if (params.savedOnly) query.set('saved_only', 'true');
  const cacheable = (params.page ?? 1) === 1 && !params.category && params.savedOnly;
  try {
    const answer = await request(`/api/daily-message/history?${query.toString()}`) as DailyHistory;
    if (!answer || !Array.isArray(answer.items) || !answer.items.every(isMessage)) throw new Error('Không đọc được danh sách thông điệp');
    if (cacheable) void AsyncStorage.setItem(savedKey(userId), JSON.stringify(answer)).catch(() => {});
    return answer;
  } catch (e) {
    // "Đã lưu" can still be read offline from the last list that was loaded.
    if (cacheable) {
      try { const raw = await AsyncStorage.getItem(savedKey(userId)); if (raw) return { ...JSON.parse(raw), offline: true }; } catch { /* nothing kept */ }
    }
    throw e;
  }
}

/**
 * The history (cards already opened, newest first) or only the saved ones, a page at a time, by category if wanted.
 * Saving or un-saving anywhere updates it in place; in "Đã lưu" an un-saved day leaves the list.
 */
export function useDailyHistory(userId: number, savedOnly: boolean, category: DailyCategory | null) {
  const [items, setItems] = useState<DailyMessage[]>([]);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [offline, setOffline] = useState(false);
  const read = useRef(0);
  const load = useCallback(async (nextPage: number) => {
    const id = ++read.current;
    setLoading(true);
    try {
      const answer = await fetchHistory(userId, { page: nextPage, category, savedOnly });
      if (id !== read.current) return;
      setItems((current) => (nextPage === 1 ? answer.items : [...current, ...answer.items.filter((i) => !current.some((c) => c.date === i.date))]));
      setPage(nextPage); setMore(answer.has_more); setFailed(false); setOffline(!!answer.offline);
    } catch {
      if (id === read.current) setFailed(true);
    } finally { if (id === read.current) setLoading(false); }
  }, [userId, category, savedOnly]);
  useEffect(() => { setItems([]); void load(1); }, [load]);
  const shown = useRef(items);
  shown.current = items;
  // An un-saved day leaves "Đã lưu" only once the backend agreed, so a failed un-save finds it still there; a day saved
  // elsewhere (today's card, while this list stays mounted under it) joins the list once the backend has kept it.
  useEffect(() => dailyStore(userId).onChange((day, final) => {
    const listed = shown.current.some((i) => i.date === day.date);
    if (!listed) { if (savedOnly && final && day.message.saved) void load(1); return; }
    setItems((current) => (savedOnly && !day.message.saved && final ? current.filter((i) => i.date !== day.date)
      : current.map((i) => (i.date === day.date ? day : i))));
  }), [userId, savedOnly, load]);
  return { items, loading, failed, offline, more, reload: () => load(1), loadMore: () => load(page + 1) };
}
