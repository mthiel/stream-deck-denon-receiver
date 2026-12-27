import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { browseErrorMessage } from "../src/modules/browse-error.js";

class Element {
	constructor(tagName = "div") {
		this.tagName = tagName.toUpperCase();
		this.children = [];
		this._text = "";
		this.disabled = false;
		this.open = false;
		const classes = new Set();
		this.classList = { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name), toggle: (name, value) => value ? classes.add(name) : classes.delete(name) };
	}
	get textContent() { return this._text + this.children.map(child => child.textContent).join(""); }
	set textContent(value) { this._text = String(value); this.children = []; }
	appendChild(child) { this.children.push(child); child.parentElement = this; return child; }
	append(...children) { children.forEach(child => this.appendChild(child)); }
	replaceChildren(...children) { this._text = ""; this.children = []; this.append(...children); }
	querySelectorAll(selector) {
		const tag = selector.split(" ").at(-1).toUpperCase();
		return this.children.flatMap(child => [...(child.tagName === tag ? [child] : []), ...child.querySelectorAll(selector)]);
	}
	querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
	setAttribute(name, value) { this[name] = value; }
}

async function inspector(settings = {}) {
	const sent = [];
	const elements = new Map();
	let receive;
	const document = {
		getElementById(id) { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); },
		createElement(tag) { return new Element(tag); },
		querySelector() { return null; },
		querySelectorAll(selector) { return elements.get("heosItems")?.querySelectorAll(selector) || []; },
		addEventListener() {},
	};
	const streamDeckClient = {
		getConnectionInfo: async () => ({ actionInfo: { action: "plugin.stream", payload: { settings } } }),
		sendToPropertyInspector: { subscribe(callback) { receive = callback; } },
		send: async (event, payload) => { sent.push(payload); },
	};
	const context = vm.createContext({ document, window: {}, browseErrorMessage, SDPIComponents: { streamDeckClient } });
	const script = await readFile(new URL("../com.mthiel.denon-controller.sdPlugin/ui/action.js", import.meta.url), "utf8");
	vm.runInContext(script.replace(/^import .* from '\.\/browse-error\.js';\s*/m, ""), context);
	await context.updateLayoutForAction();
	return {
		context, sent, elements,
		reply(request, items) { receive({ payload: { event: "heosBrowse", requestId: request.requestId, items } }); },
		fail(request, error) { receive({ payload: { event: "heosBrowse", requestId: request.requestId, error } }); },
		selected(name) { receive({ payload: { event: "heosSelected", name } }); },
		requests() { return sent.filter(message => message.event === "heosBrowse"); },
		tree() { return elements.get("heosItems"); },
	};
}

function nodeWith(root, tag, name) {
	const node = root.querySelectorAll(tag).find(element => {
		const label = tag === "details" ? element.querySelector("summary") : element;
		return label?.textContent.includes(name);
	});
	assert.ok(node, `Expected ${tag} for ${name}`);
	return node;
}

async function expand(node) {
	node.open = true;
	assert.equal(typeof node.ontoggle, "function");
	await node.ontoggle();
}

const sourceA = { sid: 1, name: "Source A" };
const sourceB = { sid: 2, name: "Source B" };
const folder = { cid: "folder", name: "Folder", container: "yes" };
const station = { mid: "station", name: "Station", type: "station", _sourceSid: 1, _containerCid: "folder" };

test("shows readable browse errors in the affected branch", async () => {
	const ui = await inspector({ uuid: "receiver-a" });
	ui.reply(ui.requests()[0], [sourceA]);
	const branch = nodeWith(ui.tree(), "details", "Source A");
	await expand(branch);
	ui.fail(ui.requests().at(-1), "The receiver reported an error. Please try again.");
	const error = branch.querySelectorAll("div").find(node => node.className === "heos-error");
	assert.equal(error.textContent, "The receiver reported an error. Please try again.");
});

test("retries a failed folder without reloading the tree", async () => {
	const ui = await inspector({ uuid: "receiver-a" });
	ui.reply(ui.requests()[0], [sourceA, sourceB]);
	const branch = nodeWith(ui.tree(), "details", "Source A");
	await expand(branch);
	const failed = ui.requests().at(-1);
	ui.fail(failed, "The receiver reported an error. Please try again.");
	const retry = nodeWith(branch, "button", "Retry");
	await retry.onclick();
	const retried = ui.requests().at(-1);
	assert.notEqual(retried.requestId, failed.requestId);
	assert.deepEqual(retried.path, failed.path);
	ui.reply(retried, [station]);
	assert.ok(nodeWith(branch, "span", "Station"));
	assert.ok(nodeWith(ui.tree(), "details", "Source B"));
});

test("retries a failed sources request", async () => {
	const ui = await inspector({ uuid: "receiver-a" });
	const failed = ui.requests()[0];
	ui.fail(failed, "Could not load music. Please try again.");
	await nodeWith(ui.tree(), "button", "Retry").onclick();
	const retried = ui.requests().at(-1);
	assert.notEqual(retried.requestId, failed.requestId);
	assert.deepEqual(retried.path, failed.path);
	ui.reply(retried, [sourceA]);
	assert.ok(nodeWith(ui.tree(), "details", "Source A"));
});

test("shows the error text without raw protocol details from an older plugin", async () => {
	const ui = await inspector({ uuid: "receiver-a" });
	ui.fail(ui.requests()[0], "HEOS browse/browse failed: eid=12&text=System error&syserrno=-1061");
	const error = ui.tree().querySelectorAll("div").find(node => node.className === "heos-error");
	assert.equal(error.textContent, "The receiver reported an error: System error. Please try again.");
});

test("formats older plugin errors with encoded or missing text", async () => {
	for (const [raw, expected] of [
		["HEOS browse/browse failed: eid=12&text=Rock%20%26%20Roll", "The receiver reported an error: Rock & Roll. Please try again."],
		["HEOS browse/browse failed: eid=12", "The receiver reported an error. Please try again."],
	]) {
		const ui = await inspector({ uuid: "receiver-a" });
		ui.fail(ui.requests()[0], raw);
		const error = ui.tree().querySelectorAll("div").find(node => node.className === "heos-error");
		assert.equal(error.textContent, expected);
	}
});

test("shows error text from the current plugin", async () => {
	const ui = await inspector({ uuid: "receiver-a" });
	ui.fail(ui.requests()[0], "The receiver reported an error: System error. Please try again.");
	const error = ui.tree().querySelectorAll("div").find(node => node.className === "heos-error");
	assert.equal(error.textContent, "The receiver reported an error: System error. Please try again.");
});

test("decodes HEOS names for display without changing selection data", async () => {
	const encoded = { ...station, name: "Rock %26 Roll %25 %3D %C3%A9 %ZZ" };
	const ui = await inspector({ uuid: "receiver-a", heosSelection: { uuid: "receiver-a", source: sourceA, item: encoded } });
	assert.equal(ui.elements.get("heosSelected").textContent, "Rock & Roll % = é %ZZ");
	ui.reply(ui.requests()[0], [sourceA]);
	ui.reply(ui.requests().at(-1), [encoded]);
	const label = nodeWith(ui.tree(), "span", "Rock & Roll % = é %ZZ");
	await label.onclick();
	assert.equal(ui.sent.filter(message => message.event === "heosSelect").at(-1).item.name, encoded.name);
	ui.selected(encoded.name);
	assert.equal(ui.elements.get("heosSelected").textContent, "Rock & Roll % = é %ZZ");
});

test("saved path loads automatically without toggle events", async () => {
	const path = [{ source: sourceA, container: null }, { source: sourceA, container: folder }];
	const ui = await inspector({ uuid: "receiver-a", heosSelection: { uuid: "receiver-a", source: sourceA, item: station, path } });
	ui.reply(ui.requests()[0], [sourceA]);
	assert.equal(ui.requests().length, 2);
	ui.reply(ui.requests().at(-1), [folder]);
	assert.equal(ui.requests().length, 3);
	ui.reply(ui.requests().at(-1), [station]);
	assert.equal(nodeWith(ui.tree(), "span", "Station")["aria-pressed"], "true");
});

test("restores every saved ancestor and marks the stream after refresh", async () => {
	const subfolder = { cid: "sub", name: "Subfolder", container: "yes" };
	const path = [{ source: sourceA, container: null }, { source: sourceA, container: folder }, { source: sourceA, container: subfolder }];
	const ui = await inspector({ uuid: "receiver-a", heosSelection: { uuid: "receiver-a", source: sourceA, item: station, path } });
	for (let i = 0; i < 2; i++) {
		ui.reply(ui.requests().at(-1), [sourceA, sourceB]);
		const a = nodeWith(ui.tree(), "details", "Source A");
		assert.equal(a.open, true);
		await a.ontoggle();
		ui.reply(ui.requests().at(-1), [folder]);
		const f = nodeWith(a, "details", "Folder");
		assert.equal(f.open, true);
		await f.ontoggle();
		ui.reply(ui.requests().at(-1), [subfolder]);
		const sub = nodeWith(f, "details", "Subfolder");
		assert.equal(sub.open, true);
		await sub.ontoggle();
		ui.reply(ui.requests().at(-1), [station]);
		assert.equal(nodeWith(sub, "span", "Station")["aria-pressed"], "true");
		assert.ok(a.querySelector("summary").querySelector("span").classList.contains("heos-selected"));
		assert.ok(f.querySelector("summary").querySelector("span").classList.contains("heos-selected"));
		assert.ok(sub.querySelector("summary").querySelector("span").classList.contains("heos-selected"));
		if (i === 0) await ui.elements.get("heosRefresh").onclick();
	}
});

test("the saved receiver's source opens automatically, including after refresh", async () => {
	const ui = await inspector({ uuid: "receiver-a", heosSelection: { uuid: "receiver-a", source: sourceA, item: station } });
	for (let i = 0; i < 2; i++) {
		ui.reply(ui.requests().at(-1), [sourceA, sourceB]);
		assert.equal(nodeWith(ui.tree(), "details", "Source A").open, true);
		assert.equal(nodeWith(ui.tree(), "details", "Source B").open, false);
		if (i === 0) await ui.elements.get("heosRefresh").onclick();
	}
});

test("a selection for another receiver does not open a source", async () => {
	const ui = await inspector({ uuid: "receiver-b", heosSelection: { uuid: "receiver-a", source: sourceA, item: station } });
	ui.reply(ui.requests()[0], [sourceA]);
	assert.equal(nodeWith(ui.tree(), "details", "Source A").open, false);
});

test("independent sources and nested folders load into their own branches", async () => {
	const ui = await inspector({ uuid: "receiver-a" });
	ui.reply(ui.requests()[0], [sourceA, sourceB]);
	const a = nodeWith(ui.tree(), "details", "Source A");
	const b = nodeWith(ui.tree(), "details", "Source B");
	await expand(a);
	const requestA = ui.requests().at(-1);
	await expand(b);
	const requestB = ui.requests().at(-1);
	assert.notEqual(requestA.requestId, requestB.requestId);
	assert.equal(requestA.path.at(-1).source.sid, 1);
	assert.equal(requestB.path.at(-1).source.sid, 2);
	ui.reply(requestB, [{ mid: "b", name: "B station", type: "station" }]);
	ui.reply(requestA, [folder]);
	assert.ok(nodeWith(b, "span", "B station"));
	const nested = nodeWith(a, "details", "Folder");
	await expand(nested);
	const requestFolder = ui.requests().at(-1);
	assert.equal(requestFolder.path.at(-1).container.cid, "folder");
	ui.reply(requestFolder, [station]);
	assert.ok(nodeWith(nested, "span", "Station"));
	assert.ok(b.textContent.includes("B station"));
});

test("saved selection is highlighted only for the matching item and survives refresh", async () => {
	const selection = { uuid: "receiver-a", source: sourceA, item: station };
	const ui = await inspector({ uuid: "receiver-a", heosSelection: selection });
	assert.equal(ui.elements.get("heosSelected").textContent, "Station");
	async function load() {
		ui.reply(ui.requests().at(-1), [sourceA]);
		const a = nodeWith(ui.tree(), "details", "Source A");
		await expand(a);
		ui.reply(ui.requests().at(-1), [folder]);
		const nested = nodeWith(a, "details", "Folder");
		await expand(nested);
		ui.reply(ui.requests().at(-1), [station, { ...station, mid: "other", name: "Other" }]);
		assert.equal(nodeWith(nested, "span", "Station")["aria-pressed"], "true");
		assert.equal(nodeWith(nested, "span", "Other")["aria-pressed"], "false");
	}
	await load();
	await ui.elements.get("heosRefresh").onclick();
	await load();
	assert.equal(ui.elements.get("heosSelected").textContent, "Station");
});

test("receiver changes discard stale browse responses and selections target the new receiver", async () => {
	const ui = await inspector({ uuid: "receiver-a" });
	const stale = ui.requests()[0];
	await ui.context.handleUserChoseReceiver({ value: "receiver-a" }, { composedPath: () => [{ value: "receiver-b" }] });
	const current = ui.requests().at(-1);
	ui.reply(current, [sourceB]);
	ui.reply(stale, [sourceA]);
	assert.ok(ui.tree().textContent.includes("Source B"));
	assert.ok(!ui.tree().textContent.includes("Source A"));
	const b = nodeWith(ui.tree(), "details", "Source B");
	await expand(b);
	ui.reply(ui.requests().at(-1), [station]);
	await nodeWith(b, "span", "Station").onclick();
	const sent = ui.sent.filter(message => message.event === "heosSelect").at(-1);
	assert.equal(sent.uuid, "receiver-b");
	assert.equal(sent.source.sid, 2);
	assert.equal(sent.path[0].source.sid, 2);
	ui.selected("Station");
	assert.equal(ui.elements.get("heosSelected").textContent, "Station");
	assert.equal(nodeWith(b, "span", "Station")["aria-pressed"], "true");
	assert.ok(b.querySelector("summary").querySelector("span").classList.contains("heos-selected"));
});