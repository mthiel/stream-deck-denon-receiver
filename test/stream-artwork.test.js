import { test } from "node:test";
import assert from "node:assert/strict";
import { StreamArtwork } from "../src/modules/stream-artwork.js";

const settings = url => ({ uuid: "receiver", heosSelection: { uuid: "receiver", item: { image_url: url } } });
const logger = { warn() {} };
const response = () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png" } });

test("sets artwork from the selected stream and restores the default when unavailable", async () => {
	const images = [];
	const action = { id: "key", setImage: async image => images.push(image) };
	const artwork = new StreamArtwork(logger, async () => response());
	await artwork.update(action, settings("http://example.test/image.png"));
	await artwork.update(action, settings(null));
	await artwork.update(action, { ...settings("http://example.test/image.png"), uuid: "other" });
	assert.deepEqual(images, ["data:image/png;base64,AQID", undefined, undefined]);
});

test("failed downloads and invalid content restore the default", async () => {
	const images = [];
	const action = { id: "key", setImage: async image => images.push(image) };
	await new StreamArtwork(logger, async () => { throw new Error("offline"); }).update(action, settings("https://example.test/a"));
	await new StreamArtwork(logger, async () => new Response("not an image")).update(action, settings("https://example.test/a"));
	assert.deepEqual(images, [undefined, undefined]);
});

test("a delayed download cannot overwrite a newer selection or a reappearing action", async () => {
	const images = [];
	const action = { id: "key", setImage: async image => images.push(image) };
	let resolve;
	const artwork = new StreamArtwork(logger, () => new Promise(r => { resolve = r; }));
	const old = artwork.update(action, settings("https://example.test/old"));
	artwork.forget(action);
	await artwork.update(action, settings(null));
	resolve(response());
	await old;
	assert.deepEqual(images, [undefined]);
});

test("adds a playing badge over artwork or a fallback icon", async () => {
	const images = [];
	const action = { id: "key", setImage: async image => images.push(image) };
	const artwork = new StreamArtwork(logger, async () => response());
	await artwork.update(action, settings("http://example.test/image.png"), true);
	await artwork.update(action, settings(null), true);
	await artwork.update(action, settings(null), false);
	const svg = image => Buffer.from(image.split(",")[1], "base64").toString();
	assert.match(svg(images[0]), /data:image\/png;base64,AQID/);
	assert.match(svg(images[0]), /#32c95a/);
	assert.match(svg(images[1]), /#32c95a/);
	assert.equal(images[2], undefined);
});

test("dims artwork and fallback icon when receiver power is off", async () => {
	const images = [];
	const action = { id: "key", setImage: async image => images.push(image) };
	const artwork = new StreamArtwork(logger, async () => response());
	await artwork.update(action, settings("http://example.test/image.png"), true, false);
	await artwork.update(action, settings(null), false, false);
	await artwork.update(action, settings(null), false, true);
	const svg = image => Buffer.from(image.split(",")[1], "base64").toString();
	assert.match(svg(images[0]), /data:image\/png;base64,AQID/);
	assert.match(svg(images[0]), /fill-opacity="0\.6"/);
	assert.doesNotMatch(svg(images[0]), /#32c95a/);
	assert.match(svg(images[1]), /fill-opacity="0\.6"/);
	assert.equal(images[2], undefined);
});