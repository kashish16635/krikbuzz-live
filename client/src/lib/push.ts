import { api } from './api';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function enableWicketAlerts(matchId: string): Promise<{ enabled: boolean; mode: string }> {
  if (!('Notification' in window)) {
    throw new Error('Browser notifications are not supported on this device.');
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Notification permission denied.');
  }

  if ('serviceWorker' in navigator && 'PushManager' in window) {
    try {
      const reg = await navigator.serviceWorker.ready;
      const { publicKey } = await api.getVapidKey();
      const existing = await reg.pushManager.getSubscription();
      const sub =
        existing ||
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
        }));
      await api.subscribePush(matchId, sub.toJSON());
      return { enabled: true, mode: 'web-push' };
    } catch {
      // Fallback cleanly to active-tab Browser Notification API if PushManager unavailable
      return { enabled: true, mode: 'browser-notification' };
    }
  }

  return { enabled: true, mode: 'browser-notification' };
}

export function triggerInAppWicketNotification(params: {
  team: string;
  runs: number;
  wickets: number;
  batter: string;
  bowler: string;
  wicketType: string | null;
  overLabel: string;
}): void {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    new Notification(`WICKET! ${params.team} ${params.runs}/${params.wickets}`, {
      body: `${params.batter} ${params.wicketType || 'out'} b ${params.bowler} (${params.overLabel})`,
      icon: '/icon.svg',
      tag: `wicket-${params.overLabel}`,
    });
  } catch {
    // Ignore when mobile browser requires ServiceWorker registration notification
  }
}
