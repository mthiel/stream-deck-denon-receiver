import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { HEOSBrowser } from "../src/modules/heos-browser.js";

test("music sources retain IDs below 1024 and exclude built-in sources", async () => {
	const browser = new HEOSBrowser("127.0.0.1");
	const sources = [
		{ sid: 3, type: "music_service", available: "false" },
		{ sid: "1023", type: "music_service" },
		{ sid: 1023, type: "music_service" },
		{ sid: 1024, type: "heos_server" },
		{ sid: 1025, type: "heos_service" },
		{ sid: 1026, type: "heos_service" },
		{ sid: 1027, type: "heos_service" },
		{ sid: "1027", type: "heos_service" },
		{ sid: 1028, type: "heos_service" },
		{ sid: "not-a-number", type: "music_service" },
	];
	browser.command = async () => ({ payload: sources });
	assert.deepEqual(await browser.getSources(), sources.slice(0, 3));
});

test("source roots omit unsupported ranges and songs and stations can be played", async () => {
	const browser = new HEOSBrowser("127.0.0.1");
	const calls = [];
	browser.command = async (command, params) => {
		calls.push({ command, params });
		if (command === "browse/browse") return { heos: { message: "count=10" }, payload: [{ name: "Station" }] };
		if (command === "player/get_players") return { payload: [{ ip: "127.0.0.1", pid: 7 }] };
		return {};
	};
	await browser.browse({ sid: 1 });
	assert.equal(calls[0].params.range, undefined);
	await browser.play({ sid: 1 }, { type: "station", mid: "s", name: "Station" });
	assert.equal(calls[2].command, "browse/play_stream");
	await browser.play({ sid: 1 }, { type: "song", playable: "yes", mid: "s", _containerCid: "c" });
	assert.equal(calls[4].command, "browse/add_to_queue");
});

async function serverFor(handler) {
    const server = net.createServer((socket) => {
        let input = "";
        socket.on("data", (data) => {
            input += data.toString();
            if (!input.includes("\r\n")) return;
            const url = new URL(input.slice(0, input.indexOf("\r\n")));
            handler(socket, `${url.hostname}${url.pathname}`, url.searchParams, input.slice(0, input.indexOf("\r\n")));
        });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    return { server, client: new HEOSBrowser("127.0.0.1", server.address().port) };
}

function response(command, payload, message = "") {
    return JSON.stringify({ heos: { command, result: "success", message }, ...(payload === undefined ? {} : { payload }) }) + "\r\n";
}

test("sources and virtual-source browsing handle pending, fragments and unpaged roots", async (t) => {
    const seen = [];
    const { server, client } = await serverFor((socket, command, params) => {
        seen.push([command, Object.fromEntries(params)]);
        let data;
        if (command === "browse/get_music_sources") {
            data = response(command, [{ sid: 1, available: "false" }, { sid: 1028, available: "true" }]);
        } else {
            const payload = params.get("sid") === "1028" ? [{ sid: 77, name: "Sérver" }] : [{ mid: "é", type: "track" }];
            data = response(command, undefined, "command under process&sid=1028") + response(command, payload, `count=${payload.length}&returned=${payload.length}`);
        }
        const bytes = Buffer.from(data);
        const split = Math.max(1, bytes.indexOf(Buffer.from("é")) + 1);
        socket.write(bytes.subarray(0, split));
        setTimeout(() => socket.write(bytes.subarray(split)), 2);
    });
    t.after(() => server.close());
    assert.equal((await client.getSources())[0].available, "false");
    const roots = await client.browse({ sid: 1028 });
    assert.equal(roots.length, 1);
    assert.equal(roots[0].name, "Sérver");
    assert.equal(seen[1][1].range, undefined);
    const items = await client.browse({ sid: 1028 }, roots[0]);
    assert.equal(items.length, 1);
    assert.equal(items[0].mid, "é");
    assert.equal(items[0]._sourceSid, 77);
    assert.equal(items[0]._containerCid, null);
    assert.equal(seen[2][1].sid, "77");
    assert.equal(seen[2][1].range, undefined);
});

test("play targets matching IP and encodes station, track and container commands", async (t) => {
    const seen = [];
    const { server, client } = await serverFor((socket, command, params) => {
        seen.push([command, Object.fromEntries(params)]);
        socket.write(response(command, command === "player/get_players" ? [{ ip: "127.0.0.2", pid: 1 }, { ip: "127.0.0.1", pid: 42 }] : undefined));
    });
    t.after(() => server.close());
    await client.play({ sid: 1 }, { type: "station", playable: "yes", mid: "m&1", name: "Rock & Roll", _sourceSid: 2, _containerCid: "a/b" });
    await client.play(1, { type: "track", playable: "yes", mid: "t", _containerCid: "parent" });
    await client.play(1, { type: "album", container: "yes", playable: "yes", cid: "album" });
    assert.deepEqual(seen[1], ["browse/play_stream", { pid: "42", sid: "2", cid: "a/b", mid: "m&1", name: "Rock & Roll" }]);
    assert.deepEqual(seen[3], ["browse/add_to_queue", { pid: "42", sid: "1", cid: "parent", mid: "t", aid: "1" }]);
    assert.deepEqual(seen[5], ["browse/add_to_queue", { pid: "42", sid: "1", cid: "album", aid: "1" }]);
});

test("known totals stop pagination and nested items retain their parent container", async (t) => {
    const ranges = [];
    const { server, client } = await serverFor((socket, command, params) => {
        ranges.push(params.get("range"));
        assert.equal(params.get("cid"), "parent & child");
        const index = ranges.length;
        socket.write(response("event/players_changed", undefined) + response(command, [{ mid: String(index) }], "returned=1&count=2"));
    });
    t.after(() => server.close());
    const items = await client.browse({ sid: 5 }, { cid: "parent & child" });
    assert.deepEqual(ranges, ["0,99", "1,100"]);
    assert.deepEqual(items.map((item) => item._containerCid), ["parent & child", "parent & child"]);
});

test("sends literal range separators over TCP so HEOS can paginate", async (t) => {
    const commands = [];
    const { server, client } = await serverFor((socket, command, params, raw) => {
        commands.push(raw);
        const range = raw.match(/[?&]range=(\d+,\d+)/)?.[1];
        const payload = range === "0,99" ? [{ mid: "first" }] : range === "1,100" ? [{ mid: "second" }] : [{ mid: "first" }];
        socket.write(response(command, payload, "returned=1&count=2"));
    });
    t.after(() => server.close());
    const items = await client.browse({ sid: 5 }, { cid: "folder & name" });
    assert.deepEqual(items.map(item => item.mid), ["first", "second"]);
    assert.match(commands[0], /cid=folder%20%26%20name&range=0,99$/);
    assert.match(commands[1], /&range=1,100$/);
});

test("short pages without a total are followed until an empty page", async () => {
    const client = new HEOSBrowser("127.0.0.1");
    const ranges = [];
    client.command = async (command, params) => {
        ranges.push(params.range);
        const payload = ranges.length <= 2 ? [{ mid: String(ranges.length) }] : [];
        return { heos: { message: `returned=${payload.length}` }, payload };
    };
    const items = await client.browse({ sid: 1 }, { cid: "folder" });
    assert.deepEqual(ranges, ["0,99", "1,100", "2,101"]);
    assert.deepEqual(items.map(item => item.mid), ["1", "2"]);
});

test("stops when the receiver repeats a page instead of honoring ranges", async () => {
    for (const count of [0, 1000]) {
        const client = new HEOSBrowser("127.0.0.1");
        const ranges = [];
        client.command = async (command, params) => {
            ranges.push(params.range);
            if (ranges.length > 3) throw new Error("pagination did not stop");
            return { heos: { message: `returned=2&count=${count}` }, payload: [{ mid: "1" }, { mid: "2" }] };
        };
        await assert.rejects(client.browse({ sid: 1 }, { cid: "folder" }), /repeated page/);
        assert.deepEqual(ranges, ["0,99", "2,101"]);
    }
});

test("pagination supports more than 5000 items", async () => {
    const client = new HEOSBrowser("127.0.0.1");
    client.command = async (command, params) => {
        const start = Number(params.range.split(",")[0]);
        const payload = Array.from({ length: Math.min(100, 5100 - start) }, (_, i) => ({ mid: String(start + i) }));
        return { heos: { message: `returned=${payload.length}&count=5100` }, payload };
    };
    const items = await client.browse({ sid: 1028 }, { cid: "large-list" });
    assert.equal(items.length, 5100);
    assert.equal(items.at(-1).mid, "5099");
});

test("errors propagate for failed commands, malformed responses, missing player and unsupported items", async (t) => {
    let mode = "fail";
    const { server, client } = await serverFor((socket, command) => {
        if (mode === "fail") socket.write(JSON.stringify({ heos: { command, result: "fail", message: "eid=5&text=Unavailable" } }) + "\r\n");
        else if (mode === "bad") socket.write("{bad}\r\n");
        else if (mode === "close") socket.end();
        else socket.write(response(command, []));
    });
    t.after(() => server.close());
    await assert.rejects(client.getSources(), /Unavailable/);
    mode = "bad";
    await assert.rejects(client.getSources(), /Invalid HEOS response/);
    mode = "close";
    await assert.rejects(client.getSources(), /connection closed/);
    mode = "empty";
    await assert.rejects(client.play(1, { type: "track", playable: "yes", mid: "1" }), /No HEOS player matches/);
    await assert.rejects(client.play(1, { type: "container", playable: "no" }), /not playable/);
    await assert.rejects(client.play(1, { type: "unknown", playable: "yes" }), /Unsupported/);
});

test("connection failures reject", async () => {
    const { server, client } = await serverFor(() => {});
    await new Promise((resolve) => server.close(resolve));
    await assert.rejects(client.getSources());
});