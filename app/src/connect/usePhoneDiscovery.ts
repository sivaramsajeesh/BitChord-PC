import { useEffect } from 'react';
import { rescan } from './session';

/** A hotspot may come up before Android starts its Connect listener. */
export function usePhoneDiscovery(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const search = () => {
      if (document.visibilityState === 'visible') void rescan()?.catch(() => {});
    };
    search();
    const timer = window.setInterval(search, 10_000);
    document.addEventListener('visibilitychange', search);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', search);
    };
  }, [enabled]);
}
