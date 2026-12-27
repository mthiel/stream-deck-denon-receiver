const MAX_IMAGE_SIZE = 2 * 1024 * 1024;

export class StreamArtwork {
	constructor(logger, fetchImage = fetch) {
		this.logger = logger;
		this.fetchImage = fetchImage;
		this.versions = new Map();
	}

	async update(action, settings, playing = false, power = true) {
		const version = Symbol();
		this.versions.set(action.id, version);
		const selection = settings.heosSelection;
		const url = selection?.uuid === settings.uuid && settings.uuid ? selection.item?.image_url : null;
		let image;
		try {
			if (url) {
				const parsed = new URL(url);
				if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Unsupported artwork URL');
				const response = await this.fetchImage(parsed.href, { signal: AbortSignal.timeout(10000) });
				const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
				if (!response.ok || !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(type)) throw new Error('Invalid artwork response');
				if (Number(response.headers.get('content-length')) > MAX_IMAGE_SIZE) throw new Error('Artwork is too large');
				const reader = response.body.getReader();
				const chunks = [];
				let size = 0;
				try {
					while (true) {
						const { done, value } = await reader.read();
						if (done) break;
						size += value.length;
						if (size > MAX_IMAGE_SIZE) throw new Error('Artwork is too large');
						chunks.push(value);
					}
				} finally {
					reader.cancel().catch(() => {});
				}
				image = `data:${type};base64,${Buffer.concat(chunks).toString('base64')}`;
			}
		} catch (error) {
			this.logger.warn(`HEOS artwork unavailable: ${error.message}`);
		}
		if (playing || !power) {
			const background = image ? `<image href="${image}" width="144" height="144" preserveAspectRatio="xMidYMid slice"/>` : '<g fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round"><circle cx="72" cy="72" r="34"/><path d="M29 43a52 52 0 0 0 0 58M115 43a52 52 0 0 1 0 58"/></g><path fill="#fff" d="M64 54v36l28-18z"/>';
			const overlay = !power ? '<rect width="144" height="144" fill="black" fill-opacity="0.6"/>' : '<circle cx="121" cy="23" r="19" fill="#111"/><circle cx="121" cy="23" r="14" fill="#32c95a"/><path d="M118 15v16l12-8z" fill="white"/>';
			const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">${background}${overlay}</svg>`;
			image = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
		}
		if (this.versions.get(action.id) === version) await action.setImage(image);
	}

	forget(action) {
		this.versions.delete(action.id);
	}
}