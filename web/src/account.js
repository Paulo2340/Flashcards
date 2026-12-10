// Conta e sincronização: login pelo Supabase (link por e-mail ou Google) e
// quando sincronizar (ao abrir, depois de editar, ao voltar para a aba, a cada 30 s).
// Sem SUPABASE_URL/SUPABASE_ANON_KEY no build, tudo aqui fica desligado e o app
// funciona só com os dados do navegador.
import { createClient } from '@supabase/supabase-js';
import { createSync } from './sync.js';
import { supabaseRemote } from './remote-supabase.js';

const EDIT_DELAY = 1500;
const INTERVAL = 30 * 1000;

/**
 * @param {object} o
 * @param {{supabaseUrl?: string, supabaseAnonKey?: string, google?: boolean}} o.config
 * @param {object} o.memfs
 * @param {string} o.root
 * @param {(p: string) => boolean} o.skip
 * @param {() => Promise<void>} o.ensureVault
 * @param {{ chooseFirstSync: (info) => Promise<string|null>, downloadBackup: () => Promise<void> }} o.ui
 */
export function createAccount({ config, memfs, root, skip, ensureVault, ui }) {
  const enabled = !!(config && config.supabaseUrl && config.supabaseAnonKey);
  const listeners = new Set();
  const status = { enabled, google: !!(config && config.google), user: null, state: 'off', error: null, lastSync: null, pending: 0 };
  let client = null;
  let engine = null;
  let timer = null;
  let stopTriggers = null;
  let starting = null;

  function emit(patch) {
    Object.assign(status, patch);
    for (const fn of listeners) {
      try { fn({ ...status }); } catch (_) { /* ignora */ }
    }
  }

  async function syncNow() {
    if (!engine) return null;
    clearTimeout(timer);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      emit({ state: 'offline', pending: await engine.pendingCount() });
      return null;
    }
    emit({ state: 'syncing', error: null });
    try {
      const r = await engine.sync();
      emit({ state: 'ok', lastSync: await engine.lastSync(), pending: await engine.pendingCount() });
      return r;
    } catch (e) {
      const offline = e instanceof TypeError || /fetch|network|Failed to/i.test(e.message);
      emit({ state: offline ? 'offline' : 'error', error: offline ? null : e.message, pending: await engine.pendingCount().catch(() => 0) });
      return null;
    }
  }
  function schedule(ms) {
    clearTimeout(timer);
    timer = setTimeout(syncNow, ms);
  }

  function startTriggers() {
    const offChange = memfs.onChange(({ remote }) => { if (!remote) schedule(EDIT_DELAY); });
    const onFocus = () => schedule(0);
    const onVisible = () => {
      if (document.visibilityState === 'hidden') syncNow();
      else schedule(0);
    };
    const tick = setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, INTERVAL);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      offChange();
      clearInterval(tick);
      clearTimeout(timer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }

  async function start(user) {
    await ensureVault();
    const sync = createSync({ remote: supabaseRemote(client, user.id), fs: memfs, root, skip });
    emit({ user: { id: user.id, email: user.email }, state: 'syncing', error: null });

    let first;
    try {
      first = await sync.firstSyncInfo();
    } catch (e) {
      emit({ state: 'error', error: e.message });
      return;
    }
    if (first) {
      let choice = 'merge'; // só um dos lados tem cartões: junta sem perguntar
      if (first.remoteCards && first.localCards) {
        choice = await ui.chooseFirstSync(first);
        if (!choice) {
          await client.auth.signOut();
          return;
        }
        if (choice === 'remote') await ui.downloadBackup();
      }
      await sync.startWith(choice, first);
    }
    engine = sync;
    stopTriggers = startTriggers();
    await syncNow();
  }

  function stop() {
    if (stopTriggers) stopTriggers();
    stopTriggers = null;
    engine = null;
    emit({ user: null, state: 'off', error: null, lastSync: null, pending: 0 });
  }

  function onSession(session) {
    const user = session && session.user;
    if (!user) {
      if (status.user) stop();
      return;
    }
    if (status.user && status.user.id === user.id) return;
    if (status.user) stop();
    starting = start(user).catch((e) => emit({ state: 'error', error: e.message }));
  }

  return {
    get status() { return { ...status }; },
    onStatus(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    init() {
      if (!enabled) return;
      client = createClient(config.supabaseUrl, config.supabaseAnonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'flashcards-menta-auth' },
      });
      // Não chamar o Supabase de dentro do callback (recomendação da biblioteca).
      client.auth.onAuthStateChange((_event, session) => setTimeout(() => onSession(session), 0));
    },

    async signInEmail(email) {
      const { error } = await client.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: location.origin + location.pathname },
      });
      if (error) throw new Error(error.message);
    },

    async signInGoogle() {
      const { error } = await client.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: location.origin + location.pathname },
      });
      if (error) throw new Error(error.message);
    },

    /** wipe: apaga os cartões deste navegador (já estão na nuvem). */
    async signOut({ wipe = false } = {}) {
      if (starting) await starting.catch(() => {});
      const userId = status.user && status.user.id;
      if (engine) await syncNow();
      await client.auth.signOut();
      stop();
      if (wipe && userId) {
        await memfs.replaceTree(root, []);
        await memfs.setMeta('sync:' + userId, null);
        await memfs.setMeta('vault', null);
      }
    },

    syncNow,
    pendingCount: () => (engine ? engine.pendingCount() : Promise.resolve(0)),
  };
}
