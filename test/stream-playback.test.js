import { test } from "node:test";
import assert from "node:assert/strict";
import { isSelectionPlaying, StreamPlayback } from "../src/modules/stream-playback.js";

const selection = { uuid: "receiver", source: { sid: 1028 }, item: { type: "station", mid: "s9483" } };
const media = { type: "station", sid: 3, mid: "https://example.test/live", album_id: "s9483" };
const settings = { uuid: "receiver", heosSelection: selection };
const logger = { debug() {} };
const tick = () => new Promise(resolve => setImmediate(resolve));

test("matches station IDs, including favorites, only while playing", () => {
	assert.equal(isSelectionPlaying(selection, "play", media), true);
	assert.equal(isSelectionPlaying(selection, "pause", media), false);
	assert.equal(isSelectionPlaying(selection, "stop", media), false);
	assert.equal(isSelectionPlaying(selection, "play", { ...media, album_id: "other" }), false);
	assert.equal(isSelectionPlaying({ ...selection, source: { sid: 4 } }, "play", media), false);
	assert.equal(isSelectionPlaying({ ...selection, item: { type: "track", mid: "s9483" } }, "play", media), false);
	assert.equal(isSelectionPlaying(selection, "play", null), false);
});

test("shares polling and clears the indicator on pause or connection failure", async () => {
	let state = "play", fail = false, calls = 0;
	const browser = { host: "host", async command(command) {
		calls++;
		if (fail) throw new Error("offline");
		if (command === "player/get_players") return { payload: [{ ip: "host", pid: 1 }] };
		if (command === "player/get_play_state") return { heos: { message: `state=${state}` } };
		return { payload: media };
	} };
	const updates = [];
	const monitor = new StreamPlayback(async () => browser, (action, s, playing) => updates.push([action.id, playing]), logger, 100000);
	const a = { id: "a" }, b = { id: "b" };
	monitor.set(a, settings);
	monitor.set(b, settings);
	await tick();
	assert.equal(calls, 3);
	assert.deepEqual(updates, [["a", true], ["b", true]]);
	assert.equal(monitor.set(a, { ...settings }), false);
	const group = monitor.groups.get("receiver");
	clearTimeout(group.timer);
	state = "pause";
	await monitor.poll(group);
	assert.deepEqual(updates.slice(-2), [["a", false], ["b", false]]);
	clearTimeout(group.timer);
	state = "play";
	await monitor.poll(group);
	clearTimeout(group.timer);
	fail = true;
	await monitor.poll(group);
	assert.deepEqual(updates.slice(-2), [["a", false], ["b", false]]);
	monitor.remove(a);
	monitor.remove(b);
	assert.equal(monitor.groups.size, 0);
});

test("ignores a pending response after an action disappears", async () => {
	let resolve;
	const updates = [];
	const monitor = new StreamPlayback(() => new Promise(r => { resolve = r; }), (...args) => updates.push(args), logger);
	const action = { id: "a" };
	monitor.set(action, settings);
	monitor.remove(action);
	resolve({ host: "host", command: async () => { throw new Error("offline"); } });
	await tick();
	assert.deepEqual(updates, []);
	assert.equal(monitor.groups.size, 0);
});

test("detects a changed selection when the settings object is reused", () => {
	const monitor = new StreamPlayback(() => new Promise(() => {}), () => {}, logger);
	const action = { id: "key" };
	const reused = { ...settings };
	assert.equal(monitor.set(action, reused), true);
	reused.heosSelection = { ...selection, item: { type: "station", mid: "another" } };
	assert.equal(monitor.set(action, reused), true);
	monitor.remove(action);
});