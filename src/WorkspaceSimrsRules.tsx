import { Button } from './components/affectui/button-clean';
import { useEffect, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

type Rule = { line: number; simrs_unit: string; payer_type: string; procedure_id: string };
type Procedure = { id: string | number; procedure_name: string; care_category: string };
type Options = { units: string[]; payer_types: string[] };
export default function WorkspaceSimrsRules({ client, workspace, line, onChange }: {
  client: SupabaseClient; workspace: string; line: number; onChange: () => void;
}) {
  const [rules, setRules] = useState<Rule[]>([]);
  const [procedures, setProcedures] = useState<Procedure[]>([]);
  const [options, setOptions] = useState<Options>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    void (async () => {
      try {
        const [saved, visits, actions] = await Promise.all([
          client.from('runtut_plan_simrs_rules').select('line,simrs_unit,payer_type,procedure_id').eq('workspace_id', workspace)
            .eq('line', line).returns<Rule[]>().abortSignal(abort.signal),
          client.rpc('hospitalops_patient_filter_options', { target_workspace: workspace }).returns<Options>().abortSignal(abort.signal),
          client.from('hospitalops_procedure_references').select('id,procedure_name,care_category').eq('workspace_id', workspace)
            .order('procedure_name').limit(1000).returns<Procedure[]>().abortSignal(abort.signal),
        ]);
        if (abort.signal.aborted) return;
        if (saved.error || visits.error || actions.error) setError('Sebagian referensi SIMRS gagal dimuat.');
        setRules(saved.data ?? []); setOptions(visits.data ?? undefined); setProcedures(actions.data ?? []);
      } catch { if (!abort.signal.aborted) setError('Referensi SIMRS gagal dimuat.'); }
    })();
    return () => abort.abort();
  }, [client, workspace, line, reload]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    setBusy(true); setError('');
    try {
      const norm = (key: string) => String(values.get(key) ?? '').trim().toLowerCase();
      const result = await client.from('runtut_plan_simrs_rules').insert({
        workspace_id: workspace, line, simrs_unit: norm('unit'), payer_type: norm('payer'),
        procedure_id: String(values.get('procedure') ?? ''),
      });
      if (result.error) throw result.error;
      form.reset(); setReload(n => n + 1); onChange();
    } catch { setError('Aturan gagal disimpan. Kombinasi yang sama mungkin sudah dipakai layanan lain.'); }
    finally { setBusy(false); }
  }
  async function remove(rule: Rule) {
    setBusy(true); setError('');
    try {
      const result = await client.from('runtut_plan_simrs_rules').delete().eq('workspace_id', workspace)
        .eq('line', line).eq('simrs_unit', rule.simrs_unit).eq('payer_type', rule.payer_type).eq('procedure_id', rule.procedure_id);
      if (result.error) throw result.error;
      setReload(n => n + 1); onChange();
    } catch { setError('Aturan gagal dilepas.'); }
    finally { setBusy(false); }
  }
  return <details className="border-t border-line pt-3">
    <summary className="cursor-pointer font-medium">Pemetaan aktual SIMRS</summary>
    <p className="my-2 text-sm">Aturan berlaku untuk semua bulan pada layanan ini. Gunakan tindakan khusus jika beberapa layanan berada di unit dan tipe penjamin yang sama.</p>
    <ul className="space-y-2 text-sm">{rules.map(rule => <li key={JSON.stringify(rule)} className="flex flex-wrap items-center gap-2">
      {rule.simrs_unit} · {rule.payer_type} · {procedures.find(p => String(p.id) === rule.procedure_id)?.procedure_name || rule.procedure_id || 'Semua tindakan'}
      <Button type="button" variant="destructive" disabled={busy} onClick={() => void remove(rule)}>Lepas aturan</Button>
    </li>)}</ul>
    <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={save}>
      <label className="rt-label">Unit di SIMRS<input className="rt-input" name="unit" list="runtut-simrs-units" maxLength={120} required /></label>
      <datalist id="runtut-simrs-units">{options?.units.map(unit => <option key={unit} value={unit} />)}</datalist>
      <label className="rt-label">Tipe penjamin<input className="rt-input" name="payer" list="runtut-simrs-payers" maxLength={120} required /></label>
      <datalist id="runtut-simrs-payers">{options?.payer_types.map(payer => <option key={payer} value={payer} />)}</datalist>
      <label className="rt-label">Tindakan khusus<select className="rt-input" name="procedure">
        <option value="">Semua tindakan di unit</option>
        {procedures.map(item => <option key={item.id} value={item.id}>{item.procedure_name} · {item.care_category}</option>)}
      </select></label>
      <Button variant="primary" type="submit" loading={busy} className="self-end justify-self-start" disabled={busy}>Tambah aturan SIMRS</Button>
    </form>
    {error && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
  </details>;
}
