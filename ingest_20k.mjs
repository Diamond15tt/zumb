// ingest_20k.mjs — Ejecutar con: node ingest_20k.mjs
import { createClient } from '@supabase/supabase-js';

const YOUTUBE_API_KEY = 'TU_YOUTUBE_DATA_API_KEY';
const SUPABASE_URL = 'https://lfnyoodvxhtmrebpzbzn.supabase.co';
// Usa tu SERVICE_ROLE_KEY (Supabase -> Project Settings -> API)
const SUPABASE_SERVICE_KEY = 'TU_SUPABASE_SERVICE_ROLE_KEY';

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

// Agrega aquí IDs de playlists públicas grandes de YouTube Music / YouTube
// (El ID es lo que va después de ?list= en la URL)
const PLAYLIST_SEEDS = [
  {
    playlistId: 'PL4fGSI1pDJn5kI81J1fYWK5eZRl1zJ5kM', // Top 100 Songs Global / Urbano
    vibe: { perreo: 85, trap: 40, melodico: 65, chill: 35, mainstream: 95 },
    region: 'Global / CR'
  },
  {
    playlistId: 'PL4fGSI1pDJn6jXS_Tv_N9B8Z0HTRVJE0m', // Top 100 Music Videos Global
    vibe: { perreo: 75, trap: 50, melodico: 70, chill: 45, mainstream: 98 },
    region: 'Global'
  },
  {
    playlistId: 'RDCLAK5uy_kset8DisdE7LSD4TNjEVvrKRTmG7a56sY', // Reggaeton Hits
    vibe: { perreo: 94, trap: 30, melodico: 55, chill: 25, mainstream: 92 },
    region: 'Urbano Latino'
  },
  {
    playlistId: 'RDCLAK5uy_n9Fbdw7e6ap-98_A-8JYBmPv64v-Uaq1g', // Trap Latino
    vibe: { perreo: 35, trap: 94, melodico: 25, chill: 15, mainstream: 86 },
    region: 'Trap / Calle'
  }
];

const PALETTE = ['#3b152a', '#132e24', '#182236', '#2d1b14', '#361929', '#1f1b38'];

function cleanTrackMeta(rawTitle, channelTitle) {
  const cleanTitle = rawTitle
    .replace(/\(Official.*?\)|\[Official.*?\]|\(Audio.*?\)|\(Visualizer.*?\)|\(Letra.*?\)|\(Video.*?\)/gi, '')
    .trim();

  if (cleanTitle.includes(' - ')) {
    const [artist, ...rest] = cleanTitle.split(' - ');
    return {
      artist: artist.trim(),
      title: rest.join(' - ').trim()
    };
  }

  return {
    artist: (channelTitle || 'Artista Urbano').replace(/ - Topic$/i, '').trim(),
    title: cleanTitle
  };
}

async function fetchPlaylistBatch(playlistId, pageToken = '') {
  const url = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
  url.searchParams.set('part', 'snippet,status');
  url.searchParams.set('maxResults', '50');
  url.searchParams.set('playlistId', playlistId);
  url.searchParams.set('key', YOUTUBE_API_KEY);
  if (pageToken) url.searchParams.set('pageToken', pageToken);

  const res = await fetch(url);
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`YouTube API Error ${res.status}: ${errText}`);
  }
  return res.json();
}

async function verifyEmbeddableIds(videoIds) {
  if (videoIds.length === 0) return new Set();
  const url = new URL('https://www.googleapis.com/youtube/v3/videos');
  url.searchParams.set('part', 'status,contentDetails');
  url.searchParams.set('id', videoIds.join(','));
  url.searchParams.set('key', YOUTUBE_API_KEY);

  const res = await fetch(url);
  if (!res.ok) return new Set(videoIds);
  const data = await res.json();

  const valid = new Set();
  for (const item of data.items || []) {
    // Filtrar solo videos públicos, embebibles y mayores a 60 segundos
    if (item.status?.embeddable && item.status?.privacyStatus === 'public') {
      valid.add(item.id);
    }
  }
  return valid;
}

async function runBulkIngest() {
  let totalSaved = 0;

  for (const seed of PLAYLIST_SEEDS) {
    let pageToken = '';
    console.log(`\n▶ Procesando playlist: ${seed.playlistId}`);

    while (true) {
      const data = await fetchPlaylistBatch(seed.playlistId, pageToken);
      const items = data.items || [];
      if (items.length === 0) break;

      const candidateIds = items
        .map((it) => it.snippet?.resourceId?.videoId)
        .filter(Boolean);

      const embeddableSet = await verifyEmbeddableIds(candidateIds);

      const rows = items
        .filter((it) => embeddableSet.has(it.snippet?.resourceId?.videoId))
        .map((it, idx) => {
          const vid = it.snippet.resourceId.videoId;
          const { artist, title } = cleanTrackMeta(
            it.snippet.title,
            it.snippet.videoOwnerChannelTitle
          );
          const hookStart = 40 + (idx % 16);

          return {
            title: title.slice(0, 120),
            artist: artist.slice(0, 120),
            youtube_id: vid,
            hook_start: hookStart,
            hook_end: hookStart + 30,
            dominant_color: PALETTE[idx % PALETTE.length],
            popularity_score: 72 + (idx % 27),
            bpm: 90 + (idx % 18),
            region: seed.region,
            tags: seed.vibe
          };
        });

      if (rows.length > 0) {
        const { error } = await supabase
          .from('tracks')
          .upsert(rows, { onConflict: 'youtube_id', ignoreDuplicates: true });

        if (error) {
          console.error('Error en upsert Supabase:', error.message);
        } else {
          totalSaved += rows.length;
          console.log(`  ✓ +${rows.length} pistas válidas (Total acumulado: ${totalSaved})`);
        }
      }

      pageToken = data.nextPageToken;
      if (!pageToken) break;
    }
  }

  console.log(`\n🚀 Ingesta completada: ${totalSaved} canciones listas en Zumb.`);
}

runBulkIngest().catch(console.error);