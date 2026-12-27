import { useEffect, useState, type FormEvent } from 'react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { supabase } from './lib/supabase';
import VisitDirectory from './VisitDirectory';

const button = 'rounded-lg bg-brand-900 px-4 py-2.5 font-semibold text-white disabled:opacity-60';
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
        <div className="space-y-5">
          <p>Masuk sebagai <strong className="break-all">{session.user.user_metadata?.full_name || session.user.email}</strong></p>
          <button className={button} type="button" onClick={signOut} disabled={pending}>
            {pending ? 'Keluar…' : 'Keluar'}
          </button>
          <VisitDirectory key={session.user.id} client={client} userId={session.user.id} />
        </div>
      ) : (
        <form className="max-w-md space-y-4" onSubmit={signIn}>
          <div>
            <label htmlFor="email" className="font-medium">Email</label>
            <input className={input} id="email" name="email" type="email" autoComplete="username" required />
          </div>
          <div>
            <label htmlFor="password" className="font-medium">Kata sandi</label>
            <input className={input} id="password" name="password" type="password" autoComplete={register ? 'new-password' : 'current-password'} required />
          </div>
          <button className={`${button} w-full`} type="submit" disabled={pending}>
            {pending ? 'Memproses…' : register ? 'Daftar akun' : 'Masuk'}
          </button>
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
    <main className="grid min-h-dvh place-items-center bg-slate-100 px-4 py-8 text-slate-900">
      <section className="w-full max-w-4xl rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <h1 className="mb-6 text-3xl font-semibold text-brand-900">Runtut</h1>
        {supabase ? <AuthScreen client={supabase} /> : (
          <p role="status">Koneksi Supabase belum dikonfigurasi.</p>
        )}
      </section>
    </main>
  );
}
