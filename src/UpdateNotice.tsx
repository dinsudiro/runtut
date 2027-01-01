import { useEffect, useState } from 'react';
import { Button } from './components/affectui/button-clean';

const scriptPath = (page: Document) => page.querySelector('script[type=module][src]')?.getAttribute('src');

// Tab yang dipulihkan browser bisa menjalankan versi lama. Bandingkan dengan halaman terbaru di server.
export default function UpdateNotice() {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    if (!import.meta.env.PROD) return;
    let checkedAt = 0;
    async function check() {
      if (document.visibilityState !== 'visible' || Date.now() - checkedAt < 60_000) return;
      checkedAt = Date.now();
      try {
        const response = await fetch(import.meta.env.BASE_URL, { cache: 'no-store' });
        if (!response.ok) return;
        const latest = scriptPath(new DOMParser().parseFromString(await response.text(), 'text/html'));
        if (latest) setStale(latest !== scriptPath(document));
      } catch { /* Dicoba lagi saat halaman dibuka kembali. */ }
    }
    void check();
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, []);
  if (!stale) return null;
  return <div role="status" className="rt-notice runtut-update">
    <span>Versi baru Runtut tersedia. Simpan isian yang belum selesai, lalu muat ulang.</span>
    <Button size="sm" variant="primary" type="button" onClick={() => window.location.reload()}>Muat ulang</Button>
  </div>;
}
