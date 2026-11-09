import hoodiecrow from "hoodiecrow-imap";
import commandAppend from "hoodiecrow-imap/lib/commands/append.js";
import commandCapability from "hoodiecrow-imap/lib/commands/capability.js";
import commandCheck from "hoodiecrow-imap/lib/commands/check.js";
import commandClose from "hoodiecrow-imap/lib/commands/close.js";
import commandCopy from "hoodiecrow-imap/lib/commands/copy.js";
import commandCreate from "hoodiecrow-imap/lib/commands/create.js";
import commandDelete from "hoodiecrow-imap/lib/commands/delete.js";
import commandExamine from "hoodiecrow-imap/lib/commands/examine.js";
import commandExpunge from "hoodiecrow-imap/lib/commands/expunge.js";
import commandFetch from "hoodiecrow-imap/lib/commands/fetch.js";
import commandList from "hoodiecrow-imap/lib/commands/list.js";
import commandLogin from "hoodiecrow-imap/lib/commands/login.js";
import commandLogout from "hoodiecrow-imap/lib/commands/logout.js";
import commandLsub from "hoodiecrow-imap/lib/commands/lsub.js";
import commandNoop from "hoodiecrow-imap/lib/commands/noop.js";
import commandRename from "hoodiecrow-imap/lib/commands/rename.js";
import commandSearch from "hoodiecrow-imap/lib/commands/search.js";
import commandSelect from "hoodiecrow-imap/lib/commands/select.js";
import commandStatus from "hoodiecrow-imap/lib/commands/status.js";
import commandStore from "hoodiecrow-imap/lib/commands/store.js";
import commandSubscribe from "hoodiecrow-imap/lib/commands/subscribe.js";
import commandUidCopy from "hoodiecrow-imap/lib/commands/uid copy.js";
import commandUidFetch from "hoodiecrow-imap/lib/commands/uid fetch.js";
import commandUidSearch from "hoodiecrow-imap/lib/commands/uid search.js";
import commandUidStore from "hoodiecrow-imap/lib/commands/uid store.js";
import commandUnsubscribe from "hoodiecrow-imap/lib/commands/unsubscribe.js";
import pluginEnable from "hoodiecrow-imap/lib/plugins/enable.js";
import pluginId from "hoodiecrow-imap/lib/plugins/id.js";
import pluginIdle from "hoodiecrow-imap/lib/plugins/idle.js";
import pluginMove from "hoodiecrow-imap/lib/plugins/move.js";
import pluginSpecialUse from "hoodiecrow-imap/lib/plugins/special-use.js";
import pluginUidplus from "hoodiecrow-imap/lib/plugins/uidplus.js";
import pluginUnselect from "hoodiecrow-imap/lib/plugins/unselect.js";

import {IMAPStore} from "./imap.ts";

const COMMANDS: Record<string, unknown> = {
	APPEND: commandAppend,
	CAPABILITY: commandCapability,
	CHECK: commandCheck,
	CLOSE: commandClose,
	COPY: commandCopy,
	CREATE: commandCreate,
	DELETE: commandDelete,
	EXAMINE: commandExamine,
	EXPUNGE: commandExpunge,
	FETCH: commandFetch,
	LIST: commandList,
	LOGIN: commandLogin,
	LOGOUT: commandLogout,
	LSUB: commandLsub,
	NOOP: commandNoop,
	RENAME: commandRename,
	SEARCH: commandSearch,
	SELECT: commandSelect,
	STATUS: commandStatus,
	STORE: commandStore,
	SUBSCRIBE: commandSubscribe,
	"UID COPY": commandUidCopy,
	"UID FETCH": commandUidFetch,
	"UID SEARCH": commandUidSearch,
	"UID STORE": commandUidStore,
	UNSUBSCRIBE: commandUnsubscribe,
};

const PLUGINS = [
	pluginEnable,
	pluginId,
	pluginIdle,
	pluginMove,
	pluginSpecialUse,
	pluginUidplus,
	pluginUnselect,
];

const FOLDERS = {
	Archive: {"special-use": "\\Archive"},
	Drafts: {"special-use": "\\Drafts"},
	Junk: {"special-use": "\\Junk"},
	Sent: {"special-use": "\\Sent"},
	Trash: {"special-use": "\\Trash"},
};

const USER = "ada";
const PASSWORD = "analytical";

interface Server {
	listen(port: number, host: string, done: () => void): void;
	close(done: () => void): void;
	setCommandHandler(name: string, handler: unknown): void;
	appendMessage(
		path: string,
		flags: string[],
		date: Date,
		raw: string,
	): {message: {uid: number}};
	server?: {address(): {port: number}};
	address?(): {port: number};
}

export class FakeIMAPStore extends IMAPStore {
	server: Server;

	constructor(server: Server, port: number) {
		super({
			host: "127.0.0.1",
			port,
			secure: false,
			user: USER,
			password: PASSWORD,
		});
		this.server = server;
	}

	static async start(): Promise<FakeIMAPStore> {
		const server = (hoodiecrow as (options: object) => Server)({
			plugins: PLUGINS,
			users: {[USER]: {password: PASSWORD}},
			storage: {INBOX: {messages: []}, "": {folders: structuredClone(FOLDERS)}},
		});
		for (const [name, handler] of Object.entries(COMMANDS)) {
			server.setCommandHandler(name, handler);
		}

		const append = server.appendMessage.bind(server);
		server.appendMessage = (path, flags, date, raw) =>
			append(path, flags, date, raw);

		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve));
		const {port} = (server.server ?? server).address!();
		return new FakeIMAPStore(server, port);
	}

	saveTo(
		folder: string,
		raw: Uint8Array,
		{seen = true, draft = false}: {seen?: boolean; draft?: boolean} = {},
	): Promise<string> {
		const path = folder === "." ? "INBOX" : folder;
		const flags = [...seen ? ["\\Seen"] : [], ...draft ? ["\\Draft"] : []];
		const text = Buffer.from(raw).toString("binary");
		const head = text.split(/\r?\n\r?\n/, 1)[0];
		const stated = head.match(/^Date:[ \t]*(.+(?:\r?\n[ \t].+)*)/im);
		const date = stated ? new Date(stated[1].replace(/\s+/g, " ")) : null;
		const {message} = this.server.appendMessage(
			path,
			flags,
			date && !isNaN(date.getTime()) ? date : new Date(),
			text,
		);
		return Promise.resolve(JSON.stringify([path, message.uid]));
	}

	override async close(): Promise<void> {
		await super.close();
		await new Promise<void>((resolve) => this.server.close(resolve));
	}
}
