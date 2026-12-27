import { useEffect, useState, type FormEvent } from 'react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { supabase } from './lib/supabase';
import VisitDirectory from './VisitDirectory';
import { Button } from './components/affectui/button-clean';

const input = 'mt-1.5 w-full rounded-lg border border-slate-400 px-3 py-2.5';

function AuthScreen({ client }: { client: SupabaseClient }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [register, setRegister] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, current) => {
      setSession(current);
      setLoading(false);
    });
    return () => subscription.unsubscribe();
  }, [client]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setPending(true);
    setError('');
    try {
      const credentials = { email: String(fields.get('email')).trim(), password: String(fields.get('password')) };
      if (register) {
        const { error } = await client.auth.signUp({
          ...credentials, options: { emailRedirectTo: window.location.origin + import.meta.env.BASE_URL },
        });
        if (error) setError('Pendaftaran gagal. Periksa email dan gunakan kata sandi yang memenuhi ketentuan.');
        else { setNotice('Periksa email untuk konfirmasi akun, lalu masuk ke Runtut.'); setRegister(false); }
        return;
      }
      const { error } = await client.auth.signInWithPassword(credentials);
      if (error) {
        setError(error.code === 'invalid_credentials'
          ? 'Email atau kata sandi salah.'
          : 'Gagal masuk. Coba lagi.');
      }
    } catch {
      setError('Gagal masuk. Periksa koneksi dan coba lagi.');
    } finally {
      setPending(false);
    }
  }

  async function signOut() {
    setPending(true);
    setError('');
    try {
      const { error } = await client.auth.signOut({ scope: 'local' });
      if (error) setError('Gagal keluar. Coba lagi.');
    } catch {
      setError('Gagal keluar. Periksa koneksi dan coba lagi.');
    } finally {
      setPending(false);
    }
  }

  if (loading) return <p role="status">Memeriksa sesi…</p>;

  return (
    <>
      {session ? (
        <div className="runtut-session">
          <header className="runtut-account">
            <h1>Runtut</h1>
            <div><strong className="break-all">{session.user.user_metadata?.full_name || session.user.email}</strong>
              <Button variant="secondary" size="sm" type="button" onClick={signOut} loading={pending} disabled={pending}>Keluar</Button></div>
          </header>
          <VisitDirectory key={session.user.id} client={client} userId={session.user.id} />
        </div>
      ) : (
        <form className="runtut-login space-y-4" onSubmit={signIn}>
          <h1>Runtut</h1>
          <div>
            <label htmlFor="email" className="font-medium">Email</label>
            <input className={input} id="email" name="email" type="email" autoComplete="username" required />
          </div>
          <div>
            <label htmlFor="password" className="font-medium">Kata sandi</label>
            <input className={input} id="password" name="password" type="password" autoComplete={register ? 'new-password' : 'current-password'} required />
          </div>
          <Button className="w-full" type="submit" loading={pending} disabled={pending}>
            {pending ? 'Memproses…' : register ? 'Daftar akun' : 'Masuk'}
          </Button>
          <button type="button" className="text-sm font-medium text-brand-900 underline" onClick={() => { setRegister(!register); setError(''); setNotice(''); }}>
            {register ? 'Kembali ke masuk' : 'Daftar akun Runtut'}
          </button>
        </form>
      )}
      {notice && <p role="status" className="mt-4 text-sm">{notice}</p>}
      {error && <p className="mt-4 text-sm text-red-800" role="alert">{error}</p>}
    </>
  );
}

export default function App() {
  return (
    <main className="runtut-app">
      <div className="runtut-frame">
        {supabase ? <AuthScreen client={supabase} /> : (
          <p role="status">Koneksi Supabase belum dikonfigurasi.</p>
        )}
      </div>
    </main>
  );
}
