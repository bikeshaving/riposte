import type {Context, Element} from "@b9g/crank";

import {Activity, ACTIVITY_STYLE} from "./activity.tsx";
import {readAddressBook} from "./addressbook.ts";
import {Compose, COMPOSE_STYLE} from "./compose.tsx";
import {type Config, saveState} from "./config.ts";
import {addAddressBook, type Contact, rankContacts} from "./contacts.ts";
import {identitiesOf, pickIdentity} from "./identities.ts";
import type {MailLoads} from "./inline.ts";
import {
	FOLDER_BINDINGS,
	isTyping,
	keyName,
	KeyReader,
	MAILBOX_BINDINGS,
} from "./keys.ts";
import {type MailtoFields, openExternal} from "./links.ts";
import {type Message, readMessage, textToHTML} from "./message.ts";
import {
	addressOf,
	buildMessage,
	type Draft,
	draftFrom,
	emptyDraft,
	forwardDraft,
	replyAllDraft,
	replyDraft,
} from "./outgoing.ts";
import {Pager, PAGER_STYLE} from "./pager.tsx";
import {type ParserWindow, prepare, preparePlain} from "./render.ts";
import {deliver} from "./smtp.ts";
import type {Folder, Role, Sighting, Store, Summary} from "./store.ts";
import {htmlToMarkdown} from "./tomarkdown.ts";
import {authVerdict, trustedServers} from "./trust.ts";
import {lineHeight} from "./units.ts";
import {
	describeUnsubscribe,
	listName,
	postUnsubscribe,
	type Unsubscribe,
	unsubscribeDraft,
	unsubscribeOf,
} from "./unsubscribe.ts";

type Undo =
	{kind: "seen"; summary: Summary; seen: boolean} |
	{
		kind: "move";
		action: "archive" | "delete" | "spam" | "move";
		moved: Promise<string | null>;
		from: Folder;
		summary: Summary;
	};

const PAGE = 200;
const MOVES = new Set([
	"down",
	"up",
	"half-down",
	"half-up",
	"page-down",
	"page-up",
]);

export const APP_STYLE = `
	html, body { height: 100%; }
	.app { display: flex; flex-direction: column; height: 100%; }
	.titlebar { display: flex; background-color: #005f87; color: #ffffff; padding: 0 1ch; }
	.titlebar .name { font-weight: bold; margin-right: 2ch; }
	.titlebar .account { color: #afd7ff; margin-right: 2ch; white-space: nowrap; }
	.titlebar .where { flex: 0 1 auto; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.titlebar .search { flex: 0 1 auto; min-width: 0; margin-left: 2ch; color: #ffd75f; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.titlebar .mode { margin-left: auto; padding-left: 2ch; color: #ffd75f; white-space: nowrap; }
	.titlebar .mode + .count { margin-left: 0; }
	.titlebar .count { margin-left: auto; padding-left: 2ch; white-space: nowrap; }
	.main { display: flex; flex: 1; min-height: 0; }
	.side { width: 22ch; flex: none; overflow: auto; border-right: 1px solid #444444; }
	.side .item { display: flex; padding: 0 1ch; white-space: nowrap; color: #bcbcbc; }
	.side .item .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
	.side .item kbd { width: 2ch; flex: none; color: #5fafd7; }
	.side .item .unread { margin-left: 1ch; color: #ffaf00; }
	.side .item.current { color: #ffffff; font-weight: bold; }
	.side .item.cursor { background-color: #303030; color: #ffffff; }
	.side .heading { padding: 0 1ch; color: #6c6c6c; }
	.view { display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 0; }
	.list { flex: 1; min-height: 0; overflow: auto; }
	.row { display: flex; padding: 0 1ch; white-space: nowrap; }
	.row.unread { font-weight: bold; }
	.row.selected { background-color: #d0d0d0; color: #000000; }
	.row .flag { width: 2ch; color: #ffaf00; }
	.row .date { width: 10ch; color: #8a8a8a; }
	.row.selected .flag { color: #af5f00; }
	.row.selected .date { color: #444444; }
	.row .from { width: 22ch; display: flex; margin-right: 2ch; }
	.row .from .name { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
	.row .from .draft { flex: none; margin-left: 1ch; }
	.row .draft { color: #ff5f5f; }
	.row.selected .draft { color: #af0000; }
	.row .subject { flex: 1; overflow: hidden; text-overflow: ellipsis; }
	.empty { padding: 1lh 2ch; color: #808080; }
	.list-status { display: flex; background-color: #262626; color: #9e9e9e; padding: 0 1ch; }
	.list-status .spacer { flex: 1; }
	.list-status .pending { color: #ffd700; margin-right: 2ch; }
	.notice { color: #ffaf00; }
	.help {
		position: fixed;
		left: 2ch;
		right: 2ch;
		bottom: 2lh;
		padding: 0 1ch;
		border: 1px solid #5f87af;
		background-color: #1c1c1c;
		color: #d0d0d0;
		white-space: pre;
	}
	.help-title { color: #ffaf00; font-weight: bold; }
	.prompt.confirm { background-color: #ffd75f; color: #000000; }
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
	${ACTIVITY_STYLE}
`;

type View = "list" | "message" | "compose";

interface Prompt {
	kind: ":" | "/" | "move" | "go";
	value: string;
}

const PROMPT_LABELS: Record<Prompt["kind"], string> = {
	":": ":",
	"/": "/",
	move: "Move to: ",
	go: "Go to: ",
};

export const HELP: Record<"list" | "message" | "compose", string[]> = {
	list: [
		"j k  down, up   Ctrl+E Ctrl+Y  scroll   Ctrl+D Ctrl+U  half page",
		"h g Ctrl+N  folders   l Enter o  open",
		"In folders: j k  choose   l Enter g Ctrl+N Esc  back to the list",
		"  i  inbox   s  starred   d  drafts   t  sent   a  all mail   !  spam",
		"  /  go to a folder by name",
		"c  compose",
		"r  reply   a  reply all   f  forward",
		"e  archive   d #  delete (asks first)   !  spam   v  move to",
		"U  mark unread   I  mark read   z  undo   R  check for new mail",
		"X  unsubscribe from a mailing list (asks first)",
		"/  filter, then Enter to search the server   Esc  back to the folder",
		":  command   q  quit   ?  close this",
	],
	message: [
		"j k  scroll            n p  next, previous message",
		"Space PageDown  page   Ctrl+D Ctrl+U  half page   Ctrl+E Ctrl+Y  line",
		"Tab  next link   Enter  open it",
		"/  find   n N  next, previous match   Esc  stop finding",
		"t  switch between HTML and plain text for this email",
		"i  show or hide images in this email",
		"A  attachments: j k choose, o open, s save to Downloads, Esc back",
		"gh  headers   gr  delivery route   gm  parts   gs  source",
		"r  reply   a  reply all   f  forward",
		"e  archive   d #  delete (asks first)   !  spam   v  move to   U  mark unread",
		"X  unsubscribe from a mailing list (asks first)",
		"h u Esc q  back to the list   ?  close this",
	],
	compose: [
		"Ctrl+S  send (Ctrl+Enter too, where the terminal reports it)",
		"Esc  close and keep the draft   Ctrl+P  switch to the preview and back",
		"Ctrl+O  show or fold the quoted reply   Shift+Tab  to the recipients",
		"Ctrl+Z  undo   Ctrl+Y  redo   Tab  next field",
		"In To and Cc: Ctrl+N Ctrl+P  choose a suggestion   Tab Enter  take it   Esc  hide",
	],
};

interface Opened {
	id: string;
	summary: Summary;
	message: Message;
	mail: Document;
	plainMail: Document | null;
	images?: boolean;
	plain?: boolean;
}

export interface AppProps {
	store: Store;
	config: Config;
	window: ParserWindow & Window;
	document: Document;
	onshown?(loads: MailLoads): unknown;
	onquit(): unknown;
}

const CHUNK = 64;

function fingerprint(draft: Draft): string {
	return JSON.stringify([
		draft.to.trim(),
		draft.cc.trim(),
		draft.subject.trim(),
		draft.body.trim(),
		draft.from ?? "",
	]);
}

function originalMarkdown(window: ParserWindow, message: Message): string {
	if (!message.html || message.html === textToHTML(message.text)) {
		return message.text;
	}

	const {document} = prepare(window, message.html);
	return htmlToMarkdown(document.body) || message.text;
}

function messageKey(id = ""): string {
	return id.trim().replace(/^<|>$/g, "").toLowerCase();
}

export function markDrafts(summaries: Summary[], drafts: Summary[]): void {
	const replied = new Set(drafts.map((draft) => messageKey(draft.inReplyTo)));
	for (const summary of summaries) {
		const key = messageKey(summary.messageId);
		summary.replyDraft = !!key && replied.has(key);
	}
}

export function *App(
	this: Context<AppProps>,
	props: AppProps,
): Generator<Element> {
	const {store, config, window, document} = props;
	const refresh = (fn?: () => unknown) => {
		if (!this.isUnmounted) {
			this.refresh(fn);
		}
	};
	const listReader = new KeyReader(MAILBOX_BINDINGS);
	const folderReader = new KeyReader(FOLDER_BINDINGS);
	let reader = listReader;
	const folderKeys = new Map<string, string>();
	for (const [key, name] of Object.entries(FOLDER_BINDINGS)) {
		if (key.length === 1 && name.startsWith("go-") && name !== "go-folder") {
			folderKeys.set(name.slice(3), key);
		}
	}
	let folders: Folder[] = [];
	let folder = 0;
	let summaries: Summary[] = [];
	let drafts: Summary[] = [];
	let selected = 0;
	let filter = "";
	let prompt = null as Prompt | null;
	let help = false;
	let confirming = null as {text: string; yes(): Promise<unknown>} | null;
	let notice = "";
	let view = "list" as View;
	let opened = null as Opened | null;
	let draft = null as Draft | null;
	let pristine = "";
	let loading = true;
	let focus = "list" as "folders" | "list";
	let cursor = 0;
	const counts = new Map<string, number>();
	let browseTimer: ReturnType<typeof setTimeout> | undefined;
	let search = null as {query: string; folder: Folder} | null;
	const here = () => search ? search.folder : folders[folder];

	let marked = {summaries, drafts};
	const listed = () => {
		if (marked.summaries !== summaries || marked.drafts !== drafts) {
			marked = {summaries, drafts};
			markDrafts(summaries, search ? [] : drafts);
		}

		return summaries;
	};

	const visible = () => {
		if (!filter) {
			return listed();
		}

		const needle = filter.toLowerCase();
		return listed().filter(({from, subject}) =>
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

	const keepInView = (list: HTMLElement) => {
		line ||= lineHeight(document.body);
		const first = Math.ceil(list.scrollTop / line);
		const last = Math.floor((list.scrollTop + list.clientHeight) / line) - 1;
		move(Math.max(first, Math.min(last, selected)));
	};

	const scrollList = (by: number, carry = false) => {
		const list = document.querySelector<HTMLElement>(".list");
		if (!list) {
			return;
		}

		line ||= lineHeight(document.body);
		list.scrollBy(0, by * line);
		if (carry) {
			move(selected + by);
		}

		keepInView(list);
	};

	let shown = "";
	const revealSelected = () => {
		const key = `${folder} ${filter} ${selected}`;
		if (view !== "list" || key === shown) {
			return;
		}

		shown = key;
		document.querySelector(".list > .row.selected")
			?.scrollIntoView({block: "nearest"});
	};

	const say = (text: string) => refresh(() => notice = text);
	const busy = new Map<string, string>();
	const begin = (key: string, label: string) =>
		refresh(() => busy.set(key, label));
	const end = (key: string) => {
		if (busy.has(key)) {
			refresh(() => busy.delete(key));
		}
	};
	const fail = (error: unknown) =>
		say(error instanceof Error ? error.message : String(error));

	let plain = config.plain ?? false;
	const remember = () => {
		if (config.statePath) {
			void saveState(config.statePath, {plain}).catch(fail);
		}
	};
	let blocked = new Set<string>();
	let blockedTimer: ReturnType<typeof setTimeout> | undefined;
	const showLoads = (message: Message, remote = false) => {
		const seen = new Set<string>();
		blocked = seen;
		props.onshown?.({
			parts: message.inline ?? [],
			remote,
			onblocked: (url: string) => {
				if (!seen.has(url)) {
					seen.add(url);
					clearTimeout(blockedTimer);
					blockedTimer = setTimeout(() => refresh(), 50);
				}
			},
		});
	};
	const togglePlain = () => {
		refresh(() => plain = !plain);
		remember();
	};
	const plainFor = (shown: Opened) => shown.plain ?? plain;
	const toggleShown = () => {
		if (opened) {
			const next = !plainFor(opened);
			refresh(() => opened = {...opened!, plain: next});
		}
	};

	let unwatch = null as (() => void) | null;
	const undos: Undo[] = [];
	const updateCount = async (target: Folder | undefined) => {
		if (!target || !store.unread) {
			return;
		}

		const count = await store.unread(target).catch(() => null);
		if (count !== null) {
			refresh(() => counts.set(target.path, count));
		}
	};

	const loadDrafts = async () => {
		const where = folders.find((each) => each.role === "drafts");
		if (!where || folders[folder] === where) {
			return;
		}

		const next = await store.list(where, {limit: PAGE}).catch(() => null);
		if (next) {
			refresh(() => {
				const current = visible()[selected];
				drafts = next.filter((each) => each.inReplyTo);
				const index = current ? visible().indexOf(current) : -1;
				move(index >= 0 ? index : selected);
			});
		}
	};

	let loads = 0;
	const refreshList = async () => {
		if (search) {
			return;
		}

		const load = loads;
		const next = await store.list(folders[folder], {limit});
		if (load !== loads) {
			return;
		}

		void updateCount(folders[folder]);
		refresh(() => {
			const current = visible()[selected];
			summaries = next;
			more = next.length >= limit;
			const index = current
				? visible().findIndex((summary) => summary.id === current.id)
				: -1;
			move(index >= 0 ? index : selected);
		});
		void loadDrafts();
	};

	let checking = false;
	const checkMail = async () => {
		const where = folders[folder];
		if (!where || search || checking) {
			return;
		}

		checking = true;
		begin("check", "Checking mail");
		try {
			const before = new Set(summaries.map((summary) => summary.id));
			await store.sync?.(where, limit);
			await refreshList();
			const fresh = summaries.filter((summary) => !before.has(summary.id));
			say(
				fresh.length === 0
					? "No new mail."
					: `${fresh.length} new ${fresh.length === 1 ? "email" : "emails"}.`,
			);
		} finally {
			checking = false;
			end("check");
		}
	};

	loadMore = () => {
		fetching = true;
		limit += PAGE;
		begin("more", "Loading older mail");
		void refreshList().catch(fail).finally(() => {
			fetching = false;
			end("more");
		});
	};

	const loadFolder = async (index: number) => {
		const load = ++loads;
		search = null;
		folder = (index + folders.length) % folders.length;
		cursor = folder;
		loading = true;
		summaries = [];
		selected = 0;
		filter = "";
		limit = PAGE;
		more = false;
		refresh();
		unwatch?.();
		const target = folders[folder];
		unwatch = store.watch
			? store.watch(target, () => {
				void refreshList().catch(fail);
			})
			: null;
		try {
			const next = await store.list(target, {limit});
			if (load !== loads) {
				return;
			}

			void updateCount(target);
			refresh(() => {
				summaries = next;
				more = next.length >= limit;
				move(0);
			});
			void loadDrafts();
		} finally {
			if (load === loads) {
				refresh(() => loading = false);
			}
		}
	};

	const runSearch = async (query: string) => {
		if (!store.search) {
			return;
		}

		const load = ++loads;
		const where = folders[folder];
		refresh(() => {
			search = {query, folder: where};
			filter = "";
			summaries = [];
			selected = 0;
			more = false;
			loading = true;
		});
		try {
			const found = await store.search(query, where);
			if (load !== loads) {
				return;
			}

			refresh(() => {
				search = {query, folder: found.folder};
				summaries = found.results;
				move(0);
			});
		} finally {
			if (load === loads) {
				refresh(() => loading = false);
			}
		}
	};

	const endSearch = () => {
		if (search) {
			void loadFolder(folder).catch(fail);
		}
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
	let openTimer: ReturnType<typeof setTimeout> | undefined;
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
			const where = here();
			void store.setSeen(id, true).then((next) => {
				summary.id = next;
				return updateCount(where);
			}).catch(fail);
		}

		showLoads(message);
		const {document: mail} = prepare(window, message.html, {remote: true});
		const plainMail = preparePlain(window, message);
		return {id, summary, message, mail, plainMail};
	};

	let identities = identitiesOf(config.from, config.identities ?? []);
	let sightings = [] as Sighting[];
	let contacts = null as Contact[] | null;
	let gathering = false;
	const gatherContacts = () => {
		if (contacts || gathering || !store.sightings) {
			return;
		}

		gathering = true;
		Promise.all([store.sightings(), readAddressBook(config)])
			.then(([seen, book]) => refresh(() => {
				sightings = seen;
				identities = identitiesOf(config.from, config.identities ?? [], seen);
				const me = identities.map(addressOf);
				contacts = addAddressBook(rankContacts(seen, me), book, me);
			}), () => gathering = false);
	};

	const saveIdentities = (saved: string[]) => {
		config.identities = saved;
		identities = identitiesOf(config.from, saved, sightings);
		if (config.statePath) {
			void saveState(config.statePath, {identities: saved}).catch(fail);
		}
	};

	const fromCommand = (arg: string) => {
		const [verb, ...rest] = arg.trim().split(/\s+/);
		const entry = rest.join(" ");
		const saved = config.identities ?? [];
		if (verb === "add" && addressOf(entry).includes("@")) {
			saveIdentities([
				...saved.filter((each) => addressOf(each) !== addressOf(entry)),
				entry,
			]);
			say(`You can send as ${entry} now.`);
		} else if (verb === "remove" && entry) {
			saveIdentities(
				saved.filter((each) => addressOf(each) !== addressOf(entry)),
			);
			say(`Removed ${entry}.`);
		} else if (!verb) {
			say(`You send as ${identities.join(", ")}.`);
		} else {
			say("Use :from add Name <address>, or :from remove address.");
		}
	};

	const compose = (next: Draft) => {
		gatherContacts();
		refresh(() => {
			draft = next;
			pristine = fingerprint(next);
			view = "compose";
			notice = "";
		});
	};

	const open = async () => {
		if (here().role === "drafts") {
			const summary = visible()[selected];
			if (summary) {
				const message = await readMessage(await source(summary.id));
				compose(draftFrom(message, summary.id));
			}

			return;
		}

		clearTimeout(openTimer);
		openTimer = setTimeout(() => begin("open", "Opening"), 200);
		const next = await readSelected().finally(() => {
			clearTimeout(openTimer);
			end("open");
		});
		if (next) {
			refresh(() => {
				opened = next;
				view = "message";
				notice = "";
			});
		}
	};

	const toggleImages = () => {
		if (!opened) {
			return;
		}

		const {message} = opened;
		const images = !opened.images;
		showLoads(message, images);
		const {document: mail} = prepare(window, message.html, {remote: true});
		refresh(() => opened = {...opened!, mail, images});
		say(images ? "Images on for this email." : "Images off.");
	};

	const draftReplyingTo = async (messageId: string) => {
		const key = messageKey(messageId);
		const where = folders.find((each) => each.role === "drafts");
		if (!key || !where) {
			return null;
		}

		const found = (await store.list(where, {limit: PAGE}).catch(() => []))
			.filter((each) => messageKey(each.inReplyTo) === key)
			.sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0));
		return found[0] ?? null;
	};

	const reply = async (kind: "reply" | "reply-all" | "forward" = "reply") => {
		const original = view === "message" ? opened : await readSelected();
		if (!original) {
			return;
		}

		const existing = kind === "forward"
			? null
			: await draftReplyingTo(original.message.messageId);
		if (existing) {
			const message = await readMessage(await source(existing.id));
			compose(draftFrom(message, existing.id));
			say("You already have a draft reply to this; here it is.");
			return;
		}

		const quoted = originalMarkdown(window, original.message);
		const next = kind === "forward"
			? forwardDraft(original.message, quoted)
			: kind === "reply-all"
			? replyAllDraft(original.message, identities, quoted)
			: replyDraft(original.message, quoted);
		const from = pickIdentity(original.message, identities);
		if (from && addressOf(from) !== addressOf(config.from)) {
			next.from = from;
		}

		compose(next);
	};

	const back = () => {
		refresh(() => {
			view = "list";
			opened = null;
			draft = null;
		});
	};

	const current = () =>
		view === "message" && opened ? opened.summary : visible()[selected];

	const findFolder = (name: string) => {
		const wanted = name.trim().toLowerCase();
		return folders.find((f) => f.name.toLowerCase() === wanted) ??
			folders.find((f) => f.role === wanted) ??
			folders.find((f) => f.name.toLowerCase().startsWith(wanted));
	};

	const moveTo = async (
		summary: Summary,
		target: Folder | Role,
		action: "archive" | "delete" | "spam" | "move",
	) => {
		const from = here();
		const same = typeof target === "string"
			? from.role === target
			: target.path === from.path;
		if (same) {
			say(`Already in ${from.name}.`);
			return;
		}

		refresh(() => {
			summaries = summaries.filter((candidate) => candidate !== summary);
			move(selected);
		});
		if (view === "message") {
			back();
		}

		const moved = store.move(summary.id, target);
		const entry: Undo = {kind: "move", action, moved, from, summary};
		undos.push(entry);
		try {
			await moved;
		} catch (error) {
			undos.splice(undos.indexOf(entry), 1);
			if (here() === from) {
				refresh(() => {
					summaries = [...summaries, summary].sort(
						(a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0),
					);
				});
			}

			throw error;
		}

		void updateCount(from);
		if (typeof target !== "string") {
			void updateCount(target);
		}

		refresh(() => move(selected));
		say(
			action === "archive"
				? "Archived."
				: action === "delete"
				? "Moved to Trash."
				: action === "spam"
				? "Marked as spam."
				: `Moved to ${typeof target === "string" ? target : target.name}.`,
		);
	};

	const act = async (
		action: "archive" | "delete" | "unread" | "read" | "spam",
		summary = current(),
	) => {
		if (!summary) {
			return;
		}

		if (action === "unread" || action === "read") {
			const seen = action === "read";
			undos.push({kind: "seen", summary, seen: summary.seen});
			summary.seen = seen;
			summary.id = await store.setSeen(summary.id, seen);
			if (view === "message") {
				back();
			}

			void updateCount(here());
			say(seen ? "Marked read." : "Marked unread.");
			return;
		}

		const role = action === "archive"
			? "archive"
			: action === "spam" ? "junk" : "trash";
		await moveTo(summary, folders.find((f) => f.role === role) ?? role, action);
	};

	const askDelete = () => {
		const summary = current();
		if (summary) {
			refresh(
				() => confirming = {
					text: `Move “${summary.subject || "(no subject)"}” to Trash? y/n`,
					yes: () => act("delete", summary),
				},
			);
		}
	};

	const runUnsubscribe = async (plan: Unsubscribe, name: string) => {
		if (plan.method === "web") {
			openExternal(plan.url);
			say(`Opened ${plan.url.host}. Finish unsubscribing there.`);
			return;
		}

		begin("unsubscribe", "Unsubscribing");
		try {
			if (plan.method === "post") {
				await postUnsubscribe(plan.url);
			} else {
				const outgoing = await buildMessage(
					unsubscribeDraft(plan.url),
					config.from,
				);
				await deliver(config.smtp!, outgoing);
				await store.save("sent", outgoing.raw, outgoing.messageId)
					.catch(() => undefined);
			}
		} catch (error) {
			say(
				`Not unsubscribed: ${error instanceof Error ? error.message : error}`,
			);
			return;
		} finally {
			end("unsubscribe");
		}

		say(`Unsubscribed from ${name}.`);
	};

	const askUnsubscribe = async () => {
		const summary = current();
		if (!summary) {
			return;
		}

		const message = view === "message" && opened
			? opened.message
			: await readMessage(await source(summary.id));
		const headers = message.headers ?? [];
		const plan = unsubscribeOf(headers);
		if (!plan) {
			say("This email has no unsubscribe link in its headers.");
			return;
		}

		if (plan.method === "mail" && !config.smtp) {
			say("No SMTP server set up to send the unsubscribe email.");
			return;
		}

		const name = listName(headers, message.from);
		const verdict = authVerdict(
			headers,
			trustedServers(config.imap?.host),
			message.from,
		);
		const warning = verdict?.level === "bad"
			? "⚠ This email failed its sender checks, so unsubscribing may only confirm your address to a spammer. "
			: "";
		refresh(
			() => confirming = {
				text: `${warning}Unsubscribe from ${name}? ${describeUnsubscribe(plan)} y/n`,
				yes: () => runUnsubscribe(plan, name),
			},
		);
	};

	const moveCurrent = async (name: string) => {
		const summary = current();
		const target = findFolder(name);
		if (!summary) {
			return;
		}

		if (!target) {
			say(`No folder named ${name}.`);
			return;
		}

		await moveTo(summary, target, "move");
	};

	const goTo = (name: string) => {
		const target = findFolder(name);
		if (!target) {
			say(
				`No folder named ${name}. Folders: ${folders.map((f) => f.name).join(", ")}`,
			);
			return;
		}

		back();
		clearTimeout(browseTimer);
		focus = "list";
		void loadFolder(folders.indexOf(target)).catch(fail);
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

		const movedTo = await last.moved.catch(() => undefined);
		if (movedTo === undefined) {
			say("That move failed, so there's nothing to undo.");
			return;
		}

		if (!movedTo) {
			say(
				"This server can't say where the message went, so it can't be undone.",
			);
			return;
		}

		const id = await store.move(movedTo, last.from);
		say(
			last.action === "archive"
				? "Unarchived."
				: last.action === "delete"
				? "Restored from Trash."
				: `Moved back to ${last.from.name}.`,
		);
		if (here().path !== last.from.path) {
			return;
		}

		if (!id) {
			await refreshList();
			return;
		}

		const restored = {...last.summary, id};
		refresh(() => {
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
		} else if (name === "Drafts") {
			await loadDrafts();
		}
	};

	let saving = Promise.resolve();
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
		const sent = draft;
		let outgoing: Awaited<ReturnType<typeof buildMessage>>;
		try {
			outgoing = await buildMessage(sent, config.from);
			begin("send", "Sending");
			await deliver(config.smtp, outgoing);
		} catch (error) {
			sending = false;
			end("send");
			say(`Not sent: ${error instanceof Error ? error.message : error}`);
			return;
		}

		back();
		const to = outgoing.recipients.join(", ");
		try {
			await saving;
			await store.save("sent", outgoing.raw, outgoing.messageId);
			if (sent.saved) {
				await store.discard(sent.saved).catch(() => undefined);
				summaries = summaries.filter((summary) => summary.id !== sent.saved);
			}

			await refreshFolders("Sent");
			say(`Sent to ${to}.`);
		} catch (error) {
			say(
				`Sent to ${to}, but filing it failed: ${
					error instanceof Error ? error.message : error
				}`,
			);
		} finally {
			sending = false;
			end("send");
		}
	};

	const save = (close: boolean): Promise<void> => {
		const saved = draft;
		if (!saved) {
			return Promise.resolve();
		}

		if (close) {
			back();
			say("");
		}

		begin("save", "Saving draft");
		const run = saving.then(async () => {
			const outgoing = await buildMessage(saved, config.from);
			const previous = saved.saved;
			saved.saved =
				await store.save("drafts", outgoing.raw, outgoing.messageId) ?? "";
			saved.savedAt = new Date();
			if (draft === saved) {
				pristine = fingerprint(saved);
			}

			if (previous) {
				await store.discard(previous).catch(() => undefined);
			}

			await refreshFolders("Drafts");
			say("Saved to Drafts.");
		});
		saving = run.catch(() => undefined);
		void saving.then(() => end("save"));
		return run.catch((error: unknown) => {
			if (close && view === "list") {
				compose(saved);
			}

			fail(error);
		});
	};

	const draftIsUnchanged = () => !draft || fingerprint(draft) === pristine;

	const commands: Record<string, (arg: string, bang: boolean) => unknown> = {
		q: (_, bang) => {
			if (view === "list") {
				props.onquit();
			} else if (view === "compose" && !bang && !draftIsUnchanged()) {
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
		delete: () => askDelete(),
		unread: () => act("unread"),
		unsubscribe: () => askUnsubscribe(),
		refresh: () => checkMail(),
		folder: (name) => goTo(name),
		from: (arg) => fromCommand(arg),
		help: () => refresh(() => help = true),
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

	const browse = (to: number) => {
		cursor = Math.max(0, Math.min(folders.length - 1, to));
		clearTimeout(browseTimer);
		browseTimer = setTimeout(() => {
			if (cursor !== folder) {
				void loadFolder(cursor).catch(fail);
			}
		}, 250);
	};

	const focusList = () => {
		clearTimeout(browseTimer);
		focus = "list";
		if (cursor !== folder) {
			void loadFolder(cursor).catch(fail);
		}
	};

	const rowAt = (ev: Event) => {
		const row = (ev.target as HTMLElement).closest(".row");
		return row
			? Array.from(row.parentElement!.querySelectorAll(":scope > .row"))
				.indexOf(row)
			: -1;
	};

	const onlistclick = (ev: Event) => {
		const index = rowAt(ev);
		if (index >= 0) {
			refresh(() => {
				focus = "list";
				move(index);
			});
		}
	};

	const onlistmousedown = (ev: Event) => {
		if ((ev as MouseEvent).detail > 1 && rowAt(ev) >= 0) {
			ev.preventDefault();
		}
	};

	const onlistdblclick = (ev: Event) => {
		const index = rowAt(ev);
		if (index >= 0) {
			refresh(() => move(index));
			void open().catch(fail);
		}
	};

	const onfolderclick = (ev: Event) => {
		const item = (ev.target as HTMLElement).closest<HTMLElement>(".item");
		if (item && item.dataset.index) {
			refresh(() => {
				cursor = Number(item.dataset.index);
				focusList();
			});
		}
	};

	const ontitleclick = () => {
		if (view === "message") {
			back();
		} else if (view === "list") {
			refresh(() => {
				if (focus === "folders") {
					focusList();
				} else {
					focus = "folders";
					cursor = folder;
				}
			});
		}
	};

	const runInFolders = (name: string, n: number): boolean => {
		switch (name) {
			case "down":
				browse(cursor + n);
				return true;
			case "up":
				browse(cursor - n);
				return true;
			case "page-down":
			case "bottom":
				browse(folders.length - 1);
				return true;
			case "page-up":
			case "top":
				browse(0);
				return true;
			case "open":
			case "toggle-folders":
				focusList();
				return true;
		}

		return false;
	};

	const run = (name: string, count: number | null) => {
		const n = count ?? 1;
		if (focus === "folders" && runInFolders(name, n)) {
			return;
		}

		if (name === "focus-folders" || name === "toggle-folders") {
			focus = "folders";
			cursor = folder;
			return;
		}

		const list = MOVES.has(name)
			? document.querySelector<HTMLElement>(".list")
			: null;
		if (list) {
			keepInView(list);
		}

		const half = Math.max(1, Math.floor(rows() / 2));
		switch (name) {
			case "down":
				move(selected + n);
				break;
			case "up":
				move(selected - n);
				break;
			case "half-down":
				scrollList(n * half, true);
				break;
			case "half-up":
				scrollList(-n * half, true);
				break;
			case "scroll-down":
			case "scroll-up":
				scrollList(name === "scroll-down" ? n : -n);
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
			case "delete":
				askDelete();
				break;
			case "unsubscribe":
				void askUnsubscribe().catch(fail);
				break;
			case "archive":
			case "unread":
			case "read":
			case "spam":
				void act(name).catch(fail);
				break;
			case "move":
				prompt = {kind: "move", value: ""};
				break;
			case "go-folder":
				prompt = {kind: "go", value: ""};
				break;
			case "go-flagged":
				goTo(folders.some((f) => f.role === "flagged") ? "flagged" : "starred");
				break;
			case "go-inbox":
			case "go-junk":
			case "go-drafts":
			case "go-sent":
			case "go-archive":
				goTo(name.slice(3));
				break;
			case "help":
				help = true;
				break;
			case "undo":
				void undo().catch(fail);
				break;
			case "refresh":
				void checkMail().catch(fail);
				break;
			case "toggle-plain":
				togglePlain();
				notice = plain ? "Emails open as plain text." : "Emails open as HTML.";
				break;
			case "compose":
				compose(emptyDraft());
				break;
			case "reply":
			case "reply-all":
			case "forward":
				void reply(name).catch(fail);
				break;
			case "next-folder":
				void loadFolder(folder + n).catch(fail);
				break;
			case "previous-folder":
				void loadFolder(folder - n).catch(fail);
				break;
			case "search":
				prompt = {kind: "/", value: search && !filter ? search.query : filter};
				break;
			case "command":
				prompt = {kind: ":", value: ""};
				break;
			case "clear":
				if (!filter) {
					endSearch();
				}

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
		if (confirming) {
			ev.preventDefault();
			const {yes} = confirming;
			refresh(() => confirming = null);
			if (key === "y" || key === "<CR>") {
				void yes().catch(fail);
			}

			return;
		}

		if (help) {
			ev.preventDefault();
			if (key === "?" || key === "<Esc>" || key === "q") {
				refresh(() => help = false);
			}

			return;
		}

		if (view !== "list") {
			if (notice) {
				say("");
			}

			if (key === ":" && !isTyping(ev)) {
				ev.preventDefault();
				refresh(() => prompt = {kind: ":", value: ""});
			}

			return;
		}

		if (isTyping(ev)) {
			return;
		}

		reader = focus === "folders" ? folderReader : listReader;
		const command = reader.feed(key);
		if (!command && !reader.buffer) {
			return;
		}

		ev.preventDefault();
		refresh(() => {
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
			refresh(() => {
				prompt = null;
				if (kind === "/") {
					filter = value;
					move(0);
				}
			});
			if (kind === "/" && store.search && value.trim()) {
				void runSearch(value.trim()).catch(fail);
			} else if (kind === "/" && !value.trim()) {
				endSearch();
			}
			if (kind === ":") {
				execute(value);
			} else if (kind === "move") {
				void moveCurrent(value).catch(fail);
			} else if (kind === "go") {
				goTo(value);
			}
		} else if (key === "<Esc>" || (key === "<BS>" && !input.value)) {
			ev.preventDefault();
			refresh(() => {
				if (prompt?.kind === "/") {
					filter = "";
				}

				prompt = null;
			});
		}
	};

	const onpromptinput = (ev: Event) => {
		const value = (ev.target as HTMLInputElement).value;
		refresh(() => {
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
		if (name === "reply" || name === "reply-all" || name === "forward") {
			void reply(name).catch(fail);
		} else if (name === "delete") {
			askDelete();
		} else if (name === "unsubscribe") {
			void askUnsubscribe().catch(fail);
		} else if (name === "archive" || name === "unread" || name === "spam") {
			void act(name).catch(fail);
		} else if (name === "move") {
			refresh(() => prompt = {kind: "move", value: ""});
		} else if (name === "images") {
			toggleImages();
		} else if (name === "help") {
			refresh(() => help = true);
		} else if (name === "next-message" || name === "previous-message") {
			const step = name === "next-message" ? 1 : -1;
			const index = opened ? visible().indexOf(opened.summary) : selected;
			const next = index + step;
			if (next < 0 || next >= visible().length) {
				say(step > 0 ? "No older messages." : "No newer messages.");
				return;
			}

			move(next);
			void open().catch(fail);
		}
	};

	const onresize = () => refresh(() => {
		line = 0;
		move(selected);
	});
	document.addEventListener("keydown", onkeydown);
	window.addEventListener("resize", onresize);
	this.cleanup(() => {
		clearTimeout(blockedTimer);
		clearTimeout(prefetchTimer);
		clearTimeout(openTimer);
		clearTimeout(browseTimer);
		document.removeEventListener("keydown", onkeydown);
		window.removeEventListener("resize", onresize);
	});

	void (async () => {
		folders = await store.folders();
		if (folders.length) {
			await loadFolder(0);
			for (const each of folders) {
				await updateCount(each);
			}

			gatherContacts();
		} else {
			refresh(() => {
				loading = false;
				notice = `No mail in ${store.name}. Press c to write some.`;
			});
		}
	})().catch(fail);

	let side: HTMLElement | null = null;
	const revealCursor = () => {
		const item = view === "list" && focus === "folders" && side
			? side.querySelector(".cursor")
			: null;
		item?.scrollIntoView({block: "nearest"});
	};

	let drawn = new Map<string, string>();
	let drawnList: Summary[] = [];
	let drawnView = view;
	let listScroll = 0;
	for (props of this) {
		if (drawnView === "list" && view !== "list") {
			const element = document.querySelector<HTMLElement>(".list");
			listScroll = element ? element.scrollTop : 0;
		} else if (view === "list" && drawnView !== "list") {
			const scrollTop = listScroll;
			this.after(() => {
				const element = document.querySelector<HTMLElement>(".list");
				if (element) {
					element.scrollTop = scrollTop;
				}
			});
		}

		drawnView = view;
		if (view !== "list") {
			drawn = new Map();
			shown = "";
		}

		const list = visible();
		if (list !== drawnList) {
			drawn = new Map();
			drawnList = list;
		}
		const unread = summaries.filter((summary) => !summary.seen).length;
		this.after(revealCursor);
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
					<span class="account">{addressOf(config.from)}</span>
					<span class="where" onclick={ontitleclick}>
						{view === "compose" && draft
							? `Draft · ${draft.subject || "(no subject)"}`
							: folders[folder] ? folders[folder].name : ""}
					</span>
					{search && (
						<span class="search">
							{`“${search.query}” in ${search.folder.name}`}
						</span>
					)}
					<Activity
						label={loading
							? search ? "Searching" : `Loading ${here()?.name ?? "mail"}`
							: [...busy.values()].at(-1) ?? ""}
					/>
					{(view === "message" && opened ? plainFor(opened) : plain) && (
						<span class="mode">plain text</span>
					)}
					<span class="count">
						{view === "compose" && draft
							? draft.savedAt
								? `saved ${draft.savedAt.toTimeString().slice(0, 5)}`
								: draft.saved ? "saved" : "not saved yet"
							: loading
							? ""
							: search
							? `${summaries.length}${summaries.length >= PAGE ? "+" : ""} found`
							: `${
								folders[folder] ? counts.get(folders[folder].path) ?? unread : unread
							} unread`}
					</span>
				</div>
				<div class="main">
					{view === "list" && focus === "folders" && (
						<div
							class="side"
							onclick={onfolderclick}
							ref={(el: HTMLElement) => side = el}
						>
							{folders.map((f, i) => {
								const classes = ["item"];
								if (i === folder) {
									classes.push("current");
								}

								if (i === cursor) {
									classes.push("cursor");
								}

								const count = counts.get(f.path) ?? 0;
								return (
									<>
										{i > 0 && !f.role && folders[i - 1].role && (
											<div class="heading">Labels</div>
										)}
										<div class={classes.join(" ")} data-index={i}>
											<kbd>{f.role ? folderKeys.get(f.role) ?? "" : ""}</kbd>
											<span class="name">{f.name}</span>
											{count > 0 && <span class="unread">{count}</span>}
										</div>
									</>
								);
							})}
						</div>
					)}
					<div class="view">
						{view === "list" && (
							<>
								<div
									class="list"
									onmousedown={onlistmousedown}
									onclick={onlistclick}
									ondblclick={onlistdblclick}
								>
									{loading && !list.length && (
										<div class="empty">Loading…</div>
									)}
									{!loading && !list.length && (
										<div class="empty">
											{filter
												? `Nothing matches “${filter}”.`
												: search
												? `Nothing found for “${search.query}”.`
												: "No messages."}
										</div>
									)}
									{chunksOf(list).map((rows, n) => {
										const start = n * CHUNK;
										const at = selected - start;
										const shape = rows
											.map((summary, i) =>
												`${summary.id}${summary.seen ? "" : "*"}${summary.draft ? "d" : ""}${
													summary.replyDraft ? "r" : ""
												}${
													i === at ? "<" : ""
												}`,
											)
											.join(" ");
										const key = rows[0].id;
										const same = drawn.get(key) === shape;
										drawn.set(key, shape);
										return (
											<Rows key={key} copy={same} rows={rows} selected={at} />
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
								plainMail={opened.plainMail}
								plain={plainFor(opened)}
								trusted={trustedServers(config.imap?.host)}
								ontoggleplain={toggleShown}
								blocked={blocked.size}
								keys={document}
								onquit={back}
								oncommand={onpagercommand}
								onmailto={(fields: MailtoFields) =>
									compose({...emptyDraft(), ...fields})}
							/>
						)}
						{view === "compose" && draft && (
							<Compose
								draft={draft}
								from={config.from}
								identities={identities}
								window={window}
								keys={document}
								contacts={contacts}
								onsend={() => send().catch(fail)}
								onclose={() =>
									draftIsUnchanged() ? back() : save(true).catch(fail)}
							/>
						)}
					</div>
				</div>
				{view !== "list" &&
					notice &&
					(<div class="prompt notice">{notice}</div>)}
				{confirming && (
					<div class="prompt confirm">{confirming.text}</div>
				)}
				{help && (
					<div class="help">
						<div class="help-title">Keys</div>
						{HELP[view].map((line) => <div>{line}</div>)}
					</div>
				)}
				{prompt && (
					<div class="prompt">
						<span>{PROMPT_LABELS[prompt.kind]}</span>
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

function chunksOf(list: Summary[]): Summary[][] {
	const chunks: Summary[][] = [];
	for (let start = 0; start < list.length; start += CHUNK) {
		chunks.push(list.slice(start, start + CHUNK));
	}

	return chunks;
}

function Rows({rows, selected}: {rows: Summary[]; selected: number}): Element {
	return (
		<>
			{rows.map((summary, i) => (
				<Row key={summary.id} summary={summary} selected={i === selected} />
			))}
		</>
	);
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
			<span class="from">
				<span class="name">{summary.from}</span>
				{summary.replyDraft && <span class="draft">Draft</span>}
			</span>
			<span class="subject">
				{summary.draft && <span class="draft">Draft </span>}
				{summary.subject}
			</span>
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
