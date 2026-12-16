// js/supabase.js
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = 'https://lfnyoodvxhtmrebpzbzn.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_AVXhZ-fJ4eFRjf7qquOGFA_iv3n9K1v';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

export async function getOrCreateProfile() {
	let { data: { session } } = await supabase.auth.getSession();
	
	if (!session) {
		const { data, error } = await supabase.auth.signInAnonymously();
		if (error) throw error;
		session = data.session;
	}
	
	const userId = session.user.id;
	let { data: profile } = await supabase
		.from('profiles')
		.select('*')
		.eq('id', userId)
		.single();
	
	if (!profile) {
		const handle = `zumb_${Math.floor(1000 + Math.random() * 9000)}`;
		const { data: newProfile, error: insertErr } = await supabase
			.from('profiles')
			.insert({ id: userId, handle })
			.select()
			.single();
		if (insertErr) throw insertErr;
		profile = newProfile;
	}
	
	return profile;
}

export async function fetchForYouFeed(userId, limit = 15) {
	const { data, error } = await supabase.rpc('get_for_you_feed', {
		p_user_id: userId,
		p_limit: limit
	});
	
	if (!error && Array.isArray(data) && data.length > 1) {
		return data;
	}
	
	// Fallback si la RPC devuelve pocas pistas o falla
	const { data: fallbackTracks, error: fbErr } = await supabase
		.from('tracks')
		.select('*')
		.order('popularity_score', { ascending: false })
		.limit(limit);
	
	if (fbErr) {
		console.error('Error cargando feed:', fbErr);
		return data || [];
	}
	
	return fallbackTracks || [];
}

export async function fetchTopsCR(limit = 15) {
	const { data, error } = await supabase
		.from('tracks')
		.select('*')
		.order('popularity_score', { ascending: false })
		.limit(limit);
	
	if (error) {
		console.error('Error cargando Tops CR:', error);
		return [];
	}
	return data || [];
}

export async function logInteraction(userId, track, actionType, watchSeconds = 0) {
	if (!userId || !track?.id) return;
	
	await supabase.from('interactions').insert({
		user_id: userId,
		track_id: track.id,
		action_type: actionType,
		watch_seconds: Math.max(0, Math.round(Number(watchSeconds) || 0))
	});
	
	if (['like', 'complete', 'skip_fast'].includes(actionType)) {
		const delta = actionType === 'like' ? 6 : actionType === 'complete' ? 3 : -4;
		await supabase.rpc('update_taste_vector', {
			p_user_id: userId,
			p_track_tags: track.tags || {},
			p_delta: delta
		});
	}
}