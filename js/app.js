/**
 * ============================================================================
 * ZUMB. — MOTOR CLIENT-SIDE COMPLETO (ARQUITECTURA MODULAR DE PLATAFORMA)
 * VERSIÓN ESCALABLE 20K+ TRACKS + SCROLL INFINITO + OFFLINE VAULT
 * ============================================================================
 */

'use strict';

const ZUMB_CONFIG = Object.freeze({
  SUPABASE_URL: 'https://lfnyoodvxhtmrebpzbzn.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_AVXhZ-fJ4eFRjf7qquOGFA_iv3n9K1v',
  DB_NAME: 'zumb_offline_vault_v1',
  DB_VERSION: 1,
  DEFAULT_CLIP_SECONDS: 30,
  SKIP_PENALTY_THRESHOLD_SEC: 3.0,
  PRELOAD_DELAY_MS: 1200,
  SYNC_INTERVAL_MS: 15000,
  MAX_HISTORY_ITEMS: 50,
  FALLBACK_TRACKS: [
    {
      id: 'fallback-1',
      title: 'Gata Only',
      artist: 'FloyyMenor, Cris MJ',
      youtube_id: '-r687V8yqKY',
      hook_start: 38,
      hook_end: 68,
      dominant_color: '#3b152a',
      popularity_score: 98,
      bpm: 100,
      region: 'CL / CR',
      tags: { perreo: 95, trap: 30, melodico: 55, chill: 40, mainstream: 98 },
      provinces: ['sanjose', 'limon', 'alajuela'],
      lyrics: [
        { time: 0, text: 'Mami, dime dónde estás...' },
        { time: 8, text: 'Que esta noche nos vamos a escapar...' },
        { time: 16, text: 'Sube el ritmo que ya va a empezar...' },
        { time: 24, text: 'En la pista nadie nos va a parar...' }
      ]
    },
    {
      id: 'fallback-2',
      title: 'Dakiti',
      artist: 'Bad Bunny, Jhay Cortez',
      youtube_id: 'TmKh7lAwnBI',
      hook_start: 50,
      hook_end: 80,
      dominant_color: '#182236',
      popularity_score: 97,
      bpm: 110,
      region: 'PR / CR',
      tags: { perreo: 80, trap: 35, melodico: 75, chill: 78, mainstream: 99 },
      provinces: ['sanjose', 'heredia', 'cartago'],
      lyrics: [
        { time: 0, text: 'Baby, ya yo me enteré...' },
        { time: 8, text: 'Se nota cuando me ves...' },
        { time: 16, text: 'Ahí donde no has llegado sabes que yo te llevaré...' },
        { time: 24, text: 'Dime qué quieres hacer...' }
      ]
    }
  ]
});

// ============================================================================
// 1. UTILIDADES DE FORMATO, HÁPTICA, SANITIZACIÓN Y UI
// ============================================================================

const ZumbUtils = {
  clamp(val, min = 5, max = 100) {
    const num = Number(val);
    if (Number.isNaN(num)) return min;
    return Math.max(min, Math.min(max, num));
  },

  formatSeconds(sec) {
    const clean = Math.max(0, Math.floor(Number(sec) || 0));
    const mins = Math.floor(clean / 60);
    const rem = clean % 60;
    return `${mins}:${rem < 10 ? '0' : ''}${rem}`;
  },

  extractYouTubeId(input) {
    if (!input) return null;
    const trimmed = String(input).trim();
    if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
    const patterns = [
      /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|music\.youtube\.com\/watch\?v=)([a-zA-Z0-9_-]{11})/,
      /[?&]v=([a-zA-Z0-9_-]{11})/
    ];
    for (const regex of patterns) {
      const match = trimmed.match(regex);
      if (match && match[1]) return match[1];
    }
    return null;
  },

  getSafeCoverUrl(track) {
    if (!track) return '';
    if (track.youtube_id) {
      return `https://i.ytimg.com/vi/${track.youtube_id}/mqdefault.jpg`;
    }
    return track.cover_url || '';
  },

  getDominantVibe(tags = {}) {
    const entries = Object.entries(tags).filter(([k]) =>
      ['perreo', 'trap', 'melodico', 'chill'].includes(k)
    );
    if (entries.length === 0) return 'Perreo';
    entries.sort((a, b) => b[1] - a[1]);
    const map = {
      perreo: 'Perreo',
      trap: 'Trap',
      melodico: 'Melódico',
      chill: 'Chill'
    };
    return map[entries[0][0]] || 'Urbano';
  },

  haptic(pattern = 18) {
    if (!ZumbStore.state.settings.haptics) return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch (_) {}
    }
  },

  toast(message, durationMs = 2300) {
    const el = document.getElementById('zumb-toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(() => {
      el.classList.remove('show');
    }, durationMs);
  },

  debounce(fn, waitMs = 250) {
    let timer = null;
    return function debounced(...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), waitMs);
    };
  },

  generateLocalId(prefix = 'local') {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }
};

// ============================================================================
// 2. MOTOR DE BASE DE DATOS OFFLINE (INDEXEDDB)
// ============================================================================

class ZumbOfflineDB {
  constructor() {
    this.db = null;
    this.supported = typeof window !== 'undefined' && 'indexedDB' in window;
  }

  async init() {
    if (!this.supported) return false;
    if (this.db) return true;

    return new Promise((resolve) => {
      const request = window.indexedDB.open(ZUMB_CONFIG.DB_NAME, ZUMB_CONFIG.DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains('tracks_cache')) {
          db.createObjectStore('tracks_cache', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('history_log')) {
          const histStore = db.createObjectStore('history_log', { keyPath: 'playedAt' });
          histStore.createIndex('trackId', 'track.id', { unique: false });
        }
        if (!db.objectStoreNames.contains('playlists_local')) {
          db.createObjectStore('playlists_local', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('sync_queue')) {
          db.createObjectStore('sync_queue', { keyPath: 'queueId', autoIncrement: true });
        }
      };

      request.onsuccess = (event) => {
        this.db = event.target.result;
        resolve(true);
      };

      request.onerror = () => {
        this.supported = false;
        resolve(false);
      };
    });
  }

  async put(storeName, value) {
    if (!this.db) return null;
    return new Promise((resolve) => {
      try {
        const tx = this.db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const req = store.put(value);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }

  async getAll(storeName) {
    if (!this.db) return [];
    return new Promise((resolve) => {
      try {
        const tx = this.db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const req = store.getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve([]);
      } catch (_) {
        resolve([]);
      }
    });
  }

  async delete(storeName, key) {
    if (!this.db) return false;
    return new Promise((resolve) => {
      try {
        const tx = this.db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const req = store.delete(key);
        req.onsuccess = () => resolve(true);
        req.onerror = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  }

  async clear(storeName) {
    if (!this.db) return false;
    return new Promise((resolve) => {
      try {
        const tx = this.db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const req = store.clear();
        req.onsuccess = () => resolve(true);
        req.onerror = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  }

  async cacheTracks(tracks = []) {
    if (!this.db || !Array.isArray(tracks)) return;
    for (const track of tracks) {
      if (track && track.id) {
        await this.put('tracks_cache', { ...track, cachedAt: Date.now() });
      }
    }
  }

  async addHistoryEntry(track) {
    if (!this.db || !track) return;
    await this.put('history_log', {
      playedAt: Date.now(),
      track
    });
    const all = await this.getAll('history_log');
    if (all.length > ZUMB_CONFIG.MAX_HISTORY_ITEMS) {
      all.sort((a, b) => a.playedAt - b.playedAt);
      const excess = all.slice(0, all.length - ZUMB_CONFIG.MAX_HISTORY_ITEMS);
      for (const item of excess) {
        await this.delete('history_log', item.playedAt);
      }
    }
  }
}

const zumbDB = new ZumbOfflineDB();

// ============================================================================
// 3. ESTADO GLOBAL REACTIVO (ZUMB STORE)
// ============================================================================

const ZumbStore = {
  state: {
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    offlineMode: false,
    profile: null,
    activeView: 'view-feed',
    activeFeedChannel: 'for-you',
    activeMoodFilter: 'all',
    activeProvinceFilter: 'all',
    catalogTracks: [],
    feedTracks: [],
    activeFeedIndex: 0,
    audioUnlocked: false,
    isPlaying: false,
    isMuted: false,
    loopHookOnly: true,
    slideEnteredAt: Date.now(),
    likedIds: new Set(),
    savedIds: new Set(),
    playlists: [],
    history: [],
    battleState: {
      trackA: null,
      trackB: null,
      activeSlot: null,
      voted: false,
      streak: 0
    },
    settings: {
      preloadNext: true,
      autoAdvance: false,
      haptics: true,
      clipDuration: 30
    }
  },

  listeners: new Map(),

  on(event, callback) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event).add(callback);
    return () => this.listeners.get(event)?.delete(callback);
  },

  emit(event, payload) {
    const subs = this.listeners.get(event);
    if (!subs) return;
    subs.forEach((cb) => {
      try {
        cb(payload, this.state);
      } catch (err) {
        console.error(`[ZumbStore] Error en listener "${event}":`, err);
      }
    });
  },

  loadPersistedPreferences() {
    try {
      const rawSettings = localStorage.getItem('zumb_settings_v1');
      if (rawSettings) {
        Object.assign(this.state.settings, JSON.parse(rawSettings));
      }
      const rawLiked = localStorage.getItem('zumb_liked_ids');
      if (rawLiked) {
        this.state.likedIds = new Set(JSON.parse(rawLiked));
      }
      const rawSaved = localStorage.getItem('zumb_saved_ids');
      if (rawSaved) {
        this.state.savedIds = new Set(JSON.parse(rawSaved));
      }
      const rawStreak = localStorage.getItem('zumb_battle_streak');
      if (rawStreak) {
        this.state.battleState.streak = Number(rawStreak) || 0;
      }
    } catch (_) {}
  },

  persistPreferences() {
    try {
      localStorage.setItem('zumb_settings_v1', JSON.stringify(this.state.settings));
      localStorage.setItem('zumb_liked_ids', JSON.stringify([...this.state.likedIds]));
      localStorage.setItem('zumb_saved_ids', JSON.stringify([...this.state.savedIds]));
      localStorage.setItem('zumb_battle_streak', String(this.state.battleState.streak));
    } catch (_) {}
  }
};

// ============================================================================
// 4. CAPA DE RED, SUPABASE (20K PAGINADO) Y COLA OFFLINE
// ============================================================================

class ZumbBackendService {
  constructor() {
    this.client = null;
    this.syncTimer = null;
  }

  initClient() {
    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
      return false;
    }
    this.client = window.supabase.createClient(
      ZUMB_CONFIG.SUPABASE_URL,
      ZUMB_CONFIG.SUPABASE_ANON_KEY
    );
    return true;
  }

  async authenticateAndLoadProfile() {
    if (!this.client) throw new Error('SDK de Supabase no inicializado');

    let { data: { session }, error: sessionErr } = await this.client.auth.getSession();
    if (sessionErr) throw sessionErr;

    if (!session) {
      const { data, error: signErr } = await this.client.auth.signInAnonymously();
      if (signErr) throw signErr;
      session = data.session;
    }

    const userId = session.user.id;
    let { data: profile, error: profErr } = await this.client
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .single();

    if (profErr && profErr.code !== 'PGRST116') {
      throw profErr;
    }

    if (!profile) {
      const randomHandle = `zumb_${Math.floor(1000 + Math.random() * 9000)}`;
      const defaultVector = {
        perreo: 50,
        trap: 50,
        melodico: 50,
        chill: 50,
        mainstream: 50
      };
      const { data: created, error: createErr } = await this.client
        .from('profiles')
        .insert({
          id: userId,
          handle: randomHandle,
          taste_vector: defaultVector,
          onboarding_completed: false
        })
        .select()
        .single();

      if (createErr) throw createErr;
      profile = created;
    }

    ZumbStore.state.profile = profile;
    try {
      localStorage.setItem('zumb_cached_profile', JSON.stringify(profile));
    } catch (_) {}

    return profile;
  }

  async fetchForYouFeed(limit = 20, offset = 0) {
    if (ZumbStore.state.offlineMode || !this.client || !ZumbStore.state.profile) {
      return offset === 0 ? this.getOfflineCatalog() : [];
    }

    const { data, error } = await this.client.rpc('get_for_you_feed_v2', {
      p_user_id: ZumbStore.state.profile.id,
      p_limit: limit,
      p_offset: offset
    });

    if (error || !data || data.length === 0) {
      return offset === 0 ? this.fetchAllTracks(limit) : [];
    }

    await zumbDB.cacheTracks(data);
    return data;
  }

  async fetchAllTracks(limit = 40) {
    if (ZumbStore.state.offlineMode || !this.client) {
      return this.getOfflineCatalog();
    }

    const { data, error } = await this.client
      .from('tracks')
      .select('*')
      .order('popularity_score', { ascending: false })
      .limit(limit);

    if (error || !data || data.length === 0) {
      return this.getOfflineCatalog();
    }

    ZumbStore.state.catalogTracks = data;
    await zumbDB.cacheTracks(data);
    return data;
  }

  async getOfflineCatalog() {
    const cached = await zumbDB.getAll('tracks_cache');
    if (cached && cached.length > 0) return cached;
    return ZUMB_CONFIG.FALLBACK_TRACKS;
  }

  async updateProfileFields(patch) {
    const current = ZumbStore.state.profile;
    if (!current) return null;

    const updated = { ...current, ...patch };
    ZumbStore.state.profile = updated;
    ZumbStore.emit('profile:updated', updated);

    try {
      localStorage.setItem('zumb_cached_profile', JSON.stringify(updated));
    } catch (_) {}

    if (ZumbStore.state.offlineMode || !this.client) {
      await zumbDB.put('sync_queue', {
        type: 'profile_patch',
        payload: { id: current.id, patch },
        createdAt: Date.now()
      });
      return updated;
    }

    const { error } = await this.client
      .from('profiles')
      .update(patch)
      .eq('id', current.id);

    if (error) {
      await zumbDB.put('sync_queue', {
        type: 'profile_patch',
        payload: { id: current.id, patch },
        createdAt: Date.now()
      });
    }
    return updated;
  }

  async recordInteractionAndTaste(track, actionType, delta = 0, watchSeconds = 10) {
    const profile = ZumbStore.state.profile;
    if (!profile || !track || String(track.id).startsWith('fallback-')) return;

    if (delta !== 0 && track.tags) {
      const nextVec = { ...(profile.taste_vector || {}) };
      for (const [k, weight] of Object.entries(track.tags)) {
        const currentVal = Number(nextVec[k]) || 50;
        const shift = delta * (Number(weight) / 100);
        nextVec[k] = ZumbUtils.clamp(Math.round(currentVal + shift), 5, 100);
      }
      profile.taste_vector = nextVec;
      ZumbStore.emit('profile:updated', profile);
    }

    const job = {
      type: 'interaction',
      payload: {
        user_id: profile.id,
        track_id: track.id,
        action_type: actionType,
        watch_seconds: Math.max(0, Math.round(watchSeconds)),
        tags: track.tags || {},
        delta
      },
      createdAt: Date.now()
    };

    if (!navigator.onLine || ZumbStore.state.offlineMode || !this.client) {
      await zumbDB.put('sync_queue', job);
      return;
    }

    const ok = await this.executeInteractionJob(job.payload);
    if (!ok) {
      await zumbDB.put('sync_queue', job);
    }
  }

  async executeInteractionJob(payload) {
    try {
      const { error: intErr } = await this.client.from('interactions').insert({
        user_id: payload.user_id,
        track_id: payload.track_id,
        action_type: payload.action_type,
        watch_seconds: payload.watch_seconds
      });
      if (intErr) return false;

      if (payload.delta !== 0) {
        const { error: rpcErr } = await this.client.rpc('update_taste_vector', {
          p_user_id: payload.user_id,
          p_track_tags: payload.tags,
          p_delta: payload.delta
        });
        if (rpcErr) return false;
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  async flushSyncQueue() {
    if (!navigator.onLine || ZumbStore.state.offlineMode || !this.client) return;
    const pending = await zumbDB.getAll('sync_queue');
    if (!pending || pending.length === 0) return;

    for (const item of pending) {
      let success = false;
      if (item.type === 'interaction') {
        success = await this.executeInteractionJob(item.payload);
      } else if (item.type === 'profile_patch') {
        const { error } = await this.client
          .from('profiles')
          .update(item.payload.patch)
          .eq('id', item.payload.id);
        success = !error;
      }
      if (success) {
        await zumbDB.delete('sync_queue', item.queueId);
      }
    }
  }

  startBackgroundSync() {
    clearInterval(this.syncTimer);
    this.syncTimer = setInterval(() => this.flushSyncQueue(), ZUMB_CONFIG.SYNC_INTERVAL_MS);
    window.addEventListener('online', () => {
      ZumbStore.state.online = true;
      ZumbUtils.toast('Conexión restaurada · Sincronizando datos');
      this.flushSyncQueue();
    });
    window.addEventListener('offline', () => {
      ZumbStore.state.online = false;
      ZumbUtils.toast('Sin señal · Modo caché local activo');
    });
  }
}

const zumbAPI = new ZumbBackendService();

// ============================================================================
// MÓDULO 2: DUAL PLAYER POOL YOUTUBE (0 MS LATENCIA) & REPRODUCTOR EXPANDIDO
// ============================================================================

class ZumbDualAudioEngine {
  constructor() {
    this.primaryPlayer = null;
    this.preloadPlayer = null;
    this.primaryReady = false;
    this.preloadReady = false;
    this.preloadedVideoId = null;
    this.preloadedStartSec = 0;
    this.activeTrack = null;
    this.progressTimer = null;
    this.preloadTimer = null;
    this.isScrubbing = false;
    this.isApiInjected = false;
  }

  injectYouTubeAPI() {
    if (this.isApiInjected) return;
    this.isApiInjected = true;

    window.onYouTubeIframeAPIReady = () => {
      this.createPlayers();
    };

    if (window.YT && typeof window.YT.Player === 'function') {
      this.createPlayers();
      return;
    }

    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    tag.async = true;
    document.head.appendChild(tag);
  }

  createPlayers() {
    const baseVars = {
      autoplay: 0,
      controls: 0,
      disablekb: 1,
      fs: 0,
      iv_load_policy: 3,
      modestbranding: 1,
      playsinline: 1,
      rel: 0,
      origin: window.location.origin
    };

    this.primaryPlayer = new YT.Player('yt-player', {
      height: '10',
      width: '10',
      playerVars: baseVars,
      events: {
        onReady: () => {
          this.primaryReady = true;
          if (ZumbStore.state.audioUnlocked && this.activeTrack) {
            this.playTrack(this.activeTrack);
          }
        },
        onStateChange: (event) => this.handlePrimaryStateChange(event),
        onError: (event) => this.handlePrimaryError(event)
      }
    });

    this.preloadPlayer = new YT.Player('yt-player-preload', {
      height: '10',
      width: '10',
      playerVars: baseVars,
      events: {
        onReady: () => {
          this.preloadReady = true;
          if (this.preloadPlayer && typeof this.preloadPlayer.mute === 'function') {
            this.preloadPlayer.mute();
          }
        }
      }
    });
  }

  unlockAudioFromGesture() {
    ZumbStore.state.audioUnlocked = true;
    ZumbUtils.haptic(20);

    if (this.primaryReady && this.primaryPlayer) {
      try {
        this.primaryPlayer.unMute();
        this.primaryPlayer.setVolume(100);
      } catch (_) {}
    }
    if (this.preloadReady && this.preloadPlayer) {
      try {
        this.preloadPlayer.mute();
      } catch (_) {}
    }

    if (this.activeTrack) {
      this.playTrack(this.activeTrack);
    }
  }

  getClipBounds(track) {
    const start = Math.max(0, Number(track?.hook_start) || 0);
    const preferredLen = Number(ZumbStore.state.settings.clipDuration) || 30;
    const dbEnd = Number(track?.hook_end);
    const end = dbEnd && dbEnd > start ? dbEnd : start + preferredLen;
    return {
      start,
      end,
      duration: Math.max(1, end - start)
    };
  }

  playTrack(track) {
    if (!track || !track.youtube_id) return;
    this.activeTrack = track;

    zumbDB.addHistoryEntry(track);
    ZumbStore.emit('track:changed', track);

    if (!ZumbStore.state.audioUnlocked || !this.primaryReady || !this.primaryPlayer) {
      return;
    }

    const { start } = this.getClipBounds(track);

    try {
      this.primaryPlayer.loadVideoById({
        videoId: track.youtube_id,
        startSeconds: start
      });
      if (ZumbStore.state.isMuted) {
        this.primaryPlayer.mute();
      } else {
        this.primaryPlayer.unMute();
        this.primaryPlayer.setVolume(100);
      }
      this.primaryPlayer.playVideo();
    } catch (err) {
      console.error('[ZumbAudio] Error cargando pista:', err);
    }

    this.scheduleNextTrackPreload();
  }

  scheduleNextTrackPreload() {
    clearTimeout(this.preloadTimer);
    if (!ZumbStore.state.settings.preloadNext) return;
    if (!this.preloadReady || !this.preloadPlayer) return;

    this.preloadTimer = setTimeout(() => {
      const tracks = ZumbStore.state.feedTracks;
      const nextIdx = ZumbStore.state.activeFeedIndex + 1;
      const nextTrack = tracks[nextIdx];
      if (!nextTrack || !nextTrack.youtube_id) return;
      if (this.preloadedVideoId === nextTrack.youtube_id) return;

      const { start } = this.getClipBounds(nextTrack);
      this.preloadedVideoId = nextTrack.youtube_id;
      this.preloadedStartSec = start;

      try {
        this.preloadPlayer.mute();
        this.preloadPlayer.cueVideoById({
          videoId: nextTrack.youtube_id,
          startSeconds: start
        });
      } catch (_) {}
    }, ZUMB_CONFIG.PRELOAD_DELAY_MS);
  }

  handlePrimaryStateChange(event) {
    const YTState = window.YT?.PlayerState;
    if (!YTState) return;

    if (event.data === YTState.PLAYING) {
      ZumbStore.state.isPlaying = true;
      ZumbStore.emit('playback:state', { playing: true });
      this.startProgressLoop();
    } else if (event.data === YTState.PAUSED) {
      ZumbStore.state.isPlaying = false;
      ZumbStore.emit('playback:state', { playing: false });
      clearInterval(this.progressTimer);
    } else if (event.data === YTState.ENDED) {
      this.handleClipCycleEnd();
    }
  }

  handlePrimaryError() {
    ZumbUtils.toast('Pista no disponible · Saltando...');
    ZumbStore.emit('playback:error', this.activeTrack);
  }

  togglePlayPause() {
    if (!this.primaryReady || !this.primaryPlayer) return;
    try {
      const state = this.primaryPlayer.getPlayerState();
      if (state === YT.PlayerState.PLAYING) {
        this.primaryPlayer.pauseVideo();
      } else {
        if (!ZumbStore.state.audioUnlocked) {
          this.unlockAudioFromGesture();
        } else {
          this.primaryPlayer.playVideo();
        }
      }
    } catch (_) {}
  }

  pause() {
    if (!this.primaryReady || !this.primaryPlayer) return;
    try {
      this.primaryPlayer.pauseVideo();
    } catch (_) {}
  }

  toggleMute() {
    if (!this.primaryReady || !this.primaryPlayer) return;
    ZumbStore.state.isMuted = !ZumbStore.state.isMuted;
    try {
      if (ZumbStore.state.isMuted) {
        this.primaryPlayer.mute();
      } else {
        this.primaryPlayer.unMute();
        this.primaryPlayer.setVolume(100);
      }
    } catch (_) {}
    ZumbStore.emit('playback:mute', ZumbStore.state.isMuted);
  }

  seekRelativeToHook(offsetSec) {
    if (!this.primaryReady || !this.primaryPlayer || !this.activeTrack) return;
    const { start } = this.getClipBounds(this.activeTrack);
    const targetSec = ZumbStore.state.loopHookOnly ? start + offsetSec : offsetSec;
    try {
      this.primaryPlayer.seekTo(Math.max(0, targetSec), true);
    } catch (_) {}
  }

  handleClipCycleEnd() {
    if (!this.activeTrack) return;
    const { start } = this.getClipBounds(this.activeTrack);

    if (ZumbStore.state.settings.autoAdvance && ZumbStore.state.activeView === 'view-feed') {
      ZumbStore.emit('feed:advance_next');
      return;
    }

    try {
      this.primaryPlayer.seekTo(start, true);
      this.primaryPlayer.playVideo();
    } catch (_) {}
  }

  startProgressLoop() {
    clearInterval(this.progressTimer);
    this.progressTimer = setInterval(() => {
      if (!this.primaryReady || !this.primaryPlayer || !this.activeTrack) return;
      if (typeof this.primaryPlayer.getCurrentTime !== 'function') return;

      const currentAbs = this.primaryPlayer.getCurrentTime();
      const { start, end, duration } = this.getClipBounds(this.activeTrack);

      if (ZumbStore.state.loopHookOnly && currentAbs >= end) {
        this.handleClipCycleEnd();
        return;
      }

      const elapsed = ZumbStore.state.loopHookOnly
        ? Math.max(0, currentAbs - start)
        : Math.max(0, currentAbs);
      const total = ZumbStore.state.loopHookOnly
        ? duration
        : Math.max(1, this.primaryPlayer.getDuration() || duration);
      const percent = Math.min(100, Math.max(0, (elapsed / total) * 100));

      ZumbStore.emit('playback:progress', {
        elapsed,
        total,
        percent,
        track: this.activeTrack
      });
    }, 150);
  }
}

const zumbAudio = new ZumbDualAudioEngine();

// ============================================================================
// 5. CONTROLADOR DEL REPRODUCTOR EXPANDIDO (#dialog-now-playing)
// ============================================================================

const NowPlayingController = {
  dialog: null,

  init() {
    this.dialog = document.getElementById('dialog-now-playing');
    if (!this.dialog) return;

    this.bindEvents();

    ZumbStore.on('track:changed', (track) => this.syncTrackUI(track));
    ZumbStore.on('playback:state', ({ playing }) => this.syncPlayIcon(playing));
    ZumbStore.on('playback:mute', (muted) => this.syncMuteIcon(muted));
    ZumbStore.on('playback:progress', (data) => this.syncProgressUI(data));
  },

  openWithCurrentTrack() {
    const track = zumbAudio.activeTrack || ZumbStore.state.feedTracks[ZumbStore.state.activeFeedIndex];
    if (!track) return;
    this.syncTrackUI(track);
    if (typeof this.dialog.showModal === 'function') {
      this.dialog.showModal();
    } else {
      this.dialog.setAttribute('open', '');
    }
  },

  syncTrackUI(track) {
    if (!track) return;
    const { start, end } = zumbAudio.getClipBounds(track);

    const channelMap = {
      'for-you': 'Para ti',
      tops: 'Tops CR',
      fresh: 'Calle Nueva'
    };
    const srcEl = document.getElementById('np-source-channel');
    if (srcEl) srcEl.textContent = channelMap[ZumbStore.state.activeFeedChannel] || 'Zumb';

    const artEl = document.getElementById('np-artwork');
    if (artEl) {
      artEl.src = ZumbUtils.getSafeCoverUrl(track);
      artEl.alt = `${track.title} — ${track.artist}`;
    }

    const hookWinEl = document.getElementById('np-hook-window');
    if (hookWinEl) {
      const span = hookWinEl.querySelector('span');
      if (span) {
        span.textContent = `Coro · ${ZumbUtils.formatSeconds(start)} – ${ZumbUtils.formatSeconds(end)}`;
      }
    }

    const titleEl = document.getElementById('np-title');
    if (titleEl) titleEl.textContent = track.title || 'Sin título';

    const artistEl = document.getElementById('np-artist');
    if (artistEl) artistEl.textContent = track.artist || 'Artista desconocido';

    const vibeEl = document.getElementById('np-meta-vibe');
    if (vibeEl) vibeEl.textContent = ZumbUtils.getDominantVibe(track.tags);

    const bpmEl = document.getElementById('np-meta-bpm');
    if (bpmEl) bpmEl.textContent = `${track.bpm || 94} BPM`;

    const regionEl = document.getElementById('np-meta-region');
    if (regionEl) regionEl.textContent = track.region || 'Urbano Latino';

    const popMeter = document.getElementById('np-meta-popularity');
    if (popMeter) {
      const score = Number(track.popularity_score) || 85;
      popMeter.value = score;
      popMeter.textContent = `${score}%`;
    }

    const ytLink = document.getElementById('np-link-ytmusic');
    if (ytLink && track.youtube_id) {
      ytLink.href = `https://music.youtube.com/watch?v=${track.youtube_id}`;
    }

    const likeBtn = document.getElementById('np-btn-like');
    if (likeBtn) {
      likeBtn.classList.toggle('liked', ZumbStore.state.likedIds.has(track.id));
    }
    const saveBtn = document.getElementById('np-btn-save');
    if (saveBtn) {
      saveBtn.classList.toggle('saved', ZumbStore.state.savedIds.has(track.id));
    }

    this.renderLyrics(track);
  },

  renderLyrics(track) {
    const listEl = document.getElementById('np-lyrics-list');
    if (!listEl) return;

    const lines = Array.isArray(track.lyrics) && track.lyrics.length > 0
      ? track.lyrics
      : [
          { time: 0, text: `♪ ${track.title} — ${track.artist}` },
          { time: 8, text: 'Fragmento del coro seleccionado por vibra' },
          { time: 18, text: 'Toca ↗ para escuchar la versión completa' }
        ];

    listEl.innerHTML = '';
    lines.forEach((line, i) => {
      const li = document.createElement('li');
      li.className = i === 0 ? 'lyric-line active' : 'lyric-line';
      li.dataset.time = String(line.time || 0);
      li.textContent = line.text;
      listEl.appendChild(li);
    });
  },

  syncProgressUI({ elapsed, total, percent }) {
    const scrubber = document.getElementById('np-scrubber');
    const curOut = document.getElementById('np-time-current');
    const totTime = document.getElementById('np-time-total');

    if (scrubber && !zumbAudio.isScrubbing) {
      scrubber.max = String(Math.round(total));
      scrubber.value = String(elapsed.toFixed(1));
    }
    if (curOut) curOut.textContent = ZumbUtils.formatSeconds(elapsed);
    if (totTime) totTime.textContent = ZumbUtils.formatSeconds(total);

    const listEl = document.getElementById('np-lyrics-list');
    if (listEl) {
      const items = [...listEl.querySelectorAll('.lyric-line')];
      let activeItem = items[0];
      for (const item of items) {
        if (elapsed >= Number(item.dataset.time || 0)) {
          activeItem = item;
        }
      }
      items.forEach((it) => it.classList.toggle('active', it === activeItem));
    }

    const activeSlide = document.querySelectorAll('.track-slide')[ZumbStore.state.activeFeedIndex];
    if (activeSlide) {
      const bar = activeSlide.querySelector('.clip-progress-bar');
      const wrap = activeSlide.querySelector('.clip-progress-wrap');
      if (bar) bar.style.width = `${percent}%`;
      if (wrap) wrap.setAttribute('aria-valuenow', String(Math.round(percent)));
    }
  },

  syncPlayIcon(playing) {
    const btn = document.getElementById('np-btn-play-pause');
    if (!btn) return;
    const useEl = btn.querySelector('use');
    if (useEl) {
      useEl.setAttribute('href', playing ? '#icon-pause' : '#icon-play');
    }
  },

  syncMuteIcon(muted) {
    const btn = document.getElementById('np-btn-mute');
    if (!btn) return;
    const useEl = btn.querySelector('use');
    if (useEl) {
      useEl.setAttribute('href', muted ? '#icon-volume-off' : '#icon-volume-on');
    }
  },

  bindEvents() {
    const scrubber = document.getElementById('np-scrubber');
    if (scrubber) {
      scrubber.addEventListener('pointerdown', () => {
        zumbAudio.isScrubbing = true;
      });
      scrubber.addEventListener('input', () => {
        const curOut = document.getElementById('np-time-current');
        if (curOut) curOut.textContent = ZumbUtils.formatSeconds(scrubber.value);
      });
      scrubber.addEventListener('change', () => {
        zumbAudio.seekRelativeToHook(Number(scrubber.value));
        zumbAudio.isScrubbing = false;
      });
    }

    document.getElementById('np-btn-play-pause')?.addEventListener('click', () => {
      ZumbUtils.haptic(15);
      zumbAudio.togglePlayPause();
    });

    document.getElementById('np-btn-mute')?.addEventListener('click', () => {
      ZumbUtils.haptic(15);
      zumbAudio.toggleMute();
    });

    document.getElementById('np-btn-prev')?.addEventListener('click', () => {
      ZumbUtils.haptic(15);
      ZumbStore.emit('feed:advance_prev');
    });

    document.getElementById('np-btn-next')?.addEventListener('click', () => {
      ZumbUtils.haptic(15);
      ZumbStore.emit('feed:advance_next');
    });

    document.getElementById('np-btn-loop-mode')?.addEventListener('click', (e) => {
      ZumbUtils.haptic(15);
      ZumbStore.state.loopHookOnly = !ZumbStore.state.loopHookOnly;
      const btn = e.currentTarget;
      btn.classList.toggle('active', ZumbStore.state.loopHookOnly);
      btn.setAttribute('aria-pressed', String(ZumbStore.state.loopHookOnly));
      const statusEl = document.getElementById('np-loop-status');
      if (statusEl) {
        statusEl.textContent = ZumbStore.state.loopHookOnly
          ? 'Bucle de coro activo'
          : 'Reproduciendo pista completa';
      }
    });

    document.getElementById('np-btn-like')?.addEventListener('click', () => {
      ZumbStore.emit('track:toggle_like', zumbAudio.activeTrack);
    });

    document.getElementById('np-btn-save')?.addEventListener('click', () => {
      ZumbStore.emit('track:toggle_save', zumbAudio.activeTrack);
    });
  }
};

// ============================================================================
// MÓDULO 3: ONBOARDING, FEED VERTICAL INFINITO, EXPLORADOR CR Y BLIND BATTLE
// ============================================================================

const OnboardingController = {
  form: null,
  currentStep: 1,
  totalSteps: 4,
  workingVector: null,

  init() {
    this.form = document.getElementById('onboarding-form');
    if (!this.form) return;
    this.bindEvents();
  },

  start(profile) {
    this.currentStep = 1;
    this.workingVector = {
      perreo: 50,
      trap: 50,
      melodico: 50,
      chill: 50,
      mainstream: 50,
      ...(profile?.taste_vector || {})
    };
    this.form.reset();
    this.showStep(1);
  },

  showStep(stepNumber) {
    this.currentStep = stepNumber;
    this.form.querySelectorAll('.ob-step-panel').forEach((panel) => {
      const s = Number(panel.dataset.step);
      panel.classList.toggle('hidden', s !== stepNumber);
    });

    document.querySelectorAll('.ob-progress-dots .ob-dot').forEach((dot) => {
      const s = Number(dot.dataset.stepDot);
      dot.classList.toggle('done', s <= stepNumber);
    });
  },

  applyWeightsFromInput(inputEl) {
    if (!inputEl || !inputEl.dataset.weights) return;
    try {
      const weights = JSON.parse(inputEl.dataset.weights);
      for (const [key, delta] of Object.entries(weights)) {
        const current = Number(this.workingVector[key]) || 50;
        this.workingVector[key] = ZumbUtils.clamp(current + Number(delta), 5, 100);
      }
    } catch (_) {}
  },

  async completeOnboarding(skipped = false) {
    ZumbUtils.haptic(25);
    const regions = [...this.form.querySelectorAll('input[name="ob_regions"]:checked')].map(
      (el) => el.value
    );

    const patch = {
      taste_vector: this.workingVector,
      onboarding_completed: true,
      preferred_regions: regions.length > 0 ? regions : ['cr', 'pr', 'co']
    };

    await zumbAPI.updateProfileFields(patch);
    ZumbUtils.toast(skipped ? 'Frecuencia estándar activada' : '¡Frecuencia calibrada!');
    ZumbStore.emit('onboarding:completed');
  },

  bindEvents() {
    this.form.querySelectorAll('input[type="radio"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        ZumbUtils.haptic(16);
        this.applyWeightsFromInput(radio);
        if (this.currentStep < this.totalSteps) {
          setTimeout(() => this.showStep(this.currentStep + 1), 160);
        }
      });
    });

    this.form.addEventListener('submit', async (e) => {
      e.preventDefault();
      await this.completeOnboarding(false);
    });

    document.getElementById('btn-skip-onboarding')?.addEventListener('click', async () => {
      await this.completeOnboarding(true);
    });
  }
};

// ============================================================================
// 7. CONTROLADOR DEL FEED VERTICAL INFINITO (#view-feed)
// ============================================================================

const FeedController = {
  container: null,
  observer: null,
  isLoadingMore: false,

  init() {
    this.container = document.getElementById('feed-container');
    if (!this.container) return;
    this.bindGlobalEvents();
  },

  bindGlobalEvents() {
    document.getElementById('btn-unlock-audio')?.addEventListener('click', () => {
      document.getElementById('sound-gate')?.classList.add('hidden');
      zumbAudio.unlockAudioFromGesture();
    });

    document.querySelectorAll('.feed-tabs .tab').forEach((tab) => {
      tab.addEventListener('click', async () => {
        const channel = tab.dataset.feed;
        if (!channel || channel === ZumbStore.state.activeFeedChannel) return;

        ZumbUtils.haptic(15);
        ZumbStore.state.activeFeedChannel = channel;

        document.querySelectorAll('.feed-tabs .tab').forEach((t) => {
          const isSelected = t === tab;
          t.classList.toggle('active', isSelected);
          t.setAttribute('aria-selected', String(isSelected));
        });

        await this.loadAndRender();
      });
    });

    document.querySelectorAll('.mood-ribbon .mood-chip').forEach((chip) => {
      chip.addEventListener('click', async () => {
        const mood = chip.dataset.mood || 'all';
        if (mood === ZumbStore.state.activeMoodFilter) return;

        ZumbUtils.haptic(15);
        ZumbStore.state.activeMoodFilter = mood;

        document.querySelectorAll('.mood-ribbon .mood-chip').forEach((c) => {
          c.classList.toggle('active', c === chip);
        });

        await this.loadAndRender();
      });
    });

    ZumbStore.on('playback:state', ({ playing }) => {
      const slides = this.container.querySelectorAll('.track-slide');
      const activeSlide = slides[ZumbStore.state.activeFeedIndex];
      if (!activeSlide) return;
      activeSlide.classList.toggle('is-playing', playing);
      activeSlide.classList.toggle('is-paused', !playing);
    });

    ZumbStore.on('playback:error', () => {
      this.scrollToIndex(ZumbStore.state.activeFeedIndex + 1);
    });

    ZumbStore.on('feed:advance_next', () => {
      this.scrollToIndex(ZumbStore.state.activeFeedIndex + 1);
    });

    ZumbStore.on('feed:advance_prev', () => {
      this.scrollToIndex(Math.max(0, ZumbStore.state.activeFeedIndex - 1));
    });

    ZumbStore.on('track:toggle_like', (track) => this.handleToggleLike(track));
    ZumbStore.on('track:toggle_save', (track) => this.handleToggleSave(track));
  },

  async loadAndRender() {
    const channel = ZumbStore.state.activeFeedChannel;
    const mood = ZumbStore.state.activeMoodFilter;

    let tracks = [];
    if (channel === 'for-you') {
      tracks = await zumbAPI.fetchForYouFeed(20, 0);
    } else if (channel === 'tops') {
      tracks = await zumbAPI.fetchAllTracks(35);
    } else {
      const all = await zumbAPI.fetchAllTracks(35);
      tracks = [...all].reverse();
    }

    if (mood !== 'all') {
      const filtered = tracks.filter((t) => {
        const tags = t.tags || {};
        return (Number(tags[mood]) || 0) >= 55;
      });
      if (filtered.length > 0) {
        tracks = filtered;
      } else {
        ZumbUtils.toast(`Mostrando selección cercana a ${mood}`);
      }
    }

    ZumbStore.state.feedTracks = tracks;
    ZumbStore.state.activeFeedIndex = 0;
    this.renderSlides(tracks, false);

    if (tracks.length > 0) {
      this.activateSlideAt(0);
    }
  },

  renderSlides(tracks, append = false) {
    if (!append) {
      if (this.observer) this.observer.disconnect();
      this.container.innerHTML = '';
    }

    const tpl = document.getElementById('tpl-feed-slide');
    if (!tpl) return;

    const startOffset = append ? this.container.querySelectorAll('.track-slide').length : 0;
    const fragment = document.createDocumentFragment();

    tracks.forEach((track, i) => {
      const idx = startOffset + i;
      const clone = tpl.content.cloneNode(true);
      const article = clone.querySelector('.track-slide');
      article.dataset.index = String(idx);
      article.dataset.trackId = String(track.id);
      article.style.setProperty('--slide-color', track.dominant_color || '#2b1d28');

      const img = clone.querySelector('.slide-cover-img');
      img.src = ZumbUtils.getSafeCoverUrl(track);
      img.alt = `${track.title} — ${track.artist}`;

      const { duration } = zumbAudio.getClipBounds(track);
      const durLabel = clone.querySelector('.hook-duration-label');
      if (durLabel) durLabel.textContent = `Coro · ${Math.round(duration)}s`;

      const titleEl = clone.querySelector('.track-title');
      if (titleEl) titleEl.textContent = track.title || 'Sin título';

      const artistEl = clone.querySelector('.track-artist');
      if (artistEl) artistEl.textContent = track.artist || 'Artista';

      const likeBtn = clone.querySelector('.btn-like');
      if (likeBtn) {
        likeBtn.classList.toggle('liked', ZumbStore.state.likedIds.has(track.id));
        likeBtn.addEventListener('click', () => this.handleToggleLike(track));
      }

      const saveBtn = clone.querySelector('.btn-save');
      if (saveBtn) {
        saveBtn.classList.toggle('saved', ZumbStore.state.savedIds.has(track.id));
        saveBtn.addEventListener('click', () => this.handleToggleSave(track));
      }

      const shareBtn = clone.querySelector('.btn-share-slide');
      if (shareBtn) {
        shareBtn.addEventListener('click', () => {
          ZumbStore.emit('share:open_track', track);
        });
      }

      const fullBtn = clone.querySelector('.btn-full');
      if (fullBtn) {
        fullBtn.addEventListener('click', () => {
          if (track.youtube_id) {
            window.open(`https://music.youtube.com/watch?v=${track.youtube_id}`, '_blank', 'noopener');
          }
        });
      }

      const openNpBtn = clone.querySelector('.btn-open-now-playing');
      if (openNpBtn) {
        openNpBtn.addEventListener('click', () => {
          NowPlayingController.openWithCurrentTrack();
        });
      }

      const stage = clone.querySelector('.artwork-stage');
      const popHeart = clone.querySelector('.double-tap-heart');
      let lastTapTime = 0;

      stage.addEventListener('click', () => {
        const now = Date.now();
        if (now - lastTapTime < 280) {
          popHeart?.classList.remove('pop');
          void popHeart?.offsetWidth;
          popHeart?.classList.add('pop');
          if (!ZumbStore.state.likedIds.has(track.id)) {
            this.handleToggleLike(track);
          } else {
            ZumbUtils.haptic(20);
          }
        } else {
          zumbAudio.togglePlayPause();
        }
        lastTapTime = now;
      });

      fragment.appendChild(clone);
    });

    this.container.appendChild(fragment);
    this.setupIntersectionObserver();
  },

  setupIntersectionObserver() {
    if (this.observer) {
      this.observer.disconnect();
    }

    // 1. Detección matemática directa por posición de scroll (infalible en iOS Safari)
    this.container.onscroll = ZumbUtils.debounce(() => {
      const slideHeight = this.container.clientHeight || window.innerHeight;
      if (slideHeight <= 0) return;
      const calculatedIdx = Math.round(this.container.scrollTop / slideHeight);
      const maxIdx = ZumbStore.state.feedTracks.length - 1;
      const safeIdx = Math.max(0, Math.min(maxIdx, calculatedIdx));

      if (safeIdx !== ZumbStore.state.activeFeedIndex) {
        this.activateSlideAt(safeIdx);
      }
    }, 110);

    // 2. Respaldo con IntersectionObserver
    this.observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.65) {
            const nextIdx = Number(entry.target.dataset.index);
            if (nextIdx !== ZumbStore.state.activeFeedIndex) {
              this.activateSlideAt(nextIdx);
            }
          }
        });
      },
      { root: this.container, threshold: 0.65 }
    );

    this.container.querySelectorAll('.track-slide').forEach((slide) => {
      this.observer.observe(slide);
    });
  },

  activateSlideAt(newIndex) {
    const prevIdx = ZumbStore.state.activeFeedIndex;
    const prevTrack = ZumbStore.state.feedTracks[prevIdx];
    const elapsedSec = (Date.now() - ZumbStore.state.slideEnteredAt) / 1000;

    if (
      ZumbStore.state.audioUnlocked &&
      prevTrack &&
      prevIdx !== newIndex &&
      elapsedSec < ZUMB_CONFIG.SKIP_PENALTY_THRESHOLD_SEC &&
      !ZumbStore.state.likedIds.has(prevTrack.id)
    ) {
      zumbAPI.recordInteractionAndTaste(prevTrack, 'skip', -3, elapsedSec);
    }

    ZumbStore.state.activeFeedIndex = newIndex;
    ZumbStore.state.slideEnteredAt = Date.now();

    this.container.querySelectorAll('.track-slide').forEach((slide, i) => {
      if (i !== newIndex) {
        slide.classList.remove('is-playing', 'is-paused');
      }
    });

    const targetTrack = ZumbStore.state.feedTracks[newIndex];
    if (targetTrack) {
      zumbAudio.playTrack(targetTrack);
    }

    // Paginación infinita: pedir 20 pistas más al acercarse al final
    const remaining = ZumbStore.state.feedTracks.length - 1 - newIndex;
    if (remaining <= 4 && !this.isLoadingMore && ZumbStore.state.activeFeedChannel === 'for-you') {
      this.isLoadingMore = true;
      const offset = ZumbStore.state.feedTracks.length;
      zumbAPI.fetchForYouFeed(20, offset).then((moreTracks) => {
        if (Array.isArray(moreTracks) && moreTracks.length > 0) {
          const existingIds = new Set(ZumbStore.state.feedTracks.map((t) => t.id));
          const uniqueNew = moreTracks.filter((t) => !existingIds.has(t.id));
          if (uniqueNew.length > 0) {
            ZumbStore.state.feedTracks.push(...uniqueNew);
            this.renderSlides(uniqueNew, true);
          }
        }
        this.isLoadingMore = false;
      });
    }
  },

  scrollToIndex(targetIdx) {
    const slides = this.container.querySelectorAll('.track-slide');
    if (slides.length === 0) return;
    const safeIdx = targetIdx >= slides.length ? 0 : Math.max(0, targetIdx);
    slides[safeIdx]?.scrollIntoView({ behavior: 'smooth' });
  },

  async handleToggleLike(track) {
    if (!track) return;
    ZumbUtils.haptic(25);
    const isLiked = ZumbStore.state.likedIds.has(track.id);

    if (isLiked) {
      ZumbStore.state.likedIds.delete(track.id);
    } else {
      ZumbStore.state.likedIds.add(track.id);
      ZumbUtils.toast(`♥ Afinando tu vibra con ${track.artist}`);
      const watchSec = (Date.now() - ZumbStore.state.slideEnteredAt) / 1000;
      await zumbAPI.recordInteractionAndTaste(track, 'like', 6, watchSec);
    }

    ZumbStore.persistPreferences();
    this.syncTrackActionButtons(track.id);
    ZumbStore.emit('library:updated');
  },

  async handleToggleSave(track) {
    if (!track) return;
    ZumbUtils.haptic(18);
    const isSaved = ZumbStore.state.savedIds.has(track.id);

    if (isSaved) {
      ZumbStore.state.savedIds.delete(track.id);
      ZumbUtils.toast('Quitada de tu bóveda');
    } else {
      ZumbStore.state.savedIds.add(track.id);
      ZumbUtils.toast('＋ Guardada en tu bóveda');
      await zumbAPI.recordInteractionAndTaste(track, 'save', 3, 10);
    }

    ZumbStore.persistPreferences();
    this.syncTrackActionButtons(track.id);
    ZumbStore.emit('library:updated');
  },

  syncTrackActionButtons(trackId) {
    const liked = ZumbStore.state.likedIds.has(trackId);
    const saved = ZumbStore.state.savedIds.has(trackId);

    this.container.querySelectorAll(`.track-slide[data-track-id="${trackId}"]`).forEach((slide) => {
      slide.querySelector('.btn-like')?.classList.toggle('liked', liked);
      slide.querySelector('.btn-save')?.classList.toggle('saved', saved);
    });

    if (zumbAudio.activeTrack?.id === trackId) {
      document.getElementById('np-btn-like')?.classList.toggle('liked', liked);
      document.getElementById('np-btn-save')?.classList.toggle('saved', saved);
    }
  }
};

// ============================================================================
// 8. CONTROLADOR DE EXPLORACIÓN & RADAR COSTA RICA (#view-explore)
// ============================================================================

const ExploreController = {
  init() {
    this.bindEvents();
  },

  async refresh() {
    const catalog = ZumbStore.state.catalogTracks.length > 0
      ? ZumbStore.state.catalogTracks
      : await zumbAPI.fetchAllTracks(40);

    this.renderProvinceRanking(catalog, ZumbStore.state.activeProvinceFilter);
    this.renderArtistsRow(catalog);
  },

  bindEvents() {
    const searchInput = document.getElementById('explore-search-input');
    const clearBtn = document.getElementById('btn-clear-search');
    const resultsBox = document.getElementById('explore-search-results');

    const runSearch = ZumbUtils.debounce((query) => {
      const q = query.trim().toLowerCase();
      if (!q) {
        resultsBox?.classList.add('hidden');
        clearBtn?.classList.add('hidden');
        return;
      }

      clearBtn?.classList.remove('hidden');
      const catalog = ZumbStore.state.catalogTracks;
      const matches = catalog.filter((t) => {
        const title = (t.title || '').toLowerCase();
        const artist = (t.artist || '').toLowerCase();
        const vibe = ZumbUtils.getDominantVibe(t.tags).toLowerCase();
        return title.includes(q) || artist.includes(q) || vibe.includes(q);
      });

      this.renderTrackRowsInto(resultsBox, matches, false);
      resultsBox?.classList.remove('hidden');
    }, 200);

    searchInput?.addEventListener('input', (e) => runSearch(e.target.value));

    document.getElementById('explore-search-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      runSearch(searchInput?.value || '');
    });

    clearBtn?.addEventListener('click', () => {
      if (searchInput) searchInput.value = '';
      resultsBox?.classList.add('hidden');
      clearBtn.classList.add('hidden');
    });

    document.querySelectorAll('.scenario-card').forEach((card) => {
      card.addEventListener('click', () => {
        ZumbUtils.haptic(18);
        const scenarioMap = {
          carro: 'trap',
          previa: 'perreo',
          despecho: 'melodico',
          playa: 'chill'
        };
        const targetMood = scenarioMap[card.dataset.scenario] || 'all';
        ZumbStore.state.activeMoodFilter = targetMood;

        document.querySelectorAll('.mood-ribbon .mood-chip').forEach((chip) => {
          chip.classList.toggle('active', chip.dataset.mood === targetMood);
        });

        ZumbStore.emit('navigation:switch_view', 'view-feed');
        FeedController.loadAndRender();
      });
    });

    document.querySelectorAll('.province-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        ZumbUtils.haptic(14);
        const prov = pill.dataset.province || 'all';
        ZumbStore.state.activeProvinceFilter = prov;

        document.querySelectorAll('.province-pill').forEach((p) => {
          p.classList.toggle('active', p === pill);
        });

        this.renderProvinceRanking(ZumbStore.state.catalogTracks, prov);
      });
    });
  },

  renderProvinceRanking(catalog, province) {
    const listEl = document.getElementById('cr-trending-list');
    if (!listEl) return;

    let filtered = [...catalog];
    if (province !== 'all') {
      const byProv = filtered.filter((t) =>
        Array.isArray(t.provinces) && t.provinces.includes(province)
      );
      if (byProv.length > 0) {
        filtered = byProv;
      } else {
        const offset = province.length % Math.max(1, filtered.length);
        filtered = [...filtered.slice(offset), ...filtered.slice(0, offset)];
      }
    }

    this.renderTrackRowsInto(listEl, filtered.slice(0, 10), true);
  },

  renderArtistsRow(catalog) {
    const rowEl = document.getElementById('explore-artists-row');
    const tpl = document.getElementById('tpl-artist-chip');
    if (!rowEl || !tpl) return;

    const seenArtists = new Map();
    catalog.forEach((track) => {
      const primaryArtist = String(track.artist || '').split(',')[0].trim();
      if (primaryArtist && !seenArtists.has(primaryArtist)) {
        seenArtists.set(primaryArtist, ZumbUtils.getSafeCoverUrl(track));
      }
    });

    rowEl.innerHTML = '';
    const fragment = document.createDocumentFragment();

    seenArtists.forEach((coverUrl, artistName) => {
      const clone = tpl.content.cloneNode(true);
      const btn = clone.querySelector('.artist-chip');
      const img = clone.querySelector('.artist-avatar');
      const span = clone.querySelector('.artist-name');

      img.src = coverUrl;
      img.alt = artistName;
      span.textContent = artistName;

      btn.addEventListener('click', () => {
        const searchInput = document.getElementById('explore-search-input');
        if (searchInput) {
          searchInput.value = artistName;
          searchInput.dispatchEvent(new Event('input'));
        }
      });

      fragment.appendChild(clone);
    });

    rowEl.appendChild(fragment);
  },

  renderTrackRowsInto(containerEl, tracks, showRank = true) {
    const tpl = document.getElementById('tpl-track-row');
    if (!containerEl || !tpl) return;

    containerEl.innerHTML = '';
    if (!tracks || tracks.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'block-meta';
      empty.textContent = 'Sin resultados para esa búsqueda.';
      containerEl.appendChild(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    tracks.forEach((track, index) => {
      const clone = tpl.content.cloneNode(true);
      const rankEl = clone.querySelector('.row-rank');
      const thumbEl = clone.querySelector('.row-thumb');
      const titleEl = clone.querySelector('.row-title');
      const artistEl = clone.querySelector('.row-artist');
      const vibeEl = clone.querySelector('.row-vibe-tag');
      const playBtn = clone.querySelector('.row-play-btn');

      if (rankEl) {
        rankEl.textContent = showRank ? String(index + 1) : '•';
      }
      if (thumbEl) {
        thumbEl.src = ZumbUtils.getSafeCoverUrl(track);
        thumbEl.alt = track.title || '';
      }
      if (titleEl) titleEl.textContent = track.title || 'Sin título';
      if (artistEl) artistEl.textContent = track.artist || 'Artista';
      if (vibeEl) vibeEl.textContent = ZumbUtils.getDominantVibe(track.tags);

      playBtn?.addEventListener('click', () => {
        ZumbUtils.haptic(18);
        if (!ZumbStore.state.audioUnlocked) {
          zumbAudio.unlockAudioFromGesture();
        }
        zumbAudio.playTrack(track);
        NowPlayingController.openWithCurrentTrack();
      });

      fragment.appendChild(clone);
    });

    containerEl.appendChild(fragment);
  }
};

// ============================================================================
// 9. CONTROLADOR DE BLIND BATTLE — DUELO DE COROS A CIEGAS (#view-battle)
// ============================================================================

const BattleController = {
  init() {
    this.bindEvents();
    this.updateStreakBadge();
  },

  async setupNewMatch() {
    const catalog = ZumbStore.state.catalogTracks.length >= 2
      ? ZumbStore.state.catalogTracks
      : await zumbAPI.fetchAllTracks(30);

    if (catalog.length < 2) return;

    const shuffled = [...catalog].sort(() => Math.random() - 0.5);
    const trackA = shuffled[0];
    const trackB = shuffled[1];

    ZumbStore.state.battleState.trackA = trackA;
    ZumbStore.state.battleState.trackB = trackB;
    ZumbStore.state.battleState.activeSlot = null;
    ZumbStore.state.battleState.voted = false;

    this.resetSlotUI('A', trackA);
    this.resetSlotUI('B', trackB);
  },

  resetSlotUI(slot, track) {
    const low = slot.toLowerCase();
    const bpmEl = document.getElementById(`battle-bpm-${low}`);
    const imgEl = document.getElementById(`battle-img-${low}`);
    const maskEl = document.getElementById(`battle-mask-${low}`);
    const revealEl = document.getElementById(`battle-reveal-${low}`);
    const titleEl = document.getElementById(`battle-title-${low}`);
    const artistEl = document.getElementById(`battle-artist-${low}`);
    const meterEl = document.getElementById(`battle-meter-${low}`);
    const voteBtn = document.getElementById(`btn-vote-battle-${low}`);

    if (bpmEl) bpmEl.textContent = `${track.bpm || 95} BPM`;
    if (imgEl) {
      imgEl.src = ZumbUtils.getSafeCoverUrl(track);
      imgEl.classList.add('hidden');
    }
    maskEl?.classList.remove('hidden');
    revealEl?.classList.add('hidden');
    if (titleEl) titleEl.textContent = track.title || '';
    if (artistEl) artistEl.textContent = track.artist || '';
    meterEl?.classList.add('hidden');
    if (voteBtn) voteBtn.disabled = false;
  },

  playSlot(slot) {
    const track = slot === 'A'
      ? ZumbStore.state.battleState.trackA
      : ZumbStore.state.battleState.trackB;
    if (!track) return;

    ZumbUtils.haptic(18);
    ZumbStore.state.battleState.activeSlot = slot;

    if (!ZumbStore.state.audioUnlocked) {
      document.getElementById('sound-gate')?.classList.add('hidden');
      zumbAudio.unlockAudioFromGesture();
    }
    zumbAudio.playTrack(track);
    ZumbUtils.toast(`Escuchando Coro ${slot} oculto...`);
  },

  async castVote(winnerSlot) {
    const state = ZumbStore.state.battleState;
    if (state.voted || !state.trackA || !state.trackB) return;

    state.voted = true;
    state.streak += 1;
    ZumbStore.persistPreferences();
    this.updateStreakBadge();
    ZumbUtils.haptic([20, 40, 30]);

    const winner = winnerSlot === 'A' ? state.trackA : state.trackB;
    const loser = winnerSlot === 'A' ? state.trackB : state.trackA;

    await zumbAPI.recordInteractionAndTaste(winner, 'battle_win', 10, 15);
    await zumbAPI.recordInteractionAndTaste(loser, 'battle_loss', -4, 10);

    const popA = Number(state.trackA.popularity_score) || 50;
    const popB = Number(state.trackB.popularity_score) || 50;
    const totalPop = Math.max(1, popA + popB);
    let pctA = Math.round((popA / totalPop) * 100);
    if (winnerSlot === 'A' && pctA < 52) pctA = 56;
    if (winnerSlot === 'B' && pctA > 48) pctA = 44;
    const pctB = 100 - pctA;

    this.revealSlotUI('A', pctA);
    this.revealSlotUI('B', pctB);

    zumbAudio.playTrack(winner);
    ZumbUtils.toast(`¡Ganó el ${winnerSlot}: ${winner.title}! (+x2 ADN)`);
  },

  revealSlotUI(slot, percent) {
    const low = slot.toLowerCase();
    document.getElementById(`battle-mask-${low}`)?.classList.add('hidden');
    document.getElementById(`battle-img-${low}`)?.classList.remove('hidden');
    document.getElementById(`battle-reveal-${low}`)?.classList.remove('hidden');

    const meterEl = document.getElementById(`battle-meter-${low}`);
    if (meterEl) {
      meterEl.value = percent;
      meterEl.textContent = `${percent}%`;
      meterEl.classList.remove('hidden');
    }

    const voteBtn = document.getElementById(`btn-vote-battle-${low}`);
    if (voteBtn) voteBtn.disabled = true;
  },

  updateStreakBadge() {
    const el = document.getElementById('battle-streak-count');
    if (el) el.textContent = String(ZumbStore.state.battleState.streak);
  },

  bindEvents() {
    document.getElementById('btn-play-battle-a')?.addEventListener('click', () => this.playSlot('A'));
    document.getElementById('btn-play-battle-b')?.addEventListener('click', () => this.playSlot('B'));
    document.getElementById('btn-vote-battle-a')?.addEventListener('click', () => this.castVote('A'));
    document.getElementById('btn-vote-battle-b')?.addEventListener('click', () => this.castVote('B'));
    document.getElementById('btn-next-battle')?.addEventListener('click', () => {
      ZumbUtils.haptic(15);
      this.setupNewMatch();
    });
  }
};

// ============================================================================
// MÓDULO 4: BÓVEDA, RADAR SOCIAL, GENERADOR CANVAS 9:16 Y ORQUESTADOR BOOT
// ============================================================================

const LibraryController = {
  activeSubTab: 'saved',

  init() {
    this.bindEvents();
    ZumbStore.on('library:updated', () => this.refresh());
    ZumbStore.on('profile:updated', (prof) => {
      const handleEl = document.getElementById('library-user-handle');
      if (handleEl && prof?.handle) handleEl.textContent = `@${prof.handle}`;
    });
  },

  async refresh() {
    const catalog = ZumbStore.state.catalogTracks;
    const savedTracks = catalog.filter((t) => ZumbStore.state.savedIds.has(t.id));
    const likedTracks = catalog.filter((t) => ZumbStore.state.likedIds.has(t.id));

    const statLikes = document.getElementById('stat-likes-count');
    const statSaved = document.getElementById('stat-saved-count');
    const statVibe = document.getElementById('stat-top-vibe');

    if (statLikes) statLikes.textContent = String(likedTracks.length);
    if (statSaved) statSaved.textContent = String(savedTracks.length);
    if (statVibe && ZumbStore.state.profile?.taste_vector) {
      statVibe.textContent = ZumbUtils.getDominantVibe(ZumbStore.state.profile.taste_vector);
    }

    this.renderLibraryList('library-saved-list', 'empty-saved-state', savedTracks);
    this.renderLibraryList('library-likes-list', 'empty-likes-state', likedTracks);

    const historyEntries = await zumbDB.getAll('history_log');
    historyEntries.sort((a, b) => b.playedAt - a.playedAt);
    const historyTracks = historyEntries.map((entry) => entry.track).filter(Boolean);
    const histListEl = document.getElementById('library-history-list');
    if (histListEl) {
      ExploreController.renderTrackRowsInto(histListEl, historyTracks, false);
    }

    const playlists = await zumbDB.getAll('playlists_local');
    ZumbStore.state.playlists = playlists;
    this.renderPlaylistsGrid(playlists);
  },

  renderLibraryList(listId, emptyId, tracks) {
    const listEl = document.getElementById(listId);
    const emptyEl = document.getElementById(emptyId);
    if (!listEl) return;

    if (!tracks || tracks.length === 0) {
      listEl.innerHTML = '';
      emptyEl?.classList.remove('hidden');
      return;
    }

    emptyEl?.classList.add('hidden');
    ExploreController.renderTrackRowsInto(listEl, tracks, false);
  },

  renderPlaylistsGrid(playlists) {
    const gridEl = document.getElementById('library-playlists-grid');
    const emptyEl = document.getElementById('empty-playlists-state');
    const tpl = document.getElementById('tpl-playlist-card');
    if (!gridEl || !tpl) return;

    gridEl.innerHTML = '';
    if (!playlists || playlists.length === 0) {
      emptyEl?.classList.remove('hidden');
      return;
    }

    emptyEl?.classList.add('hidden');
    const fragment = document.createDocumentFragment();

    playlists.forEach((pl) => {
      const clone = tpl.content.cloneNode(true);
      const card = clone.querySelector('.playlist-card');
      const titleEl = clone.querySelector('.pl-card-title');
      const countEl = clone.querySelector('.pl-card-count');

      if (titleEl) titleEl.textContent = pl.name;
      if (countEl) {
        const count = Array.isArray(pl.trackIds) ? pl.trackIds.length : 0;
        countEl.textContent = `${count} ${count === 1 ? 'canción' : 'canciones'} · ${pl.vibe}`;
      }

      card?.addEventListener('click', () => {
        ZumbUtils.haptic(16);
        const tracks = ZumbStore.state.catalogTracks.filter((t) =>
          (pl.trackIds || []).includes(t.id)
        );
        if (tracks.length === 0) {
          ZumbUtils.toast('Esta playlist aún no tiene pistas');
          return;
        }
        ZumbStore.state.feedTracks = tracks;
        ZumbStore.state.activeFeedIndex = 0;
        ZumbStore.emit('navigation:switch_view', 'view-feed');
        FeedController.renderSlides(tracks, false);
        FeedController.activateSlideAt(0);
        ZumbUtils.toast(`Reproduciendo "${pl.name}"`);
      });

      fragment.appendChild(clone);
    });

    gridEl.appendChild(fragment);
  },

  bindEvents() {
    document.querySelectorAll('.library-tabs .lib-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        const target = tab.dataset.libTab;
        if (!target) return;
        ZumbUtils.haptic(14);
        this.activeSubTab = target;

        document.querySelectorAll('.library-tabs .lib-tab').forEach((t) => {
          const active = t === tab;
          t.classList.toggle('active', active);
          t.setAttribute('aria-selected', String(active));
        });

        document.querySelectorAll('.lib-panel').forEach((panel) => {
          panel.classList.toggle('hidden', panel.id !== `lib-panel-${target}`);
        });
      });
    });

    document.getElementById('btn-play-all-saved')?.addEventListener('click', () => {
      const savedTracks = ZumbStore.state.catalogTracks.filter((t) =>
        ZumbStore.state.savedIds.has(t.id)
      );
      if (savedTracks.length === 0) {
        ZumbUtils.toast('Guarda al menos una canción primero');
        return;
      }
      ZumbUtils.haptic(20);
      ZumbStore.state.feedTracks = savedTracks;
      ZumbStore.state.activeFeedIndex = 0;
      ZumbStore.emit('navigation:switch_view', 'view-feed');
      FeedController.renderSlides(savedTracks, false);
      FeedController.activateSlideAt(0);
    });

    document.getElementById('btn-export-saved')?.addEventListener('click', async () => {
      const savedTracks = ZumbStore.state.catalogTracks.filter((t) =>
        ZumbStore.state.savedIds.has(t.id)
      );
      if (savedTracks.length === 0) {
        ZumbUtils.toast('Tu bóveda está vacía');
        return;
      }
      const lines = savedTracks.map((t, i) => `${i + 1}. ${t.title} — ${t.artist}`).join('\n');
      const shareText = `🔥 Mi rotación en zumb.:\n\n${lines}`;

      if (navigator.share) {
        try {
          await navigator.share({ title: 'Mi rotación en Zumb', text: shareText });
          return;
        } catch (_) {}
      }
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareText);
        ZumbUtils.toast('Lista copiada al portapapeles');
      }
    });

    document.getElementById('btn-clear-history')?.addEventListener('click', async () => {
      ZumbUtils.haptic(20);
      await zumbDB.clear('history_log');
      await this.refresh();
      ZumbUtils.toast('Historial limpiado');
    });

    document.getElementById('form-create-playlist')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nameInput = document.getElementById('pl-name-input');
      const vibeSelect = document.getElementById('pl-vibe-select');
      const autoFillCheck = document.getElementById('pl-autofill-saved');

      const name = (nameInput?.value || '').trim();
      if (!name) return;

      const vibe = vibeSelect?.value || 'perreo';
      let trackIds = [];

      if (autoFillCheck?.checked) {
        trackIds = ZumbStore.state.catalogTracks
          .filter((t) => {
            const inVault = ZumbStore.state.savedIds.has(t.id) || ZumbStore.state.likedIds.has(t.id);
            const matchesVibe = (Number(t.tags?.[vibe]) || 0) >= 50;
            return inVault && matchesVibe;
          })
          .map((t) => t.id);
      }

      const newPlaylist = {
        id: ZumbUtils.generateLocalId('pl'),
        name,
        vibe,
        trackIds,
        createdAt: Date.now()
      };

      await zumbDB.put('playlists_local', newPlaylist);
      if (nameInput) nameInput.value = '';
      document.getElementById('dialog-playlist-creator')?.close();
      await this.refresh();
      ZumbUtils.haptic(22);
      ZumbUtils.toast(`Playlist "${name}" creada`);
    });
  }
};

// ============================================================================
// 11. CONTROLADOR SOCIAL, SALAS EN VIVO Y CURADURÍA (#view-social)
// ============================================================================

const SocialController = {
  init() {
    this.bindEvents();
  },

  bindEvents() {
    document.querySelectorAll('.btn-join-room').forEach((btn) => {
      btn.addEventListener('click', () => {
        ZumbUtils.haptic(20);
        const roomMap = {
          'room-gam': { mood: 'perreo', label: 'Previa GAM Viernes' },
          'room-caribe': { mood: 'chill', label: 'Puerto Viejo Sunset' },
          'room-trap': { mood: 'trap', label: 'Club 808 · Solo Trap' }
        };
        const cfg = roomMap[btn.dataset.room] || { mood: 'all', label: 'Sala Zumb' };
        ZumbStore.state.activeMoodFilter = cfg.mood;

        document.querySelectorAll('.mood-ribbon .mood-chip').forEach((chip) => {
          chip.classList.toggle('active', chip.dataset.mood === cfg.mood);
        });

        ZumbStore.emit('navigation:switch_view', 'view-feed');
        FeedController.loadAndRender();
        ZumbUtils.toast(`Conectado a ${cfg.label}`);
      });
    });

    document.getElementById('form-submit-track')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const rawUrl = document.getElementById('sub-yt-url')?.value || '';
      const title = (document.getElementById('sub-track-title')?.value || '').trim();
      const artist = (document.getElementById('sub-track-artist')?.value || '').trim();
      const hookStart = Number(document.getElementById('sub-hook-start')?.value) || 30;
      const hookEnd = Number(document.getElementById('sub-hook-end')?.value) || 60;
      const vibe = document.getElementById('sub-primary-vibe')?.value || 'perreo';

      const ytId = ZumbUtils.extractYouTubeId(rawUrl);
      if (!ytId) {
        ZumbUtils.toast('Enlace o ID de YouTube no válido');
        return;
      }

      if (hookEnd <= hookStart) {
        ZumbUtils.toast('El fin del coro debe ser mayor al inicio');
        return;
      }

      const tags = { perreo: 20, trap: 20, melodico: 20, chill: 20, mainstream: 60 };
      tags[vibe] = 90;

      const newTrack = {
        id: ZumbUtils.generateLocalId('community'),
        title,
        artist,
        youtube_id: ytId,
        hook_start: hookStart,
        hook_end: hookEnd,
        dominant_color: '#2b1d28',
        popularity_score: 75,
        tags
      };

      ZumbStore.state.catalogTracks.unshift(newTrack);
      await zumbDB.cacheTracks([newTrack]);

      const feedEl = document.getElementById('social-activity-feed');
      if (feedEl) {
        const li = document.createElement('li');
        li.className = 'activity-item';
        const handle = ZumbStore.state.profile?.handle || 'zumb';
        li.innerHTML = `
          <span class="activity-user">@${handle}</span>
          <span class="activity-action">sugirió el coro de</span>
          <strong class="activity-track">${title} — ${artist}</strong>
        `;
        feedEl.prepend(li);
      }

      e.target.reset();
      document.getElementById('dialog-track-submit')?.close();
      ZumbUtils.haptic(25);
      ZumbUtils.toast('¡Coro agregado a tu catálogo local!');
    });
  }
};

// ============================================================================
// 12. GENERADOR DE TARJETAS 9:16 EN CANVAS (#dialog-share-card)
// ============================================================================

const ShareCardController = {
  dialog: null,
  currentTrack: null,
  currentSkin: 'oled',

  init() {
    this.dialog = document.getElementById('dialog-share-card');
    if (!this.dialog) return;

    this.bindEvents();
    ZumbStore.on('share:open_track', (track) => this.openForTrack(track));
  },

  openForTrack(track) {
    const target = track || zumbAudio.activeTrack || ZumbStore.state.feedTracks[0];
    if (!target) return;
    this.currentTrack = target;

    const imgEl = document.getElementById('share-card-img');
    const titleEl = document.getElementById('share-card-title');
    const artistEl = document.getElementById('share-card-artist');
    const userEl = document.getElementById('share-card-user');

    if (imgEl) imgEl.src = ZumbUtils.getSafeCoverUrl(target);
    if (titleEl) titleEl.textContent = target.title || 'Sin título';
    if (artistEl) artistEl.textContent = target.artist || 'Artista';
    if (userEl) {
      const handle = ZumbStore.state.profile?.handle || 'zumb';
      userEl.textContent = `Descubierto por @${handle}`;
    }

    if (typeof this.dialog.showModal === 'function') {
      this.dialog.showModal();
    } else {
      this.dialog.setAttribute('open', '');
    }
  },

  async renderStoryBlob(track, skin = 'oled') {
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1920;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const palettes = {
      oled: ['#1a1a1a', '#090909', '#ffffff'],
      fire: ['#3a3a3a', '#0b0b0b', '#e5e5e5'],
      caribe: ['#5a5a5a', '#111111', '#f5f5f5']
    };
    const [topCol, botCol, accentCol] = palettes[skin] || palettes.oled;

    const grad = ctx.createLinearGradient(0, 0, 0, 1920);
    grad.addColorStop(0, topCol);
    grad.addColorStop(0.65, botCol);
    grad.addColorStop(1, '#050507');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1080, 1920);

    ctx.fillStyle = '#f4f4f6';
    ctx.font = 'bold 64px sans-serif';
    ctx.fillText('zumb.', 96, 170);

    ctx.fillStyle = accentCol;
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText('⚡ CORO · 30S', 740, 165);

    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(140, 320, 800, 800);

    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = ZumbUtils.getSafeCoverUrl(track);
      });
      const side = Math.min(img.width, img.height); // recorte centrado, sin deformar
      ctx.filter = 'grayscale(1)';
      ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 140, 320, 800, 800);
      ctx.filter = 'none';
    } catch (_) {
      ctx.fillStyle = accentCol;
      ctx.font = 'bold 180px sans-serif';
      ctx.fillText('z.', 460, 760);
    }

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 72px sans-serif';
    ctx.fillText(String(track.title || '').slice(0, 24), 96, 1260);

    ctx.fillStyle = '#a1a1aa';
    ctx.font = '500 46px sans-serif';
    ctx.fillText(String(track.artist || '').slice(0, 30), 96, 1340);

    ctx.fillStyle = accentCol;
    for (let i = 0; i < 36; i++) {
      const barH = 24 + ((i * 37) % 90);
      ctx.fillRect(96 + i * 24, 1520 - barH / 2, 12, barH);
    }

    const handle = ZumbStore.state.profile?.handle || 'zumb';
    ctx.fillStyle = '#f4f4f6';
    ctx.font = '600 38px sans-serif';
    ctx.fillText(`Descubierto por @${handle}`, 96, 1740);

    return new Promise((resolve) => {
      canvas.toBlob((blob) => resolve(blob), 'image/png');
    });
  },

  bindEvents() {
    document.querySelectorAll('.skin-selector .mood-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        ZumbUtils.haptic(14);
        const skin = chip.dataset.skin || 'oled';
        this.currentSkin = skin;
        document.querySelectorAll('.skin-selector .mood-chip').forEach((c) => {
          c.classList.toggle('active', c === chip);
        });
        const card = document.getElementById('story-preview-card');
        if (card) card.dataset.cardSkin = skin;
      });
    });

    document.getElementById('btn-native-share')?.addEventListener('click', async () => {
      const track = this.currentTrack;
      if (!track) return;
      ZumbUtils.haptic(20);

      const shareUrl = track.youtube_id
        ? `https://music.youtube.com/watch?v=${track.youtube_id}`
        : window.location.href;
      const shareText = `🔥 Escucha este coro en zumb.: ${track.title} — ${track.artist}`;

      try {
        const blob = await this.renderStoryBlob(track, this.currentSkin);
        if (blob && navigator.canShare) {
          const file = new File([blob], 'zumb-story.png', { type: 'image/png' });
          if (navigator.canShare({ files: [file] })) {
            await navigator.share({
              files: [file],
              title: track.title,
              text: shareText
            });
            return;
          }
        }
      } catch (_) {}

      if (navigator.share) {
        try {
          await navigator.share({ title: track.title, text: shareText, url: shareUrl });
          return;
        } catch (_) {}
      }

      if (navigator.clipboard) {
        await navigator.clipboard.writeText(`${shareText} ${shareUrl}`);
        ZumbUtils.toast('Enlace copiado para compartir');
      }
    });

    document.getElementById('btn-copy-track-link')?.addEventListener('click', async () => {
      const track = this.currentTrack;
      if (!track) return;
      const url = track.youtube_id
        ? `https://music.youtube.com/watch?v=${track.youtube_id}`
        : window.location.href;
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        ZumbUtils.toast('Enlace copiado al portapapeles');
      }
    });
  }
};

// ============================================================================
// 13. CONTROLADOR DE PERFIL ADN, AJUSTES Y NAVEGACIÓN GLOBAL
// ============================================================================

const AppShellController = {
  init() {
    this.bindNavigation();
    this.bindDialogs();
    this.bindProfileDNA();
    this.bindAudioSettings();
    this.bindLifecycle();

    ZumbStore.on('profile:updated', (prof) => this.syncProfileUI(prof));
  },

  switchView(viewId) {
    ZumbStore.state.activeView = viewId;

    document.querySelectorAll('main.view').forEach((v) => {
      if (v.id === 'view-loader' || v.id === 'view-onboarding') return;
      v.classList.toggle('hidden', v.id !== viewId);
    });

    document.querySelectorAll('#bottom-nav .nav-item').forEach((btn) => {
      const isCurrent = btn.dataset.navView === viewId;
      btn.classList.toggle('active', isCurrent);
      if (isCurrent) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }
    });

    if (viewId === 'view-explore') {
      ExploreController.refresh();
    } else if (viewId === 'view-battle') {
      if (!ZumbStore.state.battleState.trackA) {
        BattleController.setupNewMatch();
      }
    } else if (viewId === 'view-library') {
      LibraryController.refresh();
    }
  },

  bindNavigation() {
    document.querySelectorAll('#bottom-nav .nav-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.navView;
        if (!target) return;
        ZumbUtils.haptic(15);
        this.switchView(target);
      });
    });

    ZumbStore.on('navigation:switch_view', (viewId) => this.switchView(viewId));
  },

  bindDialogs() {
    document.querySelectorAll('[data-open-dialog]').forEach((trigger) => {
      trigger.addEventListener('click', () => {
        const dialogId = trigger.dataset.openDialog;
        const dlg = document.getElementById(dialogId);
        if (!dlg) return;
        ZumbUtils.haptic(15);
        if (dialogId === 'dialog-profile-dna') {
          this.syncProfileUI(ZumbStore.state.profile);
        } else if (dialogId === 'dialog-share-card') {
          ShareCardController.openForTrack();
          return;
        }
        if (typeof dlg.showModal === 'function') {
          dlg.showModal();
        } else {
          dlg.setAttribute('open', '');
        }
      });
    });

    document.querySelectorAll('[data-close-dialog]').forEach((closer) => {
      closer.addEventListener('click', () => {
        const dlg = document.getElementById(closer.dataset.closeDialog);
        if (!dlg) return;
        if (typeof dlg.close === 'function') {
          dlg.close();
        } else {
          dlg.removeAttribute('open');
        }
      });
    });

    document.querySelectorAll('dialog.native-sheet-dialog').forEach((dlg) => {
      dlg.addEventListener('click', (e) => {
        if (e.target === dlg && typeof dlg.close === 'function') {
          dlg.close();
        }
      });
    });
  },

  syncProfileUI(profile) {
    if (!profile) return;
    const handle = profile.handle || 'zumb';

    const badgeSpan = document.getElementById('user-badge-handle');
    if (badgeSpan) badgeSpan.textContent = `@${handle}`;

    const dnaTitle = document.getElementById('dna-dialog-title');
    if (dnaTitle) dnaTitle.textContent = `@${handle}`;

    const handleInput = document.getElementById('input-user-handle');
    if (handleInput) handleInput.value = handle;

    const vec = profile.taste_vector || {};
    ['perreo', 'trap', 'melodico', 'chill', 'mainstream'].forEach((key) => {
      const val = Math.round(Number(vec[key]) || 50);
      const meter = document.getElementById(`meter-${key}`);
      const out = document.getElementById(`val-${key}`);
      if (meter) {
        meter.value = val;
        meter.textContent = `${val}%`;
      }
      if (out) out.textContent = `${val}%`;
    });
  },

  bindProfileDNA() {
    document.getElementById('user-badge')?.addEventListener('click', () => {
      ZumbUtils.haptic(15);
      this.syncProfileUI(ZumbStore.state.profile);
      const dlg = document.getElementById('dialog-profile-dna');
      if (dlg && typeof dlg.showModal === 'function') dlg.showModal();
    });

    document.getElementById('form-update-handle')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = document.getElementById('input-user-handle');
      const cleanHandle = (input?.value || '').trim().replace(/^@+/, '');
      if (!cleanHandle || cleanHandle.length < 3) {
        ZumbUtils.toast('El alias debe tener al menos 3 caracteres');
        return;
      }
      await zumbAPI.updateProfileFields({ handle: cleanHandle });
      ZumbUtils.haptic(20);
      ZumbUtils.toast(`Alias actualizado a @${cleanHandle}`);
    });

    document.getElementById('btn-recalibrate')?.addEventListener('click', () => {
      document.getElementById('dialog-profile-dna')?.close();
      zumbAudio.pause();
      document.querySelectorAll('main.view').forEach((v) => v.classList.add('hidden'));
      document.getElementById('bottom-nav')?.classList.add('hidden');

      const obView = document.getElementById('view-onboarding');
      obView?.classList.remove('hidden');
      OnboardingController.start(ZumbStore.state.profile);
    });

    document.querySelectorAll('[data-provider]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const provider = btn.dataset.provider;
        ZumbUtils.toast(`Conexión con ${provider} lista para producción`);
      });
    });
  },

  bindAudioSettings() {
    const preloadChk = document.getElementById('opt-preload-next');
    const autoAdvChk = document.getElementById('opt-auto-advance');
    const hapticsChk = document.getElementById('opt-haptics');
    const durSelect = document.getElementById('opt-clip-duration');

    if (preloadChk) preloadChk.checked = ZumbStore.state.settings.preloadNext;
    if (autoAdvChk) autoAdvChk.checked = ZumbStore.state.settings.autoAdvance;
    if (hapticsChk) hapticsChk.checked = ZumbStore.state.settings.haptics;
    if (durSelect) durSelect.value = String(ZumbStore.state.settings.clipDuration);

    preloadChk?.addEventListener('change', () => {
      ZumbStore.state.settings.preloadNext = preloadChk.checked;
      ZumbStore.persistPreferences();
    });

    autoAdvChk?.addEventListener('change', () => {
      ZumbStore.state.settings.autoAdvance = autoAdvChk.checked;
      ZumbStore.persistPreferences();
    });

    hapticsChk?.addEventListener('change', () => {
      ZumbStore.state.settings.haptics = hapticsChk.checked;
      ZumbStore.persistPreferences();
    });

    durSelect?.addEventListener('change', () => {
      ZumbStore.state.settings.clipDuration = Number(durSelect.value) || 30;
      ZumbStore.persistPreferences();
      ZumbUtils.toast(`Clips ajustados a ${ZumbStore.state.settings.clipDuration}s`);
    });

    document.getElementById('btn-purge-cache')?.addEventListener('click', async () => {
      await zumbDB.clear('tracks_cache');
      ZumbUtils.toast('Caché de metadatos limpiada');
    });
  },

  bindLifecycle() {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        zumbAudio.pause();
      }
    });
  }
};

// ============================================================================
// 14. SECUENCIA PRINCIPAL DE ARRANQUE (BOOT)
// ============================================================================

async function bootZumbApp() {
  const loaderView = document.getElementById('view-loader');
  const statusEl = document.getElementById('loader-status');
  const progressEl = document.getElementById('loader-progress');
  const retryBtn = document.getElementById('btn-retry-boot');
  const offlineBtn = document.getElementById('btn-offline-mode');

  const setBootProgress = (pct, label) => {
    if (progressEl) {
      progressEl.value = pct;
      progressEl.textContent = `${pct}%`;
    }
    if (statusEl && label) statusEl.textContent = label;
  };

  ZumbStore.loadPersistedPreferences();
  await zumbDB.init();

  NowPlayingController.init();
  OnboardingController.init();
  FeedController.init();
  ExploreController.init();
  BattleController.init();
  LibraryController.init();
  SocialController.init();
  ShareCardController.init();
  AppShellController.init();

  zumbAudio.injectYouTubeAPI();

  const launchMainExperience = async (profile) => {
    AppShellController.syncProfileUI(profile);
    loaderView?.classList.add('hidden');

    if (!profile.onboarding_completed) {
      const obView = document.getElementById('view-onboarding');
      obView?.classList.remove('hidden');
      OnboardingController.start(profile);

      ZumbStore.on('onboarding:completed', async () => {
        obView?.classList.add('hidden');
        document.getElementById('bottom-nav')?.classList.remove('hidden');
        AppShellController.switchView('view-feed');
        await FeedController.loadAndRender();
      });
    } else {
      document.getElementById('bottom-nav')?.classList.remove('hidden');
      AppShellController.switchView('view-feed');
      await FeedController.loadAndRender();
    }

    zumbAPI.fetchAllTracks(40).then(() => LibraryController.refresh());
    zumbAPI.startBackgroundSync();
  };

  offlineBtn?.addEventListener('click', async () => {
    ZumbStore.state.offlineMode = true;
    let cachedProfile = null;
    try {
      const raw = localStorage.getItem('zumb_cached_profile');
      if (raw) cachedProfile = JSON.parse(raw);
    } catch (_) {}

    if (!cachedProfile) {
      cachedProfile = {
        id: 'offline-user',
        handle: 'zumb_offline',
        onboarding_completed: true,
        taste_vector: { perreo: 60, trap: 55, melodico: 50, chill: 45, mainstream: 65 }
      };
    }
    ZumbStore.state.profile = cachedProfile;
    await launchMainExperience(cachedProfile);
    ZumbUtils.toast('Modo offline activado');
  });

  retryBtn?.addEventListener('click', () => window.location.reload());

  try {
    setBootProgress(45, 'Conectando con motor de audio...');
    const sdkReady = zumbAPI.initClient();
    if (!sdkReady) {
      throw new Error('No se pudo cargar el SDK de Supabase. Verifica tu conexión.');
    }

    setBootProgress(75, 'Autenticando frecuencia anónima...');
    const profile = await zumbAPI.authenticateAndLoadProfile();

    setBootProgress(100, '¡Listo!');
    await launchMainExperience(profile);
  } catch (err) {
    console.error('[ZumbBoot] Error crítico en arranque:', err);
    if (loaderView) loaderView.dataset.state = 'error';
    setBootProgress(100, `Error: ${err.message}`);
    retryBtn?.classList.remove('hidden');
    offlineBtn?.classList.remove('hidden');
  }
}

document.addEventListener('DOMContentLoaded', bootZumbApp);

/**
 * zumb-fixes.js: cargar DESPUÉS del script principal:
 *   <script src="TU-SCRIPT.js"></script>
 *   <script src="zumb-fixes.js"></script>
 *
 * CORREGIDOS AQUÍ
 *  1  Recalibrar dejaba al usuario atrapado en el onboarding
 *  2  XSS: título, artista y alias se insertaban como HTML
 *  3  Guardadas/likes desaparecían de la Bóveda (solo miraba el top 40)
 *  4  Offline: catálogo vacío (búsqueda y Bóveda sin nada)
 *  5  Canciones de la comunidad se perdían al recargar
 *  6  Playlists/Guardadas se mezclaban con "Para ti"
 *  7  No se podía salir de una playlist tocando la pestaña actual
 *  8  Carreras al cambiar rápido de pestaña o mood
 *  9  Un fallo de red bloqueaba el scroll infinito para siempre
 * 10  Paginación ignoraba el filtro de mood
 * 11  Doble toque daba like pero además pausaba
 * 12  Like/Guardar esperaban a la red antes de pintar
 * 13  Sincronización concurrente duplicaba interacciones
 * 14  Reintentos duplicaban inserts si fallaba el RPC
 * 15  IDs locales quedaban en la cola para siempre
 * 16  Auto-avance podía saltar varias canciones
 * 17  Pistas caídas penalizaban el gusto y podían ciclar sin fin
 * 18  Batalla: el historial revelaba las canciones "a ciegas"
 * 19  Batalla: porcentajes forzados a favor de tu voto
 * 20  Batalla: el resultado esperaba a la red
 * 21  Al volver al feed sonaba otra canción
 * 22  Historial registraba canciones que nunca sonaron / repetidas
 * 23  El ajuste de duración del clip no hacía nada
 * 24  La barra de progreso se podía quedar congelada
 * 25  Inicio de coro en 0 se convertía en 30
 * 26  Enlaces de Shorts y Live rechazados
 * 27  Ranking por provincia inventado cuando no había datos
 * 28  La precarga gastaba datos y nunca se usaba
 *
 * PENDIENTES
 * 29  Búsqueda solo sobre lo cargado, no sobre las 20K (falta consulta al servidor)
 * 30  "Calle Nueva" es el top al revés, no canciones nuevas
 * 31  Letras desfasadas en modo pista completa
 * 32  Tarjeta 9:16 deforma la portada (hay que recortar al centro)
 * 33  La tarjeta siempre dice "30S"
 * 34  Botones de conexión de cuentas son de mentira
 */
'use strict';

(() => {
  const S = ZumbStore.state;
  const COMMUNITY_KEY = 'zumb_community_v1';
  const isLocalId = (id) => /^(fallback-|community_|offline-)/.test(String(id));

  const readCommunity = () => {
    try { return JSON.parse(localStorage.getItem(COMMUNITY_KEY)) || []; } catch (_) { return []; }
  };
  const merge = (...lists) => {
    const map = new Map();
    lists.flat().forEach((t) => t && t.id != null && map.set(t.id, t));
    return [...map.values()].sort((a, b) => (b.popularity_score || 0) - (a.popularity_score || 0));
  };

  // ---- Catálogo (3, 4, 5) ----
  zumbAPI.getOfflineCatalog = async () => {
    const known = merge(await zumbDB.getAll('tracks_cache'), readCommunity(), S.catalogTracks);
    const list = known.length ? known : [...ZUMB_CONFIG.FALLBACK_TRACKS];
    S.catalogTracks = list;
    return list;
  };

  zumbAPI.fetchAllTracks = async function (limit = 40) {
    if (!S.offlineMode && this.client) {
      try {
        const { data, error } = await this.client.from('tracks').select('*')
          .order('popularity_score', { ascending: false }).limit(limit);
        if (!error && data?.length) {
          await zumbDB.cacheTracks(data);
          S.catalogTracks = merge(await zumbDB.getAll('tracks_cache'), readCommunity(), S.catalogTracks, data);
          return data;
        }
      } catch (_) {}
    }
    return (await this.getOfflineCatalog()).slice(0, limit);
  };

  // ---- Sincronización (13, 14, 15) ----
  zumbAPI.executeInteractionJob = async function (p) {
    if (isLocalId(p.user_id) || isLocalId(p.track_id)) return true; // no existe en el servidor
    try {
      if (!p.inserted) {
        const { error } = await this.client.from('interactions').insert({
          user_id: p.user_id, track_id: p.track_id,
          action_type: p.action_type, watch_seconds: p.watch_seconds
        });
        if (error) return false;
        p.inserted = true;
      }
      if (p.delta !== 0) {
        const { error } = await this.client.rpc('update_taste_vector', {
          p_user_id: p.user_id, p_track_tags: p.tags, p_delta: p.delta
        });
        if (error) return false;
      }
      return true;
    } catch (_) { return false; }
  };

  let flushing = false;
  zumbAPI.flushSyncQueue = async function () {
    if (flushing || !navigator.onLine || S.offlineMode || !this.client) return;
    flushing = true;
    try {
      for (const item of await zumbDB.getAll('sync_queue')) {
        let ok = false;
        try {
          if (item.type === 'interaction') {
            ok = await this.executeInteractionJob(item.payload);
          } else if (isLocalId(item.payload.id)) {
            ok = true;
          } else {
            const { error } = await this.client.from('profiles')
              .update(item.payload.patch).eq('id', item.payload.id);
            ok = !error;
          }
        } catch (_) {}
        if (ok) await zumbDB.delete('sync_queue', item.queueId);
        else await zumbDB.put('sync_queue', item);
      }
    } finally { flushing = false; }
  };

  // ---- Feed (6, 8, 9, 10) ----
  let generation = 0;
  let serverOffset = 0;
  let loadingFeed = false;
  let customQueue = false;
  let autoMove = false;

  const originalRender = FeedController.renderSlides;
  FeedController.renderSlides = function (tracks, append = false) {
    if (!append && !loadingFeed) { customQueue = true; generation++; }
    return originalRender.call(this, tracks, append);
  };

  const byMood = (tracks, mood) =>
    mood === 'all' ? tracks : tracks.filter((t) => (Number(t.tags?.[mood]) || 0) >= 55);

  FeedController.loadAndRender = async function () {
    const mine = ++generation;
    const channel = S.activeFeedChannel;
    const mood = S.activeMoodFilter;
    let raw = [];
    try {
      raw = channel === 'for-you'
        ? await zumbAPI.fetchForYouFeed(20, 0)
        : await zumbAPI.fetchAllTracks(35);
    } catch (_) {
      raw = await zumbAPI.getOfflineCatalog();
    }
    if (mine !== generation) return; // llegó tarde

    if (channel === 'fresh') raw = [...raw].reverse();
    let tracks = byMood(raw, mood);
    if (!tracks.length) {
      tracks = raw;
      ZumbUtils.toast('No hay pistas de ese mood, mostrando todo');
    }
    customQueue = false;
    this.isLoadingMore = false;
    serverOffset = raw.length;
    S.feedTracks = [...tracks];
    S.activeFeedIndex = 0;
    loadingFeed = true;
    try { this.renderSlides(S.feedTracks, false); } finally { loadingFeed = false; }
    this.container.scrollTop = 0;
    if (tracks.length) this.activateSlideAt(0);
  };

  FeedController.loadMore = async function () {
    if (this.isLoadingMore || customQueue || S.activeFeedChannel !== 'for-you') return;
    this.isLoadingMore = true;
    const mine = generation;
    try {
      const more = await zumbAPI.fetchForYouFeed(20, serverOffset);
      if (mine !== generation) return;
      serverOffset += more.length;
      const seen = new Set(S.feedTracks.map((t) => t.id));
      const fresh = byMood(more, S.activeMoodFilter).filter((t) => !seen.has(t.id));
      if (fresh.length) {
        S.feedTracks.push(...fresh);
        this.renderSlides(fresh, true);
      }
    } catch (err) {
      console.warn('[zumb] No se pudo cargar más:', err);
    } finally {
      if (mine === generation) this.isLoadingMore = false;
    }
  };

  FeedController.activateSlideAt = function (index) {
    const prevIndex = S.activeFeedIndex;
    const prev = S.feedTracks[prevIndex];
    const elapsed = (Date.now() - S.slideEnteredAt) / 1000;
    if (!autoMove && S.audioUnlocked && prev && prevIndex !== index &&
        elapsed < ZUMB_CONFIG.SKIP_PENALTY_THRESHOLD_SEC && !S.likedIds.has(prev.id)) {
      zumbAPI.recordInteractionAndTaste(prev, 'skip', -3, elapsed);
    }
    autoMove = false;
    S.activeFeedIndex = index;
    S.slideEnteredAt = Date.now();
    this.container.querySelectorAll('.track-slide').forEach((slide, i) => {
      if (i !== index) slide.classList.remove('is-playing', 'is-paused');
    });
    if (S.feedTracks[index]) zumbAudio.playTrack(S.feedTracks[index]);
    if (S.feedTracks.length - 1 - index <= 4) this.loadMore();
  };

  // ---- Like y guardar (12) ----
  const toggle = (set, track) => {
    const had = set.has(track.id);
    if (had) set.delete(track.id); else set.add(track.id);
    ZumbStore.persistPreferences();
    FeedController.syncTrackActionButtons(track.id);
    ZumbStore.emit('library:updated');
    return !had;
  };
  FeedController.handleToggleLike = async function (track) {
    if (!track) return;
    ZumbUtils.haptic(25);
    if (toggle(S.likedIds, track)) {
      ZumbUtils.toast(`♥ Afinando tu vibra con ${track.artist}`);
      zumbAPI.recordInteractionAndTaste(track, 'like', 6, (Date.now() - S.slideEnteredAt) / 1000);
    }
  };
  FeedController.handleToggleSave = async function (track) {
    if (!track) return;
    ZumbUtils.haptic(18);
    const added = toggle(S.savedIds, track);
    ZumbUtils.toast(added ? '＋ Guardada en tu bóveda' : 'Quitada de tu bóveda');
    if (added) zumbAPI.recordInteractionAndTaste(track, 'save', 3, 10);
  };

  // ---- Audio (16, 17, 23, 28) ----
  zumbAudio.getClipBounds = (track) => {
    const start = Math.max(0, Number(track?.hook_start) || 0);
    const chosen = Number(S.settings.clipDuration) || 30;
    const dbEnd = Number(track?.hook_end);
    const end = chosen === 30 && dbEnd > start ? dbEnd : start + chosen;
    return { start, end, duration: end - start };
  };

  zumbAudio.scheduleNextTrackPreload = () => {};

  let lastCycle = 0;
  let loadedAt = 0;
  let errorStreak = 0;

  const originalPlay = zumbAudio.playTrack;
  zumbAudio.playTrack = function (track) {
    loadedAt = Date.now();
    return originalPlay.call(this, track);
  };

  const originalCycle = zumbAudio.handleClipCycleEnd;
  zumbAudio.handleClipCycleEnd = function () {
    const now = Date.now();
    if (now - loadedAt < 1200 || now - lastCycle < 1500) return;
    lastCycle = now;
    if (S.settings.autoAdvance && S.activeView === 'view-feed') autoMove = true;
    else if (!S.loopHookOnly) {
      this.primaryPlayer.seekTo(0, true);
      this.primaryPlayer.playVideo();
      return;
    }
    return originalCycle.call(this);
  };

  const originalState = zumbAudio.handlePrimaryStateChange;
  zumbAudio.handlePrimaryStateChange = function (event) {
    if (event.data === window.YT?.PlayerState?.PLAYING) errorStreak = 0;
    return originalState.call(this, event);
  };

  zumbAudio.handlePrimaryError = function () {
    const inFeed = S.activeView === 'view-feed' &&
      S.feedTracks[S.activeFeedIndex]?.id === this.activeTrack?.id;
    if (!inFeed) return ZumbUtils.toast('Pista no disponible');
    if (++errorStreak >= 5) return ZumbUtils.toast('Varias pistas fallaron. Revisa tu conexión.');
    ZumbUtils.toast('Pista no disponible · Saltando...');
    autoMove = true;
    ZumbStore.emit('playback:error', this.activeTrack);
  };

  // ---- Historial (18, 22) ----
  const originalHistory = zumbDB.addHistoryEntry;
  let lastHistoryId = null;
  zumbDB.addHistoryEntry = function (track) {
    const blind = S.activeView === 'view-battle' && !S.battleState.voted;
    if (!S.audioUnlocked || blind || track?.id === lastHistoryId) return Promise.resolve();
    lastHistoryId = track.id;
    return originalHistory.call(this, track);
  };

  // ---- Batalla (19, 20) ----
  BattleController.castVote = async function (slot) {
    const b = S.battleState;
    if (b.voted || !b.trackA || !b.trackB) return;
    b.voted = true;
    b.streak += 1;
    ZumbStore.persistPreferences();
    this.updateStreakBadge();
    ZumbUtils.haptic([20, 40, 30]);

    const winner = slot === 'A' ? b.trackA : b.trackB;
    const loser = slot === 'A' ? b.trackB : b.trackA;
    const popA = Number(b.trackA.popularity_score) || 50;
    const popB = Number(b.trackB.popularity_score) || 50;
    const pctA = Math.round((popA / (popA + popB)) * 100);
    this.revealSlotUI('A', pctA);
    this.revealSlotUI('B', 100 - pctA);
    zumbAudio.playTrack(winner);
    ZumbUtils.toast(`Elegiste ${slot}: ${winner.title}`);

    await zumbAPI.recordInteractionAndTaste(winner, 'battle_win', 10, 15);
    await zumbAPI.recordInteractionAndTaste(loser, 'battle_loss', -4, 10);
  };

  // ---- Navegación (21) y onboarding (1) ----
  const originalSwitch = AppShellController.switchView;
  AppShellController.switchView = function (viewId) {
    const changed = S.activeView !== viewId;
    originalSwitch.call(this, viewId);
    if (changed && viewId === 'view-battle') zumbAudio.pause();
    const current = S.feedTracks[S.activeFeedIndex];
    if (changed && viewId === 'view-feed' && current && zumbAudio.activeTrack?.id !== current.id) {
      zumbAudio.playTrack(current);
    }
  };

  const originalComplete = OnboardingController.completeOnboarding;
  OnboardingController.completeOnboarding = async function (skipped) {
    const recalibrating = Boolean(S.profile?.onboarding_completed);
    await originalComplete.call(this, skipped);
    if (!recalibrating) return; // la primera vez ya lo maneja el arranque
    document.getElementById('view-onboarding')?.classList.add('hidden');
    document.getElementById('bottom-nav')?.classList.remove('hidden');
    AppShellController.switchView('view-feed');
    await FeedController.loadAndRender();
  };

  // ---- Explorar (27) ----
  ExploreController.renderProvinceRanking = function (catalog, province) {
    const list = document.getElementById('cr-trending-list');
    if (!list) return;
    // "San José" y "sanjose" deben coincidir
    const slug = (v) => String(v).normalize('NFD').replace(/[^a-zA-Z]/g, '').toLowerCase();
    const rows = province === 'all'
      ? catalog
      : catalog.filter((t) => t.provinces?.some((p) => slug(p) === slug(province)));
    this.renderTrackRowsInto(list, rows.slice(0, 10), true);
  };

  // ---- Social (2, 5, 25) y enlaces (26) ----
  const originalExtract = ZumbUtils.extractYouTubeId;
  ZumbUtils.extractYouTubeId = (input) =>
    originalExtract(input) ||
    String(input || '').match(/youtube\.com\/(?:shorts|live)\/([\w-]{11})/)?.[1] || null;

  SocialController.bindEvents = function () {
    const rooms = {
      'room-gam': ['perreo', 'Previa GAM Viernes'],
      'room-caribe': ['chill', 'Puerto Viejo Sunset'],
      'room-trap': ['trap', 'Club 808 · Solo Trap']
    };
    document.querySelectorAll('.btn-join-room').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [mood, label] = rooms[btn.dataset.room] || ['all', 'Sala Zumb'];
        ZumbUtils.haptic(20);
        S.activeMoodFilter = mood;
        document.querySelectorAll('.mood-ribbon .mood-chip').forEach((c) =>
          c.classList.toggle('active', c.dataset.mood === mood));
        AppShellController.switchView('view-feed');
        FeedController.loadAndRender();
        ZumbUtils.toast(`Conectado a ${label}`);
      });
    });

    document.getElementById('form-submit-track')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const value = (id) => (document.getElementById(id)?.value || '').trim();
      const ytId = ZumbUtils.extractYouTubeId(value('sub-yt-url'));
      const title = value('sub-track-title').slice(0, 80);
      const artist = value('sub-track-artist').slice(0, 80);
      const start = value('sub-hook-start') === '' ? 30 : Number(value('sub-hook-start'));
      const end = value('sub-hook-end') === '' ? start + 30 : Number(value('sub-hook-end'));
      if (!ytId) return ZumbUtils.toast('Enlace o ID de YouTube no válido');
      if (!title || !artist) return ZumbUtils.toast('Falta el título o el artista');
      if (!(start >= 0 && end > start)) return ZumbUtils.toast('Revisa el inicio y fin del coro');

      const vibe = value('sub-primary-vibe') || 'perreo';
      const tags = { perreo: 20, trap: 20, melodico: 20, chill: 20, mainstream: 60, [vibe]: 90 };
      const track = {
        id: ZumbUtils.generateLocalId('community'), title, artist, youtube_id: ytId,
        hook_start: start, hook_end: end, dominant_color: '#2b1d28',
        popularity_score: 75, tags
      };
      try {
        localStorage.setItem(COMMUNITY_KEY, JSON.stringify([track, ...readCommunity()].slice(0, 200)));
      } catch (_) {}
      S.catalogTracks.unshift(track);
      await zumbDB.cacheTracks([track]);

      const feed = document.getElementById('social-activity-feed');
      if (feed) {
        const li = document.createElement('li');
        li.className = 'activity-item';
        const parts = [
          ['span', 'activity-user', `@${S.profile?.handle || 'zumb'}`],
          ['span', 'activity-action', 'sugirió el coro de'],
          ['strong', 'activity-track', `${title} — ${artist}`]
        ];
        parts.forEach(([tag, cls, text]) => {
          const el = document.createElement(tag);
          el.className = cls;
          el.textContent = text;
          li.append(el, ' ');
        });
        feed.prepend(li);
      }
      e.target.reset();
      document.getElementById('dialog-track-submit')?.close();
      ZumbUtils.toast('¡Coro agregado a tu catálogo local!');
    });
  };

  // ---- Gestos y pestañas (7, 11, 24) ----
  document.addEventListener('DOMContentLoaded', () => {
    let tapTimer = null;
    // El HTML usa este id; el código original escuchaba otro
    document.getElementById('btn-clear-local-cache')?.addEventListener('click', async () => {
      await zumbDB.clear('tracks_cache');
      ZumbUtils.toast('Caché de metadatos limpiada');
    });
    document.getElementById('feed-container')?.addEventListener('click', (e) => {
      const stage = e.target.closest('.artwork-stage');
      if (!stage || e.target.closest('button, a')) return;
      e.stopPropagation(); // reemplaza el manejador original
      const slide = stage.closest('.track-slide');
      const track = S.feedTracks[Number(slide.dataset.index)];
      if (!tapTimer) {
        tapTimer = setTimeout(() => { tapTimer = null; zumbAudio.togglePlayPause(); }, 280);
        return;
      }
      clearTimeout(tapTimer);
      tapTimer = null;
      const heart = slide.querySelector('.double-tap-heart');
      heart?.classList.remove('pop');
      void heart?.offsetWidth;
      heart?.classList.add('pop');
      if (track && !S.likedIds.has(track.id)) FeedController.handleToggleLike(track);
    }, true);

    document.querySelectorAll('.feed-tabs .tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        if (customQueue && tab.dataset.feed === S.activeFeedChannel) FeedController.loadAndRender();
      });
    });

    const scrubber = document.getElementById('np-scrubber');
    ['pointerup', 'pointercancel'].forEach((type) =>
      scrubber?.addEventListener(type, () => setTimeout(() => { zumbAudio.isScrubbing = false; }, 0)));
  });
})();
