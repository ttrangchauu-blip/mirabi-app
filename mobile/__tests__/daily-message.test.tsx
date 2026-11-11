import React from 'react';
import { processColor, Share, StyleSheet, TextInput } from 'react-native';
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import * as Sharing from 'expo-sharing';
import { LanguageProvider } from '../src/i18n';
import { dailyMessageEligible } from '../src/dailyMessage/access';
import { categoryOf, type DailyMessage, untilNextVietnamDay, vietnamDay } from '../src/dailyMessage/api';
import { useDailyMessageDeepLink } from '../src/dailyMessage/useDailyMessageDeepLink';
import { nextReminder, REMINDER_BODY, useDailyMessageReminder } from '../src/dailyMessage/useDailyMessageReminder';
import { DailyMessageScreen } from '../src/screens/dailyMessage/DailyMessageScreen';
import { CardFace } from '../src/screens/dailyMessage/MessageCard';
import { DailyMessageHistoryScreen } from '../src/screens/dailyMessage/HistoryScreen';
import { DailyMessageHomeCard } from '../src/screens/dailyMessage/HomeCard';
import { SpaceSwitcher } from '../src/screens/life/LifeHub';
import { SpiritSpace } from '../src/screens/life/SpiritSpace';
import { spacesFor } from '../src/screens/life/spaces';
import { NotificationSettingsScreen } from '../src/screens/main/AppSettingsScreens';
import { DEFAULT_NOTIFICATIONS } from '../src/settings/accountSettings';
import { ConfirmProvider } from '../src/ui/ConfirmDialog';
import { THEME_KEY, ThemeProvider, themes } from '../src/ui/theme';
import { ToastProvider } from '../src/ui/Toast';
import { deferred, mockServer, networkDown } from '../test/mockServer';

jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(async () => true), shareAsync: jest.fn(async () => {}) }));
jest.mock('react-native-view-shot', () => ({ captureRef: jest.fn(async () => 'file:///tmp/daily-card.png'), releaseCapture: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const N = Notifications as jest.Mocked<typeof Notifications>;
const S = Sharing as jest.Mocked<typeof Sharing>;
const wrap = (node: React.ReactNode) => render(<ThemeProvider><LanguageProvider><ToastProvider><ConfirmProvider>{node}</ConfirmProvider></ToastProvider></LanguageProvider></ThemeProvider>);
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const PET = { id: 'fox', level: 2 };
const CONTENT = 'Nếu hôm nay có quá nhiều việc, thử chọn một việc thực sự quan trọng và làm nó trước.';
const day = (over: Partial<DailyMessage> = {}, saved = false): DailyMessage => ({
  date: vietnamDay(), opened: false, opened_at: null,
  message: { id: 7, code: 'ENERGY_003', category: 'ENERGY', category_label: 'Năng lượng', category_icon: '🔥', content: CONTENT, saved, saved_at: saved ? '2026-11-11T02:00:00Z' : null },
  ...over,
});
const opened = (saved = false) => day({ opened: true, opened_at: '2026-11-11T01:00:00Z' }, saved);
const page = (items: DailyMessage[], more = false) => ({ status: 200, body: { items, page: 1, page_size: 20, total: items.length, has_more: more } });
const SAVED = 'GET /api/daily-message/history?page=1&page_size=20&saved_only=true';
// Every test its own user: the store of today's message is one per user.
let uid = 500;

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.clearAllMocks();
  N.getPermissionsAsync.mockResolvedValue({ granted: true, status: 'granted', canAskAgain: true } as any);
  N.scheduleNotificationAsync.mockResolvedValue('reminder-1');
  S.isAvailableAsync.mockResolvedValue(true);
  uid += 1;
});

describe('who has Thông điệp mỗi ngày', () => {
  it('grade 10 and up only, and nobody without a grade', () => {
    for (const g of ['grade10', 'grade11', 'grade12', 'university', 'adult']) expect(dailyMessageEligible({ school_grade: g })).toBe(true);
    for (const g of ['grade9', 'grade1', 'preschool', null, undefined]) expect(dailyMessageEligible({ school_grade: g as any })).toBe(false);
  });
});

describe('Home: Thông điệp hôm nay', () => {
  it('UNOPENED: only says something small is waiting, beside the pet; no category, no words of the message', async () => {
    mockServer({ 'GET /api/daily-message/today': { status: 200, body: day() } });
    const onOpen = jest.fn();
    wrap(<DailyMessageHomeCard userId={uid} pet={PET} onOpen={onOpen} />);
    await flush();
    expect(screen.getByTestId('daily-message-card-UNOPENED')).toBeTruthy();
    expect(screen.getByText('✨ Thông điệp hôm nay')).toBeTruthy();
    expect(screen.getByText('Một điều nhỏ đang chờ bạn.')).toBeTruthy();
    expect(screen.getByText('Khám phá')).toBeTruthy();
    expect(screen.queryByText(/Năng lượng/i)).toBeNull();
    expect(screen.queryByText(new RegExp(CONTENT.slice(0, 20)))).toBeNull();
    fireEvent.press(screen.getByLabelText('Khám phá thông điệp hôm nay. Một điều nhỏ đang chờ bạn.'));
    expect(onOpen).toHaveBeenCalled();
  });

  it('OPENED: the category, up to three lines of the message, "Thông điệp hôm nay" and Xem lại', async () => {
    mockServer({ 'GET /api/daily-message/today': { status: 200, body: opened() } });
    const onOpen = jest.fn();
    wrap(<DailyMessageHomeCard userId={uid} pet={PET} onOpen={onOpen} />);
    await flush();
    expect(screen.getByTestId('daily-message-card-OPENED')).toBeTruthy();
    expect(screen.getByText('Năng lượng')).toBeTruthy();
    const preview = screen.getByTestId('daily-message-preview');
    expect(preview.props.numberOfLines).toBe(3);
    expect(preview.props.children).toEqual(['“', CONTENT, '”']);
    expect(screen.getByText('Thông điệp hôm nay')).toBeTruthy();
    expect(screen.getByText('Xem lại')).toBeTruthy();
    expect(screen.queryByText('Một điều nhỏ đang chờ bạn.')).toBeNull();
    fireEvent.press(screen.getByTestId('daily-message-card'));
    expect(onOpen).toHaveBeenCalled();
  });

  it('a backend that says the account has no daily message (403): no card, no error', async () => {
    mockServer({ 'GET /api/daily-message/today': { status: 403, body: { detail: 'no', code: 'daily_message_unavailable' } } });
    wrap(<DailyMessageHomeCard userId={uid} pet={PET} onOpen={() => {}} />);
    await flush();
    expect(screen.queryByTestId('daily-message-card')).toBeNull();
    expect(screen.queryByTestId('daily-message-failure')).toBeNull();
  });

  it('a backend without the feature (404, e.g. not restarted) is a real error with Thử lại, logged for the developer', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockServer({ 'GET /api/daily-message/today': { status: 404, body: { detail: 'Not Found' } } });
    wrap(<DailyMessageHomeCard userId={uid} pet={PET} onOpen={() => {}} />);
    await flush();
    expect(screen.getByText('Chưa thể tải thông điệp hôm nay')).toBeTruthy();
    expect(screen.getByText('Thử lại')).toBeTruthy();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('404'));
    warn.mockRestore();
  });

  it('a quiet skeleton while loading, never a big spinner or a blank card', async () => {
    const answer = deferred<any>();
    mockServer({ 'GET /api/daily-message/today': () => answer.promise });
    wrap(<DailyMessageHomeCard userId={uid} pet={PET} onOpen={() => {}} />);
    await flush();
    expect(screen.getByTestId('daily-message-skeleton')).toBeTruthy();
    await act(async () => { answer.resolve({ status: 200, body: day() }); });
    await flush();
    expect(screen.queryByTestId('daily-message-skeleton')).toBeNull();
  });

  it('an error says so with Thử lại, and never shows a made-up message', async () => {
    let calls = 0;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockServer({ 'GET /api/daily-message/today': () => (++calls === 1 ? { status: 500, body: { detail: 'down' } } : { status: 200, body: day() }) });
    wrap(<DailyMessageHomeCard userId={uid} pet={PET} onOpen={() => {}} />);
    await flush();
    expect(screen.getByText('Chưa thể tải thông điệp hôm nay')).toBeTruthy();
    expect(screen.getByText('Thử lại sau một chút nhé.')).toBeTruthy();
    expect(screen.queryByText(CONTENT)).toBeNull();
    fireEvent.press(screen.getByText('Thử lại'));
    await flush();
    // Thử lại asked the backend again: the card is the backend's, not one made up here.
    expect(calls).toBe(2);
    expect(screen.getByText('Một điều nhỏ đang chờ bạn.')).toBeTruthy();
    warn.mockRestore();
  });

  it('offline with nothing kept on the phone, it asks for a connection', async () => {
    mockServer({ 'GET /api/daily-message/today': networkDown() });
    wrap(<DailyMessageHomeCard userId={uid} pet={PET} onOpen={() => {}} />);
    await flush();
    expect(screen.getByText('Bạn đang offline. Kết nối mạng để nhận thông điệp hôm nay.')).toBeTruthy();
  });
});

describe('the card of the day', () => {
  it('the pet waits with a bubble; tapping the card records the opening and shows the message the backend chose', async () => {
    const server = mockServer({
      'GET /api/daily-message/today': { status: 200, body: day() },
      'POST /api/daily-message/today/open': { status: 200, body: opened() },
    });
    wrap(<DailyMessageScreen userId={uid} pet={PET} onBack={() => {}} />);
    await flush();
    expect(screen.getByText('Mình có một món quà nhỏ dành cho bạn hôm nay ✨')).toBeTruthy();
    expect(screen.getByText('Chạm để khám phá')).toBeTruthy();
    expect(screen.queryByTestId('daily-message-content')).toBeNull();
    fireEvent.press(screen.getByLabelText('Khám phá thông điệp hôm nay'));
    await flush();
    expect(screen.getByTestId('daily-message-content').props.children).toBe(CONTENT);
    expect(screen.getByText('NĂNG LƯỢNG')).toBeTruthy();
    expect(screen.queryByText('Mình có một món quà nhỏ dành cho bạn hôm nay ✨')).toBeNull();
    // Nothing was picked on the phone: only today's read and the opening went to the backend.
    expect(server.calls.filter((c) => c.path.startsWith('/api/daily-message')).map((c) => `${c.method} ${c.path}`))
      .toEqual(['GET /api/daily-message/today', 'POST /api/daily-message/today/open']);
    // No reward of any kind on the card.
    for (const word of ['EXP', 'streak', 'Chuỗi', 'Nhận thưởng']) expect(screen.queryByText(new RegExp(word))).toBeNull();
  });

  it('a card opened before shows its message at once, without the turn', async () => {
    const server = mockServer({ 'GET /api/daily-message/today': { status: 200, body: opened() } });
    wrap(<DailyMessageScreen userId={uid} pet={PET} onBack={() => {}} />);
    await flush();
    expect(screen.getByTestId('daily-message-content').props.children).toBe(CONTENT);
    expect(server.callsTo('POST /api/daily-message/today/open')).toHaveLength(0);
  });

  it('if the opening fails the card stays face down', async () => {
    mockServer({ 'GET /api/daily-message/today': { status: 200, body: day() }, 'POST /api/daily-message/today/open': networkDown() });
    wrap(<DailyMessageScreen userId={uid} pet={PET} onBack={() => {}} />);
    await flush();
    fireEvent.press(screen.getByTestId('daily-message-back'));
    await flush();
    expect(screen.queryByTestId('daily-message-content')).toBeNull();
    expect(screen.getByText('Chưa mở được thông điệp. Bạn thử lại nhé.')).toBeTruthy();
  });

  it('a 45-word message is shown whole, never cut', async () => {
    const long = Array.from({ length: 45 }, (_, i) => (i % 9 === 8 ? 'ngày.' : 'một')).join(' ');
    mockServer({ 'GET /api/daily-message/today': { status: 200, body: { ...opened(), message: { ...opened().message, content: long } } } });
    wrap(<DailyMessageScreen userId={uid} pet={PET} onBack={() => {}} />);
    await flush();
    const text = screen.getByTestId('daily-message-content');
    expect(text.props.children).toBe(long);
    expect(text.props.numberOfLines).toBeUndefined();
  });

  it('opened, the screen is for reading: pet, a paper card (category, message left-aligned, short date) and one light action bar', async () => {
    mockServer({ 'GET /api/daily-message/today': { status: 200, body: opened() } });
    wrap(<DailyMessageScreen userId={uid} pet={PET} onBack={() => {}} />);
    await flush();
    const face = screen.getByTestId('daily-message-face');
    const style = StyleSheet.flatten(face.props.style);
    // Its height follows the text: no fixed height, only a modest floor.
    expect(style.height).toBeUndefined();
    expect(style.minHeight).toBeLessThanOrEqual(220);
    const text = StyleSheet.flatten(screen.getByTestId('daily-message-content').props.style);
    expect(text.textAlign).toBe('left');
    expect(['Nunito_500Medium', 'Nunito_600SemiBold']).toContain(text.fontFamily);
    expect(within(face).getByText('NĂNG LƯỢNG')).toBeTruthy();
    expect(within(face).getByText(/^\d{1,2} tháng \d{1,2}, \d{4}$/)).toBeTruthy();
    expect(within(face).queryByText(/^Thứ|Chủ nhật/)).toBeNull();
    const bar = within(screen.getByTestId('daily-message-actions'));
    expect(bar.getByText('Lưu')).toBeTruthy();
    expect(bar.getByText('Chia sẻ')).toBeTruthy();
    // Nothing to write and no bubble while reading.
    expect(screen.UNSAFE_queryAllByType(TextInput)).toHaveLength(0);
    expect(screen.queryByText('Mình có một món quà nhỏ dành cho bạn hôm nay ✨')).toBeNull();
    expect(screen.queryByText(/phản tư|nhật ký|cảm xúc/i)).toBeNull();
  });

  it('the five categories share one card: the same parts, only the symbol, name and colours change', () => {
    const shapes = (['RECOVERY', 'ENERGY', 'LET_GO', 'REFLECTION', 'CONNECTION'] as const).map((category) => {
      const view = wrap(<CardFace width={320} day={{ ...opened(), message: { ...opened().message, category } }} />);
      const face = within(screen.getByTestId('daily-message-face'));
      expect(face.getByText(categoryOf(category).label.toUpperCase())).toBeTruthy();
      expect(face.getByTestId('daily-message-content').props.children).toBe(CONTENT);
      // The tree's skeleton: element types and test ids, without texts, icons or colours.
      const skeleton = (node: any): string => (!node || typeof node === 'string' ? ''
        : Array.isArray(node) ? node.map(skeleton).join(',')
          : `${node.type}${node.props?.testID ? `#${node.props.testID}` : ''}(${(node.children ?? []).map(skeleton).join(',')})`);
      const shape = skeleton(screen.toJSON());
      view.unmount();
      return shape;
    });
    expect(new Set(shapes).size).toBe(1);
  });

  it('♡ Lưu turns at once, then stays once the backend agrees, with a light notice', async () => {
    const answer = deferred<any>();
    mockServer({ 'GET /api/daily-message/today': { status: 200, body: opened() }, 'POST /api/daily-message/today/save': () => answer.promise });
    wrap(<DailyMessageScreen userId={uid} pet={PET} onBack={() => {}} />);
    await flush();
    fireEvent.press(screen.getByLabelText('Lưu thông điệp'));
    await flush();
    expect(screen.getByText('Đã lưu')).toBeTruthy(); // before the backend has answered
    await act(async () => { answer.resolve({ status: 200, body: opened(true) }); });
    await flush();
    expect(screen.getByText('Đã lưu')).toBeTruthy();
    expect(screen.getByText('Đã lưu vào Thông điệp của tôi')).toBeTruthy();
  });

  it('if saving fails the heart turns back and a quiet notice says so', async () => {
    mockServer({ 'GET /api/daily-message/today': { status: 200, body: opened() }, 'POST /api/daily-message/today/save': { status: 500, body: { detail: 'down' } } });
    wrap(<DailyMessageScreen userId={uid} pet={PET} onBack={() => {}} />);
    await flush();
    fireEvent.press(screen.getByLabelText('Lưu thông điệp'));
    await flush();
    expect(screen.getByText('Lưu')).toBeTruthy();
    expect(screen.getByText('Chưa lưu được. Bạn thử lại nhé.')).toBeTruthy();
  });

  it('↗ Chia sẻ sends a picture of the share card through the native share sheet, with nothing personal on it', async () => {
    mockServer({ 'GET /api/daily-message/today': { status: 200, body: opened() } });
    wrap(<DailyMessageScreen userId={uid} pet={PET} onBack={() => {}} />);
    await flush();
    // The share card holds Mirabi, the category and the message: no name, grade, streak or account detail.
    // (It is drawn out of sight and hidden from screen readers: it exists only to be captured.)
    const hidden = { includeHiddenElements: true };
    const card = within(screen.getByTestId('daily-message-share-card', hidden));
    expect(card.getByText('MIRABI', hidden)).toBeTruthy();
    expect(card.getByText('NĂNG LƯỢNG', hidden)).toBeTruthy();
    expect(card.getByText(`“${CONTENT}”`, hidden)).toBeTruthy();
    expect(card.queryAllByText(/Aqua|Lớp|grade|EXP|chuỗi|@/i, hidden)).toHaveLength(0);
    fireEvent.press(screen.getByLabelText('Chia sẻ thông điệp'));
    await flush();
    expect(S.shareAsync).toHaveBeenCalledWith('file:///tmp/daily-card.png', expect.objectContaining({ mimeType: 'image/png' }));
  });

  it('where a picture cannot be shared, the message goes as text through the system', async () => {
    S.isAvailableAsync.mockResolvedValue(false);
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as any);
    mockServer({ 'GET /api/daily-message/today': { status: 200, body: opened() } });
    wrap(<DailyMessageScreen userId={uid} pet={PET} onBack={() => {}} />);
    await flush();
    fireEvent.press(screen.getByLabelText('Chia sẻ thông điệp'));
    await flush();
    expect(share).toHaveBeenCalledWith({ message: `“${CONTENT}”\n— Mirabi` });
  });

  it('a message already loaded can be read again offline the same day; yesterday\'s never stands in for today', async () => {
    await AsyncStorage.setItem(`mirabi.dailyMessage:${uid}`, JSON.stringify(opened()));
    mockServer({ 'GET /api/daily-message/today': networkDown() });
    const first = wrap(<DailyMessageScreen userId={uid} pet={PET} onBack={() => {}} />);
    await flush();
    expect(screen.getByTestId('daily-message-content').props.children).toBe(CONTENT);
    expect(screen.getByText('Đang xem bản đã tải trên máy này.')).toBeTruthy();
    first.unmount();
    uid += 1;
    await AsyncStorage.setItem(`mirabi.dailyMessage:${uid}`, JSON.stringify({ ...opened(), date: '2020-01-01' }));
    wrap(<DailyMessageScreen userId={uid} pet={PET} onBack={() => {}} />);
    await flush();
    expect(screen.queryByTestId('daily-message-content')).toBeNull();
    expect(screen.getByText('Bạn đang offline. Kết nối mạng để nhận thông điệp hôm nay.')).toBeTruthy();
  });

  it('a day opened from the history shows its message, and saving it goes to that day', async () => {
    const past = { ...opened(), date: '2026-11-09' };
    const server = mockServer({ 'POST /api/daily-message/2026-11-09/save': { status: 200, body: { ...past, message: { ...past.message, saved: true } } } });
    wrap(<DailyMessageScreen userId={uid} pet={PET} entry={past} onBack={() => {}} />);
    await flush();
    expect(screen.getByTestId('daily-message-content').props.children).toBe(CONTENT);
    fireEvent.press(screen.getByLabelText('Lưu thông điệp'));
    await flush();
    expect(server.callsTo('POST /api/daily-message/2026-11-09/save')).toHaveLength(1);
    expect(screen.getByText('Đã lưu')).toBeTruthy();
    expect(server.callsTo('GET /api/daily-message/today')).toHaveLength(0);
  });
});

describe('Thông điệp của tôi', () => {
  it('lists what was kept; un-saving takes it off once the backend agrees, and tapping one opens it', async () => {
    const server = mockServer({
      [SAVED]: page([{ ...opened(true), date: '2026-11-09' }]),
      'DELETE /api/daily-message/2026-11-09/save': { status: 200, body: { ...opened(false), date: '2026-11-09' } },
    });
    const onOpenDay = jest.fn();
    wrap(<DailyMessageHistoryScreen userId={uid} pet={PET} onBack={() => {}} onOpenDay={onOpenDay} />);
    await flush();
    expect(screen.getByText('Thông điệp của tôi')).toBeTruthy();
    expect(screen.getByText('Những điều bạn muốn giữ lại.')).toBeTruthy();
    expect(screen.getByText('09/11/2026')).toBeTruthy();
    fireEvent.press(screen.getByTestId('daily-history-2026-11-09'));
    expect(onOpenDay).toHaveBeenCalledWith(expect.objectContaining({ date: '2026-11-09' }));
    fireEvent.press(screen.getByLabelText('Bỏ lưu thông điệp'));
    await flush();
    expect(server.callsTo('DELETE /api/daily-message/2026-11-09/save')).toHaveLength(1);
    expect(screen.queryByTestId('daily-history-2026-11-09')).toBeNull();
  });

  it('a failed un-save leaves the message on the list', async () => {
    mockServer({ [SAVED]: page([{ ...opened(true), date: '2026-11-09' }]), 'DELETE /api/daily-message/2026-11-09/save': { status: 500, body: { detail: 'down' } } });
    wrap(<DailyMessageHistoryScreen userId={uid} pet={PET} onBack={() => {}} onOpenDay={() => {}} />);
    await flush();
    fireEvent.press(screen.getByLabelText('Bỏ lưu thông điệp'));
    await flush();
    expect(screen.getByTestId('daily-history-2026-11-09')).toBeTruthy();
    expect(screen.getByLabelText('Bỏ lưu thông điệp')).toBeTruthy();
  });

  it('Đã nhận lists every card opened; the chips filter by category on the backend', async () => {
    const reflection = { ...opened(), date: '2026-11-08', message: { ...opened().message, category: 'REFLECTION' as const, category_label: 'Nhìn vào trong', content: 'Điều gì hôm nay thực sự đáng để bạn dành thời gian?' } };
    mockServer({
      [SAVED]: page([]),
      'GET /api/daily-message/history?page=1&page_size=20': page([{ ...opened(), date: '2026-11-10' }, reflection]),
      'GET /api/daily-message/history?page=1&page_size=20&category=REFLECTION': page([reflection]),
    });
    wrap(<DailyMessageHistoryScreen userId={uid} pet={PET} onBack={() => {}} onOpenDay={() => {}} />);
    await flush();
    fireEvent.press(screen.getByText('Đã nhận'));
    await flush();
    expect(screen.getByTestId('daily-history-2026-11-10')).toBeTruthy();
    fireEvent.press(screen.getByText('🌙 Nhìn vào trong'));
    await flush();
    expect(screen.queryByTestId('daily-history-2026-11-10')).toBeNull();
    expect(screen.getByText('Điều gì hôm nay thực sự đáng để bạn dành thời gian?')).toBeTruthy();
  });

  it('pages: Xem thêm asks for the next page instead of loading everything', async () => {
    const server = mockServer({
      [SAVED]: page([{ ...opened(true), date: '2026-11-09' }], true),
      'GET /api/daily-message/history?page=2&page_size=20&saved_only=true': page([{ ...opened(true), date: '2026-10-01' }]),
    });
    wrap(<DailyMessageHistoryScreen userId={uid} pet={PET} onBack={() => {}} onOpenDay={() => {}} />);
    await flush();
    fireEvent.press(screen.getByText('Xem thêm'));
    await flush();
    expect(server.callsTo('GET /api/daily-message/history?page=2&page_size=20&saved_only=true')).toHaveLength(1);
    expect(screen.getByTestId('daily-history-2026-10-01')).toBeTruthy();
  });

  it('nothing saved yet: the pet and a kind line, never a blank screen', async () => {
    mockServer({ [SAVED]: page([]) });
    wrap(<DailyMessageHistoryScreen userId={uid} pet={PET} onBack={() => {}} onOpenDay={() => {}} />);
    await flush();
    expect(screen.getByTestId('daily-history-empty')).toBeTruthy();
    expect(screen.getByText('Chưa có thông điệp nào được lưu')).toBeTruthy();
    expect(screen.getByText('Những thông điệp bạn muốn giữ lại sẽ xuất hiện ở đây.')).toBeTruthy();
  });

  it('an answer it cannot read offers Thử lại; the saved list once loaded can be read offline', async () => {
    mockServer({ [SAVED]: { status: 200, body: [] } });
    const first = wrap(<DailyMessageHistoryScreen userId={uid} pet={PET} onBack={() => {}} onOpenDay={() => {}} />);
    await flush();
    expect(screen.getByText('Thử lại')).toBeTruthy();
    first.unmount();
    mockServer({ [SAVED]: page([{ ...opened(true), date: '2026-11-09' }]) });
    const second = wrap(<DailyMessageHistoryScreen userId={uid} pet={PET} onBack={() => {}} onOpenDay={() => {}} />);
    await flush();
    second.unmount();
    mockServer({ [SAVED]: networkDown() });
    wrap(<DailyMessageHistoryScreen userId={uid} pet={PET} onBack={() => {}} onOpenDay={() => {}} />);
    await flush();
    expect(screen.getByTestId('daily-history-2026-11-09')).toBeTruthy();
    expect(screen.getByText('Đang xem bản đã tải trên máy này.')).toBeTruthy();
  });
});

describe('Cuộc sống → Tinh thần', () => {
  it('is a fifth place only for users who have the daily message', () => {
    expect(spacesFor(false).map((x) => x.id)).toEqual(['home', 'garden', 'explore', 'friends']);
    expect(spacesFor(true).map((x) => x.id)).toEqual(['home', 'garden', 'explore', 'friends', 'spirit']);
    wrap(<SpaceSwitcher space="spirit" onChange={() => {}} spaces={spacesFor(true)} />);
    expect(screen.getByLabelText('Tinh thần').props.accessibilityState.selected).toBe(true);
  });

  it('holds today\'s card and Thông điệp của tôi (the last three saved, Xem tất cả), and no reflection journal', async () => {
    const savedDays = ['2026-11-09', '2026-11-08', '2026-11-07', '2026-11-06'].map((date) => ({ ...opened(true), date }));
    mockServer({ 'GET /api/daily-message/today': { status: 200, body: day() }, [SAVED]: page(savedDays) });
    const onOpenMine = jest.fn();
    const onOpenDay = jest.fn();
    wrap(<SpiritSpace userId={uid} pet={PET} top={0} onOpenToday={() => {}} onOpenMine={onOpenMine} onOpenDay={onOpenDay} />);
    await flush();
    expect(screen.getByText('Một điều nhỏ đang chờ bạn.')).toBeTruthy();
    expect(screen.getByText('Thông điệp của tôi')).toBeTruthy();
    expect(screen.getByTestId('daily-history-2026-11-07')).toBeTruthy();
    expect(screen.queryByTestId('daily-history-2026-11-06')).toBeNull();
    fireEvent.press(screen.getByTestId('daily-history-2026-11-09'));
    expect(onOpenDay).toHaveBeenCalledWith(expect.objectContaining({ date: '2026-11-09' }));
    fireEvent.press(screen.getByText('Xem tất cả →'));
    expect(onOpenMine).toHaveBeenCalled();
    expect(screen.queryByText(/phản tư/i)).toBeNull();
    expect(screen.queryByText(/nhật ký/i)).toBeNull();
  });

  it('nothing saved yet: a quiet line, still with Xem tất cả', async () => {
    mockServer({ 'GET /api/daily-message/today': { status: 200, body: day() }, [SAVED]: page([]) });
    wrap(<SpiritSpace userId={uid} pet={PET} top={0} onOpenToday={() => {}} onOpenMine={() => {}} onOpenDay={() => {}} />);
    await flush();
    expect(screen.getByText('Những thông điệp bạn lưu sẽ xuất hiện ở đây.')).toBeTruthy();
    expect(screen.getByText('Xem tất cả →')).toBeTruthy();
  });

  it('opened from Tinh thần: back on Tinh thần the card is OPENED at once, before any reload answers', async () => {
    // The backend keeps the opening: reads after it say opened. The read made on coming back is held, to show the
    // card is OPENED from the store's own update, not because something was fetched again.
    let isOpen = false;
    let reads = 0;
    const held = deferred<any>();
    const server = mockServer({
      'GET /api/daily-message/today': () => (++reads === 1 ? { status: 200, body: isOpen ? opened() : day() } : held.promise),
      'POST /api/daily-message/today/open': () => { isOpen = true; return { status: 200, body: opened() }; },
      [SAVED]: page([]),
    });
    function Flow() {
      const [overlay, setOverlay] = React.useState(false);
      return overlay
        ? <DailyMessageScreen userId={uid} pet={PET} onBack={() => setOverlay(false)} />
        : <SpiritSpace userId={uid} pet={PET} top={0} onOpenToday={() => setOverlay(true)} onOpenMine={() => {}} onOpenDay={() => {}} />;
    }
    wrap(<Flow />);
    await flush();
    expect(screen.getByTestId('daily-message-card-UNOPENED')).toBeTruthy();
    fireEvent.press(screen.getByTestId('daily-message-card'));
    await flush();
    fireEvent.press(screen.getByLabelText('Khám phá thông điệp hôm nay'));
    await flush();
    expect(screen.getByTestId('daily-message-content').props.children).toBe(CONTENT);
    fireEvent.press(screen.getByLabelText('Quay lại'));
    await flush();
    expect(screen.getByTestId('daily-message-card-OPENED')).toBeTruthy();
    expect(screen.queryByText('Một điều nhỏ đang chờ bạn.')).toBeNull();
    // Xem lại: straight to the message, no turn to replay, nothing new asked of the backend.
    fireEvent.press(screen.getByTestId('daily-message-card'));
    await flush();
    expect(screen.getByTestId('daily-message-content').props.children).toBe(CONTENT);
    expect(screen.queryByTestId('daily-message-back')).toBeNull();
    // Only the opening was sent; the other reads are the screens' own refreshes, none of them opens or picks anything.
    const daily = server.calls.filter((c) => c.path.startsWith('/api/daily-message/today'));
    expect(daily.filter((c) => c.method === 'POST').map((c) => c.path)).toEqual(['/api/daily-message/today/open']);
    // A read that left before the opening and answers "not opened" afterwards doesn't turn the card face down.
    await act(async () => { held.resolve({ status: 200, body: day() }); });
    await flush();
    expect(screen.getByTestId('daily-message-content').props.children).toBe(CONTENT);
    fireEvent.press(screen.getByLabelText('Quay lại'));
    await flush();
    expect(screen.getByTestId('daily-message-card-OPENED')).toBeTruthy();
  });

  it('a new day: at Vietnam midnight the card comes back UNOPENED with the backend\'s new message', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-11T10:00:00Z') }); // 17:00 in Vietnam
    try {
      let serverDay = opened();
      const next = { ...day({ date: '2026-11-12' }), message: { ...day().message, id: 8, code: 'LET_GO_010', category: 'LET_GO' as const, content: 'Một câu khác cho ngày mới.' } };
      mockServer({ 'GET /api/daily-message/today': () => ({ status: 200, body: serverDay }) });
      wrap(<DailyMessageHomeCard userId={uid} pet={PET} onOpen={() => {}} />);
      await act(async () => { await jest.advanceTimersByTimeAsync(50); });
      expect(screen.getByTestId('daily-message-card-OPENED')).toBeTruthy();
      serverDay = next;
      await act(async () => { await jest.advanceTimersByTimeAsync(untilNextVietnamDay(Date.now()) + 50); });
      expect(screen.getByTestId('daily-message-card-UNOPENED')).toBeTruthy();
      expect(screen.getByText('Một điều nhỏ đang chờ bạn.')).toBeTruthy();
    } finally { jest.useRealTimers(); }
  });

  it('untilNextVietnamDay lands just after midnight UTC+7', () => {
    const at = Date.parse('2026-11-11T16:59:00Z'); // 23:59 in Vietnam
    expect(vietnamDay(at + untilNextVietnamDay(at))).toBe('2026-11-12');
    expect(untilNextVietnamDay(at)).toBe(61_000);
  });
});

describe('the morning reminder', () => {
  it('is at 8:00 today while the card is face down, otherwise the next morning, never right away', () => {
    const at = (h: number, m = 0) => new Date(2026, 10, 11, h, m);
    expect(nextReminder(at(6, 30), false)).toEqual(new Date(2026, 10, 11, 8, 0));
    expect(nextReminder(at(8, 0), false)).toEqual(new Date(2026, 10, 12, 8, 0));
    expect(nextReminder(at(18, 30), false)).toEqual(new Date(2026, 10, 12, 8, 0));
    expect(nextReminder(at(6, 30), true)).toEqual(new Date(2026, 10, 12, 8, 0));
  });

  it('is scheduled once when wanted, and cancelled when turned off', async () => {
    const hook = renderHook(({ on, done }: { on: boolean; done: boolean | null }) => useDailyMessageReminder(on, done), { initialProps: { on: true, done: false } });
    await flush();
    expect(N.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    expect(N.scheduleNotificationAsync.mock.calls[0][0].content.body).toBe(REMINDER_BODY);
    hook.rerender({ on: false, done: false });
    await flush();
    expect(N.cancelScheduledNotificationAsync).toHaveBeenCalledWith('reminder-1');
  });

  it('never asks the device for permission and does nothing before the day is read', async () => {
    N.getPermissionsAsync.mockResolvedValue({ granted: false, status: 'undetermined', canAskAgain: true } as any);
    renderHook(() => useDailyMessageReminder(true, false));
    renderHook(() => useDailyMessageReminder(true, null));
    await flush();
    expect(N.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(N.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('tapping it opens the card, once, also when the tap launched the app', async () => {
    const tap = (id: string) => ({ notification: { request: { identifier: id, content: { data: { kind: 'daily_message' } } } } });
    (N as any).getLastNotificationResponseAsync.mockResolvedValue(tap('n-1'));
    const onOpen = jest.fn();
    const first = renderHook(() => useDailyMessageDeepLink(true, onOpen));
    await flush();
    expect(onOpen).toHaveBeenCalledTimes(1);
    first.unmount();
    renderHook(() => useDailyMessageDeepLink(true, onOpen)); // the same launch tap handed back again
    await flush();
    expect(onOpen).toHaveBeenCalledTimes(1);
    const listener = (N as any).addNotificationResponseReceivedListener.mock.calls.slice(-1)[0][0];
    await act(async () => { listener(tap('n-2')); await new Promise((r) => setTimeout(r, 10)); });
    expect(onOpen).toHaveBeenCalledTimes(2);
    await act(async () => { listener({ notification: { request: { identifier: 'n-3', content: { data: { kind: 'pet_returned' } } } } }); await new Promise((r) => setTimeout(r, 10)); });
    expect(onOpen).toHaveBeenCalledTimes(2);
  });
});

describe('Cài đặt > Thông báo > Thông điệp mỗi ngày', () => {
  const server = () => mockServer({
    'GET /api/world/preferences': { status: 200, body: { version: 1, settings: { notifications: DEFAULT_NOTIFICATIONS } } },
    'PUT /api/world/preferences': (req) => ({ status: 200, body: { version: req.body.version + 1, settings: req.body.settings } }),
  });

  it('says what it does, is off until turned on, and is saved with the other choices', async () => {
    const s = server();
    wrap(<NotificationSettingsScreen userId={uid} onBack={() => {}} dailyMessage />);
    await flush();
    expect(screen.getByText('Nhắc khi món quà hôm nay đang chờ bạn')).toBeTruthy();
    expect(screen.getByTestId('notifications-daily_message').props.value).toBe(false);
    fireEvent(screen.getByTestId('notifications-daily_message'), 'valueChange', true);
    await flush();
    expect(s.callsTo('PUT /api/world/preferences').slice(-1)[0].body.settings.notifications).toEqual({ ...DEFAULT_NOTIFICATIONS, daily_message: true });
  });

  it('is not offered to users who do not have the daily message', async () => {
    server();
    wrap(<NotificationSettingsScreen userId={uid} onBack={() => {}} />);
    await flush();
    expect(screen.queryByTestId('notifications-daily_message')).toBeNull();
  });
});

describe('light and dark', () => {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

  it('every category\'s text reads on its card in both themes (contrast ≥ 4.5)', () => {
    for (const scheme of ['light', 'dark'] as const) {
      for (const [key, look] of Object.entries(themes[scheme].messageLooks)) {
        for (const bg of [look.from, look.to]) expect([scheme, key, contrast(look.ink, bg) >= 4.5]).toEqual([scheme, key, true]);
      }
    }
  });

  it('the opened card\'s message, category and date read on its paper in both themes (contrast ≥ 4.5)', () => {
    for (const scheme of ['light', 'dark'] as const) {
      for (const [key, p] of Object.entries(themes[scheme].messagePapers)) {
        for (const bg of p.paper) {
          for (const [what, fg] of [['ink', p.ink], ['accent', p.accent], ['muted', p.muted]] as const) {
            expect([scheme, key, what, contrast(fg, bg) >= 4.5]).toEqual([scheme, key, what, true]);
          }
        }
      }
    }
  });

  it('in dark mode the card takes the dark paper of its category', async () => {
    await AsyncStorage.setItem(THEME_KEY, 'dark');
    mockServer({ 'GET /api/daily-message/today': { status: 200, body: opened() } });
    wrap(<DailyMessageScreen userId={uid} pet={PET} onBack={() => {}} />);
    await flush();
    const dark = themes.dark.messagePapers.ENERGY;
    expect(screen.getByTestId('daily-message-paper').props.colors).toEqual(dark.paper.map((c) => processColor(c)));
  });
});
