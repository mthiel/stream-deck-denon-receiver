export function isSelectionPlaying(selection, state, media) {
	if (state !== "play" || !selection?.item || !media) return false;
	const item = selection.item;
	const sid = item._sourceSid ?? selection.source?.sid;
	if (sid != null && String(sid) !== "1028" && media.sid != null && String(sid) !== String(media.sid)) return false;
	if (item.mid == null || item.mid === "") return false;
	return [media.mid, ...(item.type === "station" && media.type === "station" ? [media.album_id] : [])]
		.some(id => id != null && String(id) === String(item.mid));
}

export class StreamPlayback {
	constructor(browserFor, update, logger, interval = 5000) {
		this.browserFor = browserFor;
		this.update = update;
		this.logger = logger;
		this.interval = interval;
		this.entries = new Map();
		this.groups = new Map();
	}

	set(action, settings) {
		const previous = this.entries.get(action.id);
		if (previous && previous.settings.uuid === settings.uuid && JSON.stringify(previous.settings.heosSelection) === JSON.stringify(settings.heosSelection)) return false;
		this.remove(action);
		const selection = settings.heosSelection;
		const uuid = settings.uuid;
		if (!uuid || selection?.uuid !== uuid) return true;
		const entry = { action, settings: { ...settings, heosSelection: structuredClone(selection) }, playing: false };
		this.entries.set(action.id, entry);
		let group = this.groups.get(uuid);
		if (!group) {
			group = { uuid, entries: new Set(), timer: null };
			this.groups.set(uuid, group);
		}
		group.entries.add(entry);
		if (!group.running) this.poll(group);
		return true;
	}

	remove(action) {
		const entry = this.entries.get(action.id);
		if (!entry) return;
		this.entries.delete(action.id);
		const group = this.groups.get(entry.settings.uuid);
		group?.entries.delete(entry);
		if (group && !group.entries.size) {
			clearTimeout(group.timer);
			this.groups.delete(group.uuid);
		}
	}

	async poll(group) {
		group.running = true;
		let state, media;
		try {
			const browser = await this.browserFor(group.uuid);
			const players = await browser.command("player/get_players");
			const player = players.payload?.find(entry => entry.ip === browser.host);
			if (player?.pid == null) throw new Error("HEOS player not found");
			const result = await browser.command("player/get_play_state", { pid: player.pid });
			state = new URLSearchParams(result.heos.message).get("state");
			if (state === "play") media = (await browser.command("player/get_now_playing_media", { pid: player.pid })).payload;
		} catch (error) {
			this.logger.debug(`HEOS playback status unavailable: ${error.message}`);
		}
		if (this.groups.get(group.uuid) !== group) return;
		for (const entry of group.entries) {
			const playing = isSelectionPlaying(entry.settings.heosSelection, state, media);
			if (playing !== entry.playing) {
				entry.playing = playing;
				this.update(entry.action, entry.settings, playing);
			}
		}
		group.timer = setTimeout(() => this.poll(group), this.interval);
	}
}