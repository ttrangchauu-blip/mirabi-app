import { useEffect, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { NOTIFICATIONS_SUPPORTED } from '../notifications/permission';

// The last reminder whose tap was already followed: the system keeps handing back the tap that launched the app.
const HANDLED = 'mirabi.dailyMessage.reminder:handled';

const isDailyReminder = (response: any) => response?.notification?.request?.content?.data?.kind === 'daily_message';
const idOf = (response: any): string => response?.notification?.request?.identifier ?? '';

/**
 * Tapping "✨ Mirabi có một thông điệp nhỏ dành cho bạn hôm nay." opens Thông điệp mỗi ngày: today's card, face down or
 * already opened. It only opens the screen: the screen reads the day from the backend, nothing new is chosen here.
 * Works while the app is open and when the tap is what launched it (followed once).
 */
export function useDailyMessageDeepLink(enabled: boolean, onOpen: () => void) {
  const open = useRef(onOpen);
  open.current = onOpen;
  useEffect(() => {
    if (!NOTIFICATIONS_SUPPORTED || !enabled) return;
    let active = true;
    const follow = async (response: any) => {
      if (!isDailyReminder(response)) return;
      const id = idOf(response);
      try {
        if (id && (await AsyncStorage.getItem(HANDLED)) === id) return;
        if (id) await AsyncStorage.setItem(HANDLED, id);
      } catch { /* follow it anyway */ }
      if (active) open.current();
    };
    const sub = typeof Notifications.addNotificationResponseReceivedListener === 'function'
      ? Notifications.addNotificationResponseReceivedListener((r) => { void follow(r); }) : null;
    if (typeof Notifications.getLastNotificationResponseAsync === 'function') {
      Notifications.getLastNotificationResponseAsync().then((r) => { void follow(r); }).catch(() => {});
    }
    return () => { active = false; sub?.remove(); };
  }, [enabled]);
}
