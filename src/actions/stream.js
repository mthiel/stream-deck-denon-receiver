import streamDeck, { action } from "@elgato/streamdeck";
import { PluginAction } from "./action";
import { AVRTracker } from "../modules/tracker";
import { HEOSBrowser } from "../modules/heos-browser";
import { StreamArtwork } from "../modules/stream-artwork";
import { StreamPlayback } from "../modules/stream-playback";
import { browseErrorMessage } from "../modules/browse-error";

@action({ UUID: "com.mthiel.denon-controller.stream" })
export class StreamAction extends PluginAction {
	artwork = new StreamArtwork(this.logger);
	playback = new StreamPlayback(uuid => this.browserFor(uuid), (action, settings, playing) => {
		this.updateArtwork(action, settings, playing);
	}, this.logger);

	updateArtwork(action, settings, playing = this.playback.entries.get(action.id)?.playing || false) {
		const zone = settings.zone || 0;
		const power = this.avrConnections[settings.uuid]?.status.zones[zone]?.power === true;
		this.artwork.update(action, settings, playing, power).catch(error => this.logger.error(error));
	}

	updateStream(action, settings) {
		this.playback.set(action, settings);
		this.updateArtwork(action, settings);
	}

	async onWillAppear(ev) {
		this.updateStream(ev.action, ev.payload.settings);
		await super.onWillAppear(ev);
		this.updateArtwork(ev.action, ev.payload.settings);
	}

	onDidReceiveSettings(ev) {
		this.updateStream(ev.action, ev.payload.settings);
	}

	async onUserChoseReceiver(ev) {
		await super.onUserChoseReceiver(ev);
		this.updateArtwork(ev.action, await ev.action.getSettings());
	}

	onReceiverPowerChanged(ev) {
		ev.actions?.forEach(async action => {
			const settings = await action.getSettings();
			if (settings.uuid === ev.connection.uuid && (settings.zone || 0) === ev.zone) {
				this.updateArtwork(action, settings);
			}
		});
	}

	onWillDisappear(ev) {
		this.playback.remove(ev.action);
		this.artwork.forget(ev.action);
	}

	async onKeyDown(ev) {
		const { uuid, heosSelection } = ev.payload.settings;
		try {
			if (!uuid || !heosSelection || heosSelection.uuid !== uuid) {
				throw new Error("Choose a stream for this receiver in the settings");
			}
			const browser = await this.browserFor(uuid);
			await browser.play(heosSelection.source, heosSelection.item);
		} catch (error) {
			this.logger.error(`HEOS playback failed: ${error.message}`);
			await ev.action.showAlert();
		}
	}

	async browserFor(uuid) {
		if (AVRTracker.isScanning()) {
			await new Promise(resolve => AVRTracker.once("scanned", resolve));
		}
		const host = AVRTracker.getReceivers()[uuid]?.currentIP;
		if (!host) throw new Error("Receiver not found; refresh the receiver list");
		return new HEOSBrowser(host);
	}

	onSendToPlugin(ev) {
		super.onSendToPlugin(ev);
		if (ev.payload.event === "heosBrowse") this.browseForInspector(ev);
		if (ev.payload.event === "heosSelect") this.selectForInspector(ev);
	}

	async browseForInspector(ev) {
		const { requestId, path } = ev.payload;
		try {
			const { uuid } = await ev.action.getSettings();
			if (!uuid) throw new Error("Choose a receiver first");
			const browser = await this.browserFor(uuid);
			const level = Array.isArray(path) ? path.at(-1) : null;
			const items = level ? await browser.browse(level.source, level.container) : await browser.getSources();
			if ((await ev.action.getSettings()).uuid !== uuid) return;
			this.reply(ev, { event: "heosBrowse", requestId, items });
		} catch (error) {
			this.logger.error(`HEOS browsing failed: ${error.message}`);
			this.reply(ev, { event: "heosBrowse", requestId, error: browseErrorMessage(error) });
		}
	}

	async selectForInspector(ev) {
		try {
			const { source, item, uuid, path } = ev.payload;
			const settings = await ev.action.getSettings();
			if (!settings.uuid || settings.uuid !== uuid) {
				throw new Error("Receiver changed; browse again and select a stream");
			}
			if (!source || !item || (item.type !== "station" && item.playable !== "yes")) {
				throw new Error("Choose a playable stream");
			}
			settings.heosSelection = { uuid: settings.uuid, source, item, path: Array.isArray(path) ? path : undefined };
			await ev.action.setSettings(settings);
			this.updateStream(ev.action, settings);
			this.reply(ev, { event: "heosSelected", name: item.name });
		} catch (error) {
			this.logger.error(`HEOS selection failed: ${error.message}`);
			this.reply(ev, { event: "heosSelected", error: error.message });
		}
	}

	reply(ev, payload) {
		if (streamDeck.ui.current?.action.id === ev.action.id) {
			streamDeck.ui.current.sendToPropertyInspector(payload);
		}
	}
}