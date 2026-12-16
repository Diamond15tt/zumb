// js/audioPool.js
export class SingleAudioPool {
	constructor() {
		this.audio = new Audio();
		this.audio.preload = 'auto';
		this.audio.playsInline = true; // Vital para iOS Safari
		this.unlocked = false;
		this.hookStart = 0;
		this.hookEnd = 30;
		this.onProgress = null;
		this.currentUrl = '';
		
		this.audio.addEventListener('timeupdate', () => {
			const cur = this.audio.currentTime;
			const duration = Math.max(1, this.hookEnd - this.hookStart);
			const elapsed = Math.max(0, cur - this.hookStart);
			const pct = Math.min(100, (elapsed / duration) * 100);
			
			if (this.onProgress) this.onProgress(pct);
			
			// Si llega al final del coro, vuelve al inicio del coro
			if (this.hookEnd > this.hookStart && cur >= this.hookEnd) {
				this.audio.currentTime = this.hookStart;
				this.audio.play().catch(() => {});
			}
		});
	}
	
	unlock() {
		if (this.unlocked) return;
		// Silencio de 1 frame para desbloquear el canal de audio en iOS
		this.audio.play().catch(() => {});
		this.unlocked = true;
	}
	
	async playClip(streamUrl, startSec = 0, endSec = 30, onProgress = null) {
		this.hookStart = Number(startSec) || 0;
		this.hookEnd = Number(endSec) || this.hookStart + 30;
		this.onProgress = onProgress;
		
		// Detener lo que estaba sonando (¡adiós Amorfoda!)
		this.audio.pause();
		
		if (this.currentUrl !== streamUrl) {
			this.currentUrl = streamUrl;
			this.audio.src = streamUrl;
			this.audio.load();
		}
		
		const seekAndPlay = () => {
			try {
				this.audio.currentTime = this.hookStart;
			} catch (_) {}
			this.audio.play().catch((err) => {
				console.warn('Esperando toque en iOS para reproducir:', err);
			});
		};
		
		if (this.audio.readyState >= 1) {
			seekAndPlay();
		} else {
			this.audio.addEventListener('loadedmetadata', seekAndPlay, { once: true });
		}
	}
	
	preloadNext() {
		// No-op intencional: en iOS Safari un segundo <audio> rompe el foco de reproducción
	}
	
	togglePause() {
		if (this.audio.paused) {
			this.audio.play().catch(() => {});
			return true;
		} else {
			this.audio.pause();
			return false;
		}
	}
}