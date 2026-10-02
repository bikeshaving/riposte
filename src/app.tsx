import type {Context, Element} from "@b9g/crank";

import {Compose, COMPOSE_STYLE} from "./compose.tsx";
import type {Config} from "./config.ts";
import {isTyping, keyName, KeyReader, MAILBOX_BINDINGS} from "./keys.ts";
import type {MailtoFields} from "./links.ts";
import {type Message, readMessage} from "./message.ts";
import {buildMessage, type Draft, emptyDraft, replyDraft} from "./outgoing.ts";
import {Pager, PAGER_STYLE} from "./pager.tsx";
import {type ParserWindow, prepare} from "./render.ts";
import {deliver} from "./smtp.ts";
import type {Folder, Store, Summary} from "./store.ts";
import {lineHeight} from "./units.ts";

type Undo =
	{kind: "seen"; summary: Summary; seen: boolean} |
	{
		kind: "move";
		action: "archive" | "delete";
		id: string | null;
		from: Folder;
		summary: Summary;
	};

const PAGE = 200;

export const APP_STYLE = `
	html, body { height: 100%; }
	.app { display: flex; flex-direction: column; height: 100%; }
	.titlebar { display: flex; background-color: #005f87; color: #ffffff; padding: 0 1ch; }
	.titlebar .name { font-weight: bold; margin-right: 2ch; }
	.titlebar .folders { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; }
	.titlebar .count { margin-left: 2ch; white-space: nowrap; }
	.titlebar .folder { margin-right: 2ch; color: #afd7ff; }
	.titlebar .folder.current { color: #ffffff; font-weight: bold; text-decoration: underline; }
	.view { display: flex; flex-direction: column; flex: 1; min-height: 0; }
	.list { flex: 1; min-height: 0; overflow: auto; }
	.row { display: flex; padding: 0 1ch; white-space: nowrap; }
	.row.unread { font-weight: bold; }
	.row.selected { background-color: #303030; color: #ffffff; }
	.row .flag { width: 2ch; color: #ffaf00; }
	.row .date { width: 10ch; color: #8a8a8a; }
	.row .from { width: 22ch; overflow: hidden; text-overflow: ellipsis; margin-right: 2ch; }
	.row .subject { flex: 1; overflow: hidden; text-overflow: ellipsis; }
	.empty { padding: 1lh 2ch; color: #808080; }
	.list-status { display: flex; background-color: #262626; color: #9e9e9e; padding: 0 1ch; }
	.list-status .spacer { flex: 1; }
	.list-status .pending { color: #ffd700; margin-right: 2ch; }
	.notice { color: #ffaf00; }
	.prompt {
		position: fixed;
		left: 0;
		bottom: 0;
		width: 100%;
		display: flex;
		background-color: #000000;
		color: #ffffff;
	}
	.prompt input { flex: 1; border: none; background-color: transparent; color: inherit; }
	${PAGER_STYLE}
	${COMPOSE_STYLE}
`;

type View = "list" | "message" | "compose";

interface Prompt {
	kind: ":" | "/";
	value: string;
}

interface Opened {
	id: string;
	summary: Summary;
	message: Message;
	mail: Document;
	blocked: number;
}

export interface AppProps {
	store: Store;
	config: Config;
	window: ParserWindow & Window;
	document: Document;
	onquit(): unknown;
}

export function *App(
	this: Context<AppProps>,
	props: AppProps,
): Generator<Element> {
	const {store, config, window, document} = props;
	const reader = new KeyReader({
		...MAILBOX_BINDINGS,
		...config.bindings.mailbox,
	});
	let folders: Folder[] = [];
	let folder = 0;
	let summaries: Summary[] = [];
	let selected = 0;
	let filter = "";
	let prompt = null as Prompt | null;
	let notice = "";
	let view = "list" as View;
	let opened = null as Opened | null;
	let draft = null as Draft | null;
	let loading = true;
	let revealed = "";

	const visible = () => {
		if (!filter) {
			return summaries;
		}

		const needle = filter.toLowerCase();
		return summaries.filter(({from, subject}) =>
			`${from} ${subject}`.toLowerCase().includes(needle),
		);
	};

	let line = 0;
	const rows = () => {
		line ||= lineHeight(document.body);
		return Math.max(1, Math.floor(window.innerHeight / line) - 2);
	};
	let limit = PAGE;
	let more = false;
	let fetching = false;
	let loadMore = () => {};
	const move = (to: number) => {
		const count = visible().length;
		selected = Math.max(0, Math.min(count - 1, to));
		if (more && !fetching && !filter && selected >= count - 20) {
			loadMore();
		}
	};

	let shown = "";
	const revealSelected = () => {
		const key = `${folder} ${filter} ${selected}`;
		if (view !== "list" || key === shown) {
			return;
		}

		shown = key;
		document.querySelector(".list .row.selected")
			?.scrollIntoView({block: "nearest"});
	};

	const say = (text: string) => this.refresh(() => notice = text);
	const fail = (error: unknown) =>
		say(error instanceof Error ? error.message : String(error));

	let unwatch = null as (() => void) | null;
	const undos: Undo[] = [];
	const refreshList = async () => {
		const current = visible()[selected];
		const next = await store.list(folders[folder], {limit});
		this.refresh(() => {
			summaries = next;
			more = next.length >= limit;
			const index = current
				? visible().findIndex((summary) => summary.id === current.id)
				: -1;
			move(index >= 0 ? index : selected);
		});
	};

	loadMore = () => {
		fetching = true;
		limit += PAGE;
		void refreshList().catch(fail).finally(() => fetching = false);
	};

	const loadFolder = async (index: number) => {
		folder = (index + folders.length) % folders.length;
		loading = true;
		this.refresh();
		unwatch?.();
		unwatch = store.watch
			? store.watch(folders[folder], () => {
				void refreshList().catch(fail);
			})
			: null;
		limit = PAGE;
		summaries = await store.list(folders[folder], {limit});
		more = summaries.length >= limit;
		this.refresh(() => {
			loading = false;
			selected = 0;
			filter = "";
		});
	};

	const sources = new Map<string, Promise<Uint8Array>>();
	const source = (id: string) => {
		let pending = sources.get(id);
		if (!pending) {
			pending = store.read(id);
			pending.catch(() => sources.delete(id));
			sources.set(id, pending);
			if (sources.size > 30) {
				sources.delete(sources.keys().next().value!);
			}
		}

		return pending;
	};

	let prefetchTimer: ReturnType<typeof setTimeout> | undefined;
	const prefetch = () => {
		clearTimeout(prefetchTimer);
		prefetchTimer = setTimeout(() => {
			const summary = view === "list" ? visible()[selected] : undefined;
			if (summary) {
				source(summary.id).catch(() => undefined);
			}
		}, 150);
	};

	const readSelected = async (): Promise<Opened | null> => {
		const summary = visible()[selected];
		if (!summary) {
			return null;
		}

		const id = summary.id;
		const message = await readMessage(await source(id));
		if (!summary.seen) {
			summary.seen = true;
			void store.setSeen(id, true).then((next) => {
				summary.id = next;
			}).catch(fail);
		}

		const {document: mail, blocked} = prepare(window, message.html, {
			remote: config.remote,
		});
		return {id, summary, message, mail, blocked: blocked.length};
	};

	const open = async () => {
		const next = await readSelected();
		if (next) {
			this.refresh(() => {
				opened = next;
				view = "message";
				notice = "";
			});
		}
	};

	const compose = (next: Draft) => {
		this.refresh(() => {
			draft = next;
			view = "compose";
			notice = "";
		});
	};

	const reply = async () => {
		const source = view === "message" ? opened : await readSelected();
		if (source) {
			compose(replyDraft(source.message));
		}
	};

	const back = () => {
		this.refresh(() => {
			view = "list";
			opened = null;
			draft = null;
		});
	};

	const act = async (action: "archive" | "delete" | "unread") => {
		const summary = view === "message" && opened
			? opened.summary
			: visible()[selected];
		if (!summary) {
			return;
		}

		if (action === "unread") {
			undos.push({kind: "seen", summary, seen: summary.seen});
			summary.seen = !summary.seen;
			summary.id = await store.setSeen(summary.id, summary.seen);
			if (view === "message") {
				back();
			}

			say(summary.seen ? "Marked read." : "Marked unread.");
			return;
		}

		const role = action === "archive" ? "archive" : "trash";
		if (folders[folder].role === role) {
			say(`Already in ${folders[folder].name}.`);
			return;
		}

		const from = folders[folder];
		const id = await store.move(summary.id, role);
		undos.push({kind: "move", action, id, from, summary});
		summaries = summaries.filter((candidate) => candidate !== summary);
		if (view === "message") {
			back();
		}

		this.refresh(() => move(selected));
		say(action === "archive" ? "Archived." : "Moved to Trash.");
	};

	const undo = async () => {
		const last = undos.pop();
		if (!last) {
			say("Nothing to undo.");
			return;
		}

		if (last.kind === "seen") {
			last.summary.seen = last.seen;
			last.summary.id = await store.setSeen(last.summary.id, last.seen);
			say(last.seen ? "Marked read again." : "Marked unread again.");
			return;
		}

		if (!last.id) {
			say(
				"This server can't say where the message went, so it can't be undone.",
			);
			return;
		}

		const id = await store.move(last.id, last.from);
		say(last.action === "archive" ? "Unarchived." : "Restored from Trash.");
		if (folders[folder].path !== last.from.path) {
			return;
		}

		if (!id) {
			await refreshList();
			return;
		}

		const restored = {...last.summary, id};
		this.refresh(() => {
			summaries = [...summaries, restored].sort(
				(a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0),
			);
			move(visible().indexOf(restored));
		});
	};

	const refreshFolders = async (name: string) => {
		folders = await store.folders();
		if (folders[folder]?.name === name) {
			await loadFolder(folder);
		}
	};

	let sending = false;
	const send = async () => {
		if (!draft || sending) {
			return;
		}

		if (!draft.to.trim()) {
			say("E: add a recipient in To: before sending");
			return;
		}

		if (!config.smtp) {
			say("No SMTP server set up. Use :w to save a draft.");
			return;
		}

		sending = true;
		try {
			const outgoing = await buildMessage(draft, config.from);
			say(`Sending to ${outgoing.recipients.join(", ")}…`);
			await deliver(config.smtp, outgoing);
			await store.save("sent", outgoing.raw);
			back();
			await refreshFolders("Sent");
			say(`Sent to ${outgoing.recipients.join(", ")}.`);
		} catch (error) {
			say(`Not sent: ${error instanceof Error ? error.message : error}`);
		} finally {
			sending = false;
		}
	};

	const save = async (close: boolean) => {
		if (!draft) {
			return;
		}

		const outgoing = await buildMessage(draft, config.from);
		await store.save("drafts", outgoing.raw);
		if (close) {
			back();
		}

		await refreshFolders("Drafts");
		say("Saved to Drafts.");
	};

	const draftIsEmpty = () =>
		!draft || (!draft.to && !draft.subject && !draft.body.trim());

	const commands: Record<string, (arg: string, bang: boolean) => unknown> = {
		q: (_, bang) => {
			if (view === "list") {
				props.onquit();
			} else if (view === "compose" && !bang && !draftIsEmpty()) {
				say("E37: No write since last change (add ! to discard)");
			} else {
				back();
			}
		},
		qa: () => props.onquit(),
		send: () => send(),
		w: () => save(false),
		wq: () => save(true),
		x: () => save(true),
		compose: () => compose(emptyDraft()),
		reply: () => reply(),
		archive: () => act("archive"),
		delete: () => act("delete"),
		unread: () => act("unread"),
		refresh: () => refreshList(),
		folder: (name) => {
			const index = folders.findIndex(
				(f) => f.name.toLowerCase() === name.toLowerCase(),
			);
			if (index === -1) {
				say(
					`No folder named ${name}. Folders: ${folders.map((f) => f.name).join(", ")}`,
				);
			} else {
				back();
				void loadFolder(index);
			}
		},
		help: () =>
			say(
				"j/k move · Enter open · c compose · r reply · a archive · u undo · gt/gT folders · / search · :q quit",
			),
	};
	commands.quit = commands.q;
	commands.c = commands.compose;
	commands.r = commands.reply;
	commands.cd = commands.folder;
	commands.h = commands.help;

	const execute = (line: string) => {
		const match = line.trim().match(/^(\w+)(!?)\s*(.*)$/);
		if (!match) {
			return;
		}

		const [, name, bang, arg] = match;
		const command = commands[name];
		if (!command) {
			say(`E492: Not an editor command: ${line.trim()}`);
			return;
		}

		void Promise.resolve(command(arg, !!bang)).catch(fail);
	};

	const run = (name: string, count: number | null) => {
		const n = count ?? 1;
		const half = Math.max(1, Math.floor(rows() / 2));
		switch (name) {
			case "down":
				move(selected + n);
				break;
			case "up":
				move(selected - n);
				break;
			case "half-down":
				move(selected + n * half);
				break;
			case "half-up":
				move(selected - n * half);
				break;
			case "page-down":
				move(selected + n * rows());
				break;
			case "page-up":
				move(selected - n * rows());
				break;
			case "top":
				move(count === null ? 0 : count - 1);
				break;
			case "bottom":
				move(count === null ? visible().length - 1 : count - 1);
				break;
			case "open":
				void open().catch(fail);
				break;
			case "archive":
			case "delete":
			case "unread":
				void act(name).catch(fail);
				break;
			case "undo":
				void undo().catch(fail);
				break;
			case "compose":
				compose(emptyDraft());
				break;
			case "reply":
				void reply().catch(fail);
				break;
			case "next-folder":
				void loadFolder(folder + n).catch(fail);
				break;
			case "previous-folder":
				void loadFolder(folder - n).catch(fail);
				break;
			case "search":
				prompt = {kind: "/", value: filter};
				break;
			case "command":
				prompt = {kind: ":", value: ""};
				break;
			case "clear":
				filter = "";
				notice = "";
				move(0);
				break;
			case "quit":
				props.onquit();
				break;
		}
	};

	const onkeydown = (ev: Event) => {
		if (ev.defaultPrevented || prompt) {
			return;
		}

		const key = keyName(ev as KeyboardEvent);
		if (view !== "list") {
			if (notice) {
				say("");
			}

			if (key === ":" && !isTyping(ev)) {
				ev.preventDefault();
				this.refresh(() => prompt = {kind: ":", value: ""});
			}

			return;
		}

		if (isTyping(ev)) {
			return;
		}

		const command = reader.feed(key);
		if (!command && !reader.buffer) {
			return;
		}

		ev.preventDefault();
		this.refresh(() => {
			notice = command ? "" : notice;
			if (command) {
				run(command.name, command.count);
			}
		});
	};

	const onpromptkeydown = (ev: Event) => {
		const key = keyName(ev as KeyboardEvent);
		const input = ev.target as HTMLInputElement;
		if (!prompt) {
			return;
		}

		if (key === "<CR>") {
			ev.preventDefault();
			const {kind, value} = prompt;
			this.refresh(() => {
				prompt = null;
				if (kind === "/") {
					filter = value;
					move(0);
				}
			});
			if (kind === ":") {
				execute(value);
			}
		} else if (key === "<Esc>" || (key === "<BS>" && !input.value)) {
			ev.preventDefault();
			this.refresh(() => {
				if (prompt?.kind === "/") {
					filter = "";
				}

				prompt = null;
			});
		}
	};

	const onpromptinput = (ev: Event) => {
		const value = (ev.target as HTMLInputElement).value;
		this.refresh(() => {
			if (prompt) {
				prompt.value = value;
				if (prompt.kind === "/") {
					filter = value;
					move(0);
				}
			}
		});
	};

	const onpagercommand = (name: string) => {
		if (name === "reply") {
			void reply().catch(fail);
		} else if (name === "archive" || name === "delete" || name === "unread") {
			void act(name).catch(fail);
		}
	};

	const onresize = () => this.refresh(() => {
		line = 0;
		move(selected);
	});
	document.addEventListener("keydown", onkeydown);
	window.addEventListener("resize", onresize);
	this.cleanup(() => {
		clearTimeout(prefetchTimer);
		document.removeEventListener("keydown", onkeydown);
		window.removeEventListener("resize", onresize);
	});

	void (async () => {
		folders = await store.folders();
		if (folders.length) {
			await loadFolder(0);
		} else {
			this.refresh(() => {
				loading = false;
				notice = `No mail in ${store.name}. Press c to write some.`;
			});
		}
	})().catch(fail);

	const revealFolder = () => {
		const strip = document.querySelector<HTMLElement>(".titlebar .folders");
		const current = strip && strip.querySelector(".current");
		if (!strip || !current) {
			return;
		}

		const outer = strip.getBoundingClientRect();
		const key = `${folder} ${outer.width}`;
		if (key === revealed) {
			return;
		}

		revealed = key;
		const inner = current.getBoundingClientRect();
		if (inner.left < outer.left) {
			strip.scrollLeft += inner.left - outer.left;
		} else if (inner.right > outer.right) {
			strip.scrollLeft += inner.right - outer.right;
		}
	};

	let drawn = new WeakMap<Summary, string>();
	for (props of this) {
		if (view !== "list") {
			drawn = new WeakMap();
			shown = "";
		}

		const list = visible();
		const unread = summaries.filter((summary) => !summary.seen).length;
		this.after(revealFolder);
		this.after(prefetch);
		this.after(revealSelected);
		if (prompt) {
			this.after(
				() => document.querySelector<HTMLElement>(".prompt input")?.focus(),
			);
		}

		yield (
			<div class="app">
				<div class="titlebar">
					<span class="name">riposte</span>
					<span class="folders">
						{folders.map((f, i) => (
							<span class={i === folder ? "folder current" : "folder"}>
								{f.name}
							</span>
						))}
					</span>
					<span class="count">
						{loading ? "loading…" : `${unread} unread · ${summaries.length}`}
					</span>
				</div>
				<div class="view">
					{view === "list" && (
						<>
							<div class="list">
								{!loading && !list.length && (
									<div class="empty">
										{filter ? `Nothing matches “${filter}”.` : "No messages."}
									</div>
								)}
								{list.map((summary, i) => {
									const isSelected = i === selected;
									const shape = `${isSelected} ${summary.seen}`;
									const same = drawn.get(summary) === shape;
									drawn.set(summary, shape);
									return (
										<Row
											key={summary.id}
											copy={same}
											summary={summary}
											selected={isSelected}
										/>
									);
								})}
							</div>
							<div class="list-status">
								<span class="notice">{notice}</span>
								<span class="spacer" />
								{filter && (<span class="pending">/{filter}</span>)}
								{reader.buffer &&
									(<span class="pending">{reader.buffer}</span>)}
								<span>
									{list.length ? `${selected + 1}/${list.length}` : ""}
								</span>
							</div>
						</>
					)}
					{view === "message" && opened && (
						<Pager
							key={opened.id}
							message={opened.message}
							mail={opened.mail}
							blocked={opened.blocked}
							bindings={config.bindings.message}
							keys={document}
							onquit={back}
							oncommand={onpagercommand}
							onmailto={(fields: MailtoFields) =>
								compose({...emptyDraft(), ...fields})}
						/>
					)}
					{view === "compose" &&
						draft &&
						(<Compose draft={draft} window={window} keys={document} />)}
				</div>
				{view !== "list" &&
					notice &&
					(<div class="prompt notice">{notice}</div>)}
				{prompt && (
					<div class="prompt">
						<span>{prompt.kind}</span>
						<input
							value={prompt.value}
							onkeydown={onpromptkeydown}
							oninput={onpromptinput}
						/>
					</div>
				)}
			</div>
		);
	}
}

function Row(
	{summary, selected}: {summary: Summary; selected: boolean},
): Element {
	const classes = ["row"];
	if (!summary.seen) {
		classes.push("unread");
	}

	if (selected) {
		classes.push("selected");
	}

	return (
		<div class={classes.join(" ")}>
			<span class="flag">{summary.seen ? "" : "●"}</span>
			<span class="date">{formatDate(summary.date)}</span>
			<span class="from">{summary.from}</span>
			<span class="subject">{summary.subject}</span>
		</div>
	);
}

const DAY_FORMAT = new Intl.DateTimeFormat("en-US", {
	month: "short",
	day: "numeric",
});
const MONTH_FORMAT = new Intl.DateTimeFormat("en-US", {
	month: "short",
	year: "numeric",
});

export function formatDate(date: Date | null, now = new Date()): string {
	if (!date) {
		return "";
	}

	if (date.toDateString() === now.toDateString()) {
		return date.toTimeString().slice(0, 5);
	}

	if (date.getFullYear() === now.getFullYear()) {
		return DAY_FORMAT.format(date);
	}

	return MONTH_FORMAT.format(date);
}
