// Storage backends with one small interface:
//   list(table) -> rows, insert(table, row), update(table, id, patch), remove(table, id),
//   onChange(callback), whoami() -> {email, name}
// "local": this device only (localStorage). Good for trying the app.
// "supabase": shared between both of you, with sign-in and live sync.

import { createClient } from '@supabase/supabase-js';

export const TABLES = ['bills', 'bill_events', 'tasks', 'transactions', 'budget_plans', 'accounts', 'investments', 'investment_values', 'inbox', 'payee_rules', 'task_log', 'members', 'suggestions', 'day_notes'];

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));

export class LocalStore {
  constructor(prefix = 'hh:') {
    this.kind = 'local';
    this.prefix = prefix;
    this.listeners = new Set();
    // Sync between tabs on the same device.
    this.channel = 'BroadcastChannel' in globalThis ? new BroadcastChannel('hh-sync') : null;
    if (this.channel) this.channel.onmessage = () => this.emit();
  }
  key(t) { return this.prefix + t; }
  read(t) { try { return JSON.parse(localStorage.getItem(this.key(t)) || '[]'); } catch { return this.mem?.[t] || []; } }
  write(t, rows) { try { localStorage.setItem(this.key(t), JSON.stringify(rows)); } catch { this.mem = { ...this.mem, [t]: rows }; } this.channel?.postMessage(t); this.emit(); }
  emit() { for (const l of this.listeners) l(); }
  async init() {}
  async whoami() {
    let s = {}; try { s = JSON.parse(localStorage.getItem(this.prefix + 'settings') || '{}'); } catch {}
    return { email: null, name: s.currentUser || 'Me', email_screen: !!import.meta.env?.VITE_DEMO && s.currentUser === 'Shu' };
  }
  async list(t) { return this.read(t); }
  async insert(t, row) {
    const rows = this.read(t);
    const r = { id: uid(), created_at: new Date().toISOString(), ...row };
    rows.push(r); this.write(t, rows); return r;
  }
  async update(t, id, patch) {
    const rows = this.read(t).map(r => (r.id === id ? { ...r, ...patch } : r));
    this.write(t, rows);
  }
  async insertMany(t, list) {
    if (!list.length) return [];
    const now = new Date().toISOString();
    const have = new Set(this.read(t).map(r => r.key).filter(Boolean));
    const made = list.filter(row => !row.key || !have.has(row.key)).map(row => ({ id: uid(), created_at: now, ...row }));
    this.write(t, [...this.read(t), ...made]); return made;
  }
  async remove(t, id) { this.write(t, this.read(t).filter(r => r.id !== id)); }
  async savePush() {}
  onChange(cb) { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  exportAll() { return Object.fromEntries(TABLES.map(t => [t, this.read(t)])); }
  importAll(data) { for (const t of TABLES) if (Array.isArray(data[t])) this.write(t, data[t]); }
  async clear(t, keep) { this.write(t, keep ? this.read(t).filter(r => r[keep.col] === keep.val) : []); }
}

export class SupabaseStore {
  constructor(url, anonKey) {
    this.kind = 'supabase';
    this.client = createClient(url, anonKey, { auth: { persistSession: true } });
    this.listeners = new Set();
  }
  async init() {
    const { data } = await this.client.auth.getSession();
    this.session = data.session;
    this.client.auth.onAuthStateChange((_e, session) => { this.session = session; this.emit(); });
    if (this.session) this.subscribe();
  }
  subscribe() {
    if (this.sub) return;
    this.sub = this.client
      .channel('household')
      .on('postgres_changes', { event: '*', schema: 'public' }, () => this.emit())
      .subscribe();
  }
  emit() { for (const l of this.listeners) l(); }
  get signedIn() { return !!this.session; }
  async signIn(email, password) {
    const { error } = await this.client.auth.signInWithPassword({ email, password });
    if (error) throw error;
    this.subscribe();
  }
  async signOut() { await this.client.auth.signOut(); }
  async whoami() {
    const email = this.session?.user?.email || null;
    const members = await this.list('members').catch(() => []);
    const m = members.find(x => x.email?.toLowerCase() === email?.toLowerCase());
    return { email, name: m?.display_name || email?.split('@')[0] || 'Me', sms_token: m?.sms_token || null, email_screen: !!m?.email_screen };
  }
  // Supabase returns at most 1,000 rows per request, so read big tables (transactions) in pages.
  async list(t) {
    const out = [], size = 1000;
    for (let from = 0; ; from += size) {
      const { data, error } = await this.client.from(t).select('*').order('id').range(from, from + size - 1);
      if (error) throw error;
      out.push(...data);
      if (data.length < size) return out;
    }
  }
  async insert(t, row) {
    const { data, error } = await this.client.from(t).insert(row).select().single();
    if (error) throw error;
    this.emit();
    return data;
  }
  async insertMany(t, rows) {
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await this.client.from(t).upsert(rows.slice(i, i + 500), { onConflict: 'key', ignoreDuplicates: true });
      if (error) throw error;
    }
    this.emit();
  }
  // The notify function: hands out the public key, and tells the other person about a new to-do.
  async pushKey() {
    const { data, error } = await this.client.functions.invoke('notify', { body: { key: true } });
    if (error || !data?.key) {
      // The function answers with a reason of its own; no such answer means it isn't there.
      const said = await error?.context?.json?.().catch(() => null);
      throw new Error(/push_keys/.test(said?.error || '') ? 'run 10-daily.sql in Supabase first' : said?.error || 'the "notify" function isn\'t deployed in Supabase yet');
    }
    return data.key;
  }
  tellOther(task_id) { this.client.functions.invoke('notify', { body: { task_id } }).catch(() => {}); }
  async savePush(sub) {
    const { error } = await this.client.from('push_subscriptions').upsert({ endpoint: sub.endpoint, subscription: sub, user_id: this.session?.user?.id }, { onConflict: 'endpoint' });
    if (error) throw error;
  }
  async update(t, id, patch) {
    const { error } = await this.client.from(t).update(patch).eq('id', id);
    if (error) throw error;
    this.emit();
  }
  async remove(t, id) {
    const { error } = await this.client.from(t).delete().eq('id', id);
    if (error) throw error;
    this.emit();
  }
  onChange(cb) { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  async exportAll() {
    const out = {};
    for (const t of TABLES) out[t] = await this.list(t).catch(() => []);
    return out;
  }
  importAll() { throw new Error('Restore is only for the on-device version.'); }
  /** Delete every row of a table (optionally keeping rows a filter matches). */
  async clear(t, keep) {
    let q = this.client.from(t).delete().not('id', 'is', null);
    if (keep) q = q.neq(keep.col, keep.val);
    const { error } = await q;
    if (error && !/does not exist|schema cache/i.test(error.message)) throw error;
  }
}

/** Pick the backend from build-time env (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY). */
export function createStore() {
  const url = import.meta.env?.VITE_SUPABASE_URL;
  const key = import.meta.env?.VITE_SUPABASE_ANON_KEY;
  if (url && key && !import.meta.env?.VITE_DEMO) return new SupabaseStore(url, key);
  return new LocalStore();
}
