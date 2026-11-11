import { useEffect } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { NOTIFICATIONS_SUPPORTED, readPermission } from '../notifications/permission';

// One per device, whoever is signed in: the OS keeps a scheduled notification across accounts.
const KEY = 'mirabi.dailyMessage.reminder:notification';
export const REMINDER_HOUR = 8;
export const REMINDER_TITLE = 'Thông điệp mỗi ngày';
export const REMINDER_BODY = '✨ Mirabi có một thông điệp nhỏ dành cho bạn hôm nay.';

async function cancelScheduled() {
  const existing = await AsyncStorage.getItem(KEY);
  if (!existing) return;
  await AsyncStorage.removeItem(KEY);
  await Notifications.cancelScheduledNotificationAsync(existing).catch(() => {});
}

/**
 * When the one reminder goes off: today at REMINDER_HOUR if today's card is still face down and that hour hasn't come;
 * otherwise the next morning. Never right away, never twice a day, never on a day whose card was opened here.
 */
export function nextReminder(now: Date, openedToday: boolean): Date {
  const at = new Date(now);
  at.setHours(REMINDER_HOUR, 0, 0, 0);
  if (openedToday || at.getTime() <= now.getTime()) at.setDate(at.getDate() + 1);
  return at;
}

/**
 * "✨ Mirabi có một thông điệp nhỏ dành cho bạn hôm nay.": one notification of the device, only while the user turned
 * on Cài đặt > Thông báo > Thông điệp mỗi ngày and the device already allows notifications (this never asks). Each time
 * the app reads the day it schedules the next one again, so there is only ever one waiting; opening the card moves it to
 * the next morning. Turned off, not eligible or signed out: nothing stays scheduled. `openedToday` null: not read yet.
 */
export function useDailyMessageReminder(enabled: boolean, openedToday: boolean | null) {
  useEffect(() => {
    if (!NOTIFICATIONS_SUPPORTED) return;
    let cancelled = false;
    void (async () => {
      await cancelScheduled();
      if (!enabled || openedToday === null) return;
      if ((await readPermission()).status !== 'granted' || cancelled) return;
      if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('daily-message', { name: 'Thông điệp mỗi ngày', importance: Notifications.AndroidImportance.DEFAULT });
      const identifier = await Notifications.scheduleNotificationAsync({
        content: { title: REMINDER_TITLE, body: REMINDER_BODY, data: { kind: 'daily_message' } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: nextReminder(new Date(), openedToday), ...(Platform.OS === 'android' ? { channelId: 'daily-message' } : {}) },
      });
      if (cancelled) await Notifications.cancelScheduledNotificationAsync(identifier).catch(() => {});
      else await AsyncStorage.setItem(KEY, identifier);
    })().catch(() => {});
    return () => { cancelled = true; };
  }, [enabled, openedToday]);
  // Signing out: this account's reminder must not reach whoever signs in next.
  useEffect(() => () => { if (NOTIFICATIONS_SUPPORTED) void cancelScheduled().catch(() => {}); }, []);
}
