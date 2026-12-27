import net from "net";
import { TelnetSocket } from "telnet-stream";

const PAGE_SIZE = 100;
const TIMEOUT = 10000;

function required(value, name) {
    if (value === undefined || value === null || value === "") throw new Error(`Missing ${name}`);
    return value;
}

export class HEOSBrowser {
    constructor(host, port = 1255) {
        this.host = required(host, "host");
        this.port = port;
    }

    async command(command, params = {}) {
        const query = Object.entries(params)
            .filter(([, value]) => value !== null && value !== undefined)
            .map(([key, value]) => `${key}=${key === "range" && /^\d+,\d+$/.test(String(value)) ? value : encodeURIComponent(String(value))}`)
            .join("&");
        return new Promise((resolve, reject) => {
            const socket = net.createConnection(this.port, this.host);
            const telnet = new TelnetSocket(socket);
            let buffer = "";
            let settled = false;
            const timer = setTimeout(() => finish(new Error(`HEOS timeout: ${command}`)), TIMEOUT);
            const finish = (error, response) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                socket.destroy();
                if (error) reject(error);
                else resolve(response);
            };
            telnet.on("do", (option) => telnet.writeWont(option));
            telnet.on("will", (option) => telnet.writeDont(option));
            telnet.on("connect", () => telnet.write(`heos://${command}${query ? `?${query}` : ""}\r\n`));
            telnet.setEncoding("utf8");
            telnet.on("data", (data) => {
                buffer += data;
                let end;
                while ((end = buffer.indexOf("\r\n")) !== -1) {
                    const line = buffer.slice(0, end);
                    buffer = buffer.slice(end + 2);
                    if (!line) continue;
                    let response;
                    try { response = JSON.parse(line); }
                    catch (error) { finish(new Error(`Invalid HEOS response: ${error.message}`)); return; }
                    if (response.heos?.command !== command) continue;
                    if (response.heos.result === "fail") {
                        finish(new Error(`HEOS ${command} failed: ${response.heos.message || "unknown error"}`));
                        return;
                    }
                    if (response.heos.result !== "success") {
                        finish(new Error(`Invalid HEOS result for ${command}`));
                        return;
                    }
                    if (/command under process/i.test(response.heos.message || "")) continue;
                    finish(null, response);
                    return;
                }
            });
            socket.on("error", (error) => finish(error));
            telnet.on("error", (error) => finish(error));
            socket.on("close", () => finish(new Error(`HEOS connection closed: ${command}`)));
        });
    }

    async getSources() {
        const response = await this.command("browse/get_music_sources");
        if (!Array.isArray(response.payload)) throw new Error("Invalid HEOS sources payload");
        return response.payload.filter(source => {
            const sid = source.sid;
            if (typeof sid !== "number" && typeof sid !== "string") return false;
            if (typeof sid === "string" && sid.trim() === "") return false;
            const numericSid = Number(sid);
            return Number.isFinite(numericSid) && numericSid < 1024;
        });
    }

    async browse(source, container = null) {
        const sid = required(container?.sid ?? container?._sourceSid ?? source?.sid ?? source, "source sid");
        const cid = container && typeof container === "object" ? container.cid : container;
        const items = [];
        const canPage = cid != null;
        const pages = new Set();
        let start = 0;
        while (true) {
            const response = await this.command("browse/browse", { sid, cid, range: canPage ? `${start},${start + PAGE_SIZE - 1}` : undefined });
            if (!Array.isArray(response.payload)) throw new Error("Invalid HEOS browse payload");
            const page = JSON.stringify(response.payload);
            if (canPage && response.payload.length && pages.has(page)) throw new Error("HEOS returned a repeated page; unable to load the complete list");
            pages.add(page);
            const params = new URLSearchParams(response.heos.message || "");
            const returned = response.payload.length;
            items.push(...response.payload.map((item) => ({ ...item, _sourceSid: sid, _containerCid: cid ?? null })));
            start += returned;
            const count = Number(params.get("count"));
            if (!canPage || !returned || (count > 0 && start >= count)) break;
        }
        return items;
    }

    async play(source, item) {
        if (!item || (item.type !== "station" && item.playable !== "yes")) throw new Error("Item is not playable");
        const sid = required(item._sourceSid ?? source?.sid ?? source, "source sid");
        const isContainer = item.container === "yes";
        if (item.type !== "station" && item.type !== "track" && item.type !== "song" && !isContainer) throw new Error("Unsupported playable item type");
        const cid = isContainer ? required(item.cid, "container cid") : item._containerCid;
        if (!isContainer) required(item.mid, "media mid");
        const players = await this.command("player/get_players");
        if (!Array.isArray(players.payload)) throw new Error("Invalid HEOS players payload");
        const player = players.payload.find((entry) => entry.ip === this.host);
        if (!player) throw new Error(`No HEOS player matches ${this.host}`);
        const pid = required(player.pid, "player pid");
        if (item.type === "station") {
            return this.command("browse/play_stream", { pid, sid, cid, mid: item.mid, name: required(item.name, "station name") });
        }
        return this.command("browse/add_to_queue", { pid, sid, cid, mid: isContainer ? undefined : item.mid, aid: 1 });
    }
}

export default HEOSBrowser;