// js/feed.js
import { fetchForYouFeed, logInteraction } from './supabase.js';

export class ZumbFeed {
	constructor(container, profile, audioPool, streamResolverUrl) {
		this.container = container;
		this.profile = profile;
		this.audioPool = audioPool;
		this.streamResolverUrl = streamResolverUrl;
		this.tracks = [];
		this.currentIndex = -1;
		this.slideStartTime = Date.now();
		this.observer = null;
		this.scrollTimer = null;
	}
	
	async init() {
		this.tracks = await fetchForYouFeed(this.profile.id, 15);
		if (!this.tracks || this.tracks.length === 0) {
			this.container.innerHTML = `
        <div class="onboarding-card">
          <span class="ob-step">Sin pistas</span>
          <h2 class="ob-question">No hay canciones en la tabla tracks todavía.</h2>
        </div>
      `;
			return;
		}
		
		this.renderSlides();
		this.setupScrollTracking();
	}
	
	getAudioUrl(youtubeId) {
		return `${this.streamResolverUrl}/stream/${youtubeId}`;
	}
	
	getSafeCover(track) {
		if (track.youtube_id) {
			return `https://i.ytimg.com/vi/${track.youtube_id}/hqdefault.jpg`;
		}
		return track.cover_url || '';
	}
	
	renderSlides() {
		this.container.innerHTML = this.tracks.map((track, idx) => `
      <article class="track-slide" data-index="${idx}" style="--slide-color: ${track.dominant_color || '#2b1d28'}">
        <div class="artwork-stage">
          <img src="${this.getSafeCover(track)}" alt="${track.title}" loading="lazy" />
        </div>

        <div class="track-meta">
          <span class="hook-badge">⚡ Coro · ${Math.round((track.hook_end || 30) - (track.hook_start || 0))}s</span>
          <h2 class="track-title">${track.title}</h2>
          <p class="track-artist">${track.artist}</p>
          <div class="clip-progress-wrap">
            <div class="clip-progress-bar" id="prog-${idx}" style="width: 0%"></div>
          </div>
        </div>

        <div class="side-actions">
          <button class="action-btn btn-like" data-idx="${idx}" aria-label="Me gusta">♥</button>
          <button class="action-btn btn-save" data-idx="${idx}" aria-label="Guardar">＋</button>
          <button class="action-btn btn-full" data-idx="${idx}" aria-label="Escuchar completa">↗</button>
        </div>
      </article>
    `).join('');
		
		// Toque simple (pausar/play) y doble toque (like)
		this.container.querySelectorAll('.track-slide').forEach((slide) => {
			let lastTap = 0;
			slide.addEventListener('click', (e) => {
				if (e.target.closest('.action-btn')) return;
				
				// Desbloquear pool de audio en el primer toque físico en iOS
				if (this.audioPool && typeof this.audioPool.unlock === 'function') {
					this.audioPool.unlock();
				}
				
				const idx = Number(slide.dataset.index);
				if (this.currentIndex !== idx) {
					this.switchToSlide(idx, slide);
					return;
				}
				
				const now = Date.now();
				if (now - lastTap < 280) {
					slide.querySelector('.btn-like')?.click();
				} else {
					const playing = this.audioPool.togglePause();
					slide.classList.toggle('is-playing', playing);
				}
				lastTap = now;
			});
		});
		
		// Botón Like
		this.container.querySelectorAll('.btn-like').forEach((btn) => {
			btn.addEventListener('click', () => {
				if (navigator.vibrate) navigator.vibrate(18);
				btn.classList.toggle('liked');
				const track = this.tracks[Number(btn.dataset.idx)];
				const elapsed = (Date.now() - this.slideStartTime) / 1000;
				logInteraction(this.profile.id, track, 'like', elapsed);
			});
		});
		
		// Botón Guardar (+)
		this.container.querySelectorAll('.btn-save').forEach((btn) => {
			btn.addEventListener('click', () => {
				if (navigator.vibrate) navigator.vibrate(15);
				btn.classList.toggle('saved');
				const track = this.tracks[Number(btn.dataset.idx)];
				logInteraction(this.profile.id, track, 'save', 10);
			});
		});
		
		// Botón Abrir Completa (↗)
		this.container.querySelectorAll('.btn-full').forEach((btn) => {
			btn.addEventListener('click', () => {
				const track = this.tracks[Number(btn.dataset.idx)];
				if (track?.youtube_id) {
					window.open(`https://music.youtube.com/watch?v=${track.youtube_id}`, '_blank', 'noopener');
				}
			});
		});
	}
	
	setupScrollTracking() {
		if (this.observer) this.observer.disconnect();
		
		// 1. Cálculo matemático exacto por scrollTop (infalible en iOS Safari)
		this.container.addEventListener('scroll', () => {
			clearTimeout(this.scrollTimer);
			this.scrollTimer = setTimeout(() => {
				const slideHeight = this.container.clientHeight || window.innerHeight;
				if (slideHeight <= 0) return;
				const targetIdx = Math.round(this.container.scrollTop / slideHeight);
				const safeIdx = Math.max(0, Math.min(this.tracks.length - 1, targetIdx));
				const slides = this.container.querySelectorAll('.track-slide');
				if (safeIdx !== this.currentIndex && slides[safeIdx]) {
					this.switchToSlide(safeIdx, slides[safeIdx]);
				}
			}, 100);
		}, { passive: true });
		
		// 2. IntersectionObserver con root explícito en el contenedor snap
		this.observer = new IntersectionObserver((entries) => {
			entries.forEach((entry) => {
				if (!entry.isIntersecting || entry.intersectionRatio < 0.7) return;
				const newIdx = Number(entry.target.dataset.index);
				if (newIdx !== this.currentIndex) {
					this.switchToSlide(newIdx, entry.target);
				}
			});
		}, { root: this.container, threshold: 0.7 });
		
		this.container.querySelectorAll('.track-slide').forEach((el) => this.observer.observe(el));
	}
	
	switchToSlide(newIdx, slideEl) {
		if (this.currentIndex >= 0 && this.tracks[this.currentIndex]) {
			const elapsed = (Date.now() - this.slideStartTime) / 1000;
			const prevTrack = this.tracks[this.currentIndex];
			const action = elapsed < 3 ? 'skip_fast' : elapsed >= 25 ? 'complete' : 'partial';
			logInteraction(this.profile.id, prevTrack, action, elapsed);
		}
		
		this.currentIndex = newIdx;
		this.slideStartTime = Date.now();
		this.activateTrack(newIdx, slideEl);
	}
	
	activateTrack(idx, slideEl) {
		this.container.querySelectorAll('.track-slide').forEach((s) => s.classList.remove('is-playing'));
		slideEl.classList.add('is-playing');
		
		const track = this.tracks[idx];
		if (!track) return;
		const bar = document.getElementById(`prog-${idx}`);
		
		this.audioPool.playClip(
			this.getAudioUrl(track.youtube_id),
			Number(track.hook_start) || 0,
			Number(track.hook_end) || 30,
			(pct) => { if (bar) bar.style.width = `${pct}%`; }
		);
		
		if (this.tracks[idx + 1] && typeof this.audioPool.preloadNext === 'function') {
			const next = this.tracks[idx + 1];
			this.audioPool.preloadNext(
				this.getAudioUrl(next.youtube_id),
				Number(next.hook_start) || 0
			);
		}
	}
}