import {mkdir, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";

import type {Context, Element} from "@b9g/crank";

import {
	Agenda,
	AGENDA_STYLE,
	type AgendaItem,
	buildAgenda,
	indexEvents,
	isCanceled,
	type RowEvent,
	rowEvent,
} from "./agenda.tsx";
import {
	type Answer,
	ANSWER_WORDS,
	type CalendarEvent,
	parseCalendar,
} from "./calendar.ts";
import {Compose, COMPOSE_STYLE} from "./compose.tsx";
import {type Config, saveState} from "./config.ts";
import {type Contact, rankContacts} from "./contacts.ts";
import {
	CALENDAR_BINDINGS,
	FOLDER_BINDINGS,
	isTyping,
	keyName,
	KeyReader,
	MAILBOX_BINDINGS,
} from "./keys.ts";
import type {MailtoFields} from "./links.ts";
import {type Message, readMessage} from "./message.ts";
import {
	addressOf,
	buildAnswer,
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
import type {Folder, Role, Store, Summary} from "./store.ts";
import {lineHeight} from "./units.ts";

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
	.row .date { width: 11ch; flex: none; margin-left: 2ch; text-align: right; color: #8a8a8a; }
	.row .date.upcoming { color: #5fafd7; }
	.row .date.canceled { color: #6c6c6c; text-decoration: line-through; }
	.row .date .mark { margin-left: 1ch; }
	.row .date .mark.yes { color: #87d787; }
	.row .date .mark.no { color: #ff5f5f; }
	.row .date .mark.maybe { color: #ffd75f; }
	.row .date .mark.ask { color: #ffaf00; }
	.row.selected .date.upcoming { color: #005f87; }
	.row.selected .date .mark.yes { color: #008700; }
	.row.selected .date .mark.ask { color: #af5f00; }
	.row.selected .flag { color: #af5f00; }
	.row.selected .date { color: #444444; }
	.row .from { width: 22ch; overflow: hidden; text-overflow: ellipsis; margin-right: 2ch; }
	.row .draft { color: #ff5f5f; }
	.row.selected .draft { color: #af0000; }
	.row .subject { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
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
	${AGENDA_STYLE}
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
		"h g  folders   l Enter o  open",
		"In folders: j k  choose   l Enter g Esc  back to the list",
		"  i  inbox   s  starred   d  drafts   t  sent   a  all mail   !  spam",
		"  /  go to a folder by name",
		"c  compose",
		"r  reply   a  reply all   f  forward",
		"e  archive   #  delete   !  spam   v  move to",
		"U  mark unread   I  mark read   z  undo   R  check for new mail",
		"/  filter, then Enter to search the server   Esc  back to the folder",
		":  command   q  quit   ?  close this",
	],
	message: [
		"j k  scroll            n p  next, previous message",
		"Space PageDown  page   Ctrl+D Ctrl+U  half page   Ctrl+E Ctrl+Y  line",
		"Tab  next link   Enter  open it",
		"/  find   n N  next, previous match   Esc  stop finding",
		"t  switch between HTML and plain text (remembered)",
		"A  attachments: j k choose, o open, s save to Downloads, Esc back",
		"iy in im  answer an invitation yes, no, maybe   ic  add it to your calendar",
		"r  reply   a  reply all   f  forward",
		"e  archive   #  delete   !  spam   v  move to   U  mark unread",
		"l  the calendar beside it: j k  choose an event (its invitation shows here)",
		"  iy in im  answer   h Enter  back to the message   Esc  close it",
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
	fromAgenda?: boolean;
	id: string;
	summary: Summary;
	message: Message;
	mail: Document;
	plainMail: Document | null;
	blocked: number;
}

export interface AppProps {
	store: Store;
	config: Config;
	window: ParserWindow & Window;
	document: Document;
	onquit(): unknown;
}

const CHUNK = 64;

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
	const listReader = new KeyReader({
		...MAILBOX_BINDINGS,
		...config.bindings.mailbox,
	});
	const folderReader = new KeyReader({
		...FOLDER_BINDINGS,
		...config.bindings.folders,
	});
	let reader = listReader;
	const folderKeys = new Map<string, string>();
	for (const [key, name] of Object.entries({
		...FOLDER_BINDINGS,
		...config.bindings.folders,
	})) {
		if (key.length === 1 && name.startsWith("go-") && name !== "go-folder") {
			folderKeys.set(name.slice(3), key);
		}
	}
	let folders: Folder[] = [];
	let folder = 0;
	let summaries: Summary[] = [];
	let selected = 0;
	let filter = "";
	let prompt = null as Prompt | null;
	let help = false;
	let notice = "";
	let view = "list" as View;
	let opened = null as Opened | null;
	let draft = null as Draft | null;
	let loading = true;
	let focus = "list" as "folders" | "list" | "calendar";
	const now = () => new Date(Date.now() + (config.offset ?? 0));
	const me = addressOf(config.from);
	const calendarReader = new KeyReader({...CALENDAR_BINDINGS});
	let agenda = null as AgendaItem[] | null;
	let agendaError = "";
	let agendaCursor = 0;
	let agendaLoading = false;
	let calendarOpen = false;
	let eventsById = new Map<string, AgendaItem>();
	const rekey = (old: string, next: string) => {
		if (old === next) {
			return;
		}

		const item = eventsById.get(old);
		if (item) {
			eventsById.delete(old);
			eventsById.set(next, item);
		}

		for (const each of [...eventsById.values(), ...agenda ?? []]) {
			if (each.mail.id === old) {
				each.mail = {...each.mail, id: next};
			}
		}
	};

	const answers = new Map<string, Answer>();
	let cursor = 0;
	const counts = new Map<string, number>();
	let browseTimer: ReturnType<typeof setTimeout> | undefined;
	let search = null as {query: string; folder: Folder} | null;
	const here = () => search ? search.folder : folders[folder];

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
	let reloadEvents = () => {};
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
	const fail = (error: unknown) =>
		say(error instanceof Error ? error.message : String(error));

	let plain = config.plain ?? false;
	const togglePlain = () => {
		refresh(() => plain = !plain);
		if (config.statePath) {
			void saveState(config.statePath, {plain}).catch(fail);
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
	};

	let checking = false;
	const checkMail = async () => {
		const where = folders[folder];
		if (!where || search || checking) {
			return;
		}

		checking = true;
		say("Checking for new mail…");
		try {
			const before = new Set(summaries.map((summary) => summary.id));
			await store.sync?.(where, limit);
			await refreshList();
			reloadEvents();
			const fresh = summaries.filter((summary) => !before.has(summary.id));
			say(
				fresh.length === 0
					? "No new mail."
					: `${fresh.length} new ${fresh.length === 1 ? "email" : "emails"}.`,
			);
		} finally {
			checking = false;
		}
	};

	loadMore = () => {
		fetching = true;
		limit += PAGE;
		void refreshList().catch(fail).finally(() => fetching = false);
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

	const readSummary = async (summary: Summary): Promise<Opened> => {
		const id = summary.id;
		const message = await readMessage(await source(id));
		if (!summary.seen) {
			summary.seen = true;
			const where = here();
			void store.setSeen(id, true).then((next) => {
				rekey(summary.id, next);
				summary.id = next;
				return updateCount(where);
			}).catch(fail);
		}

		const {document: mail, blocked} = prepare(window, message.html, {
			remote: config.remote,
		});
		const plainMail = preparePlain(window, message);
		return {id, summary, message, mail, plainMail, blocked: blocked.length};
	};

	const readSelected = async (): Promise<Opened | null> => {
		const summary = visible()[selected];
		return summary ? readSummary(summary) : null;
	};

	let contacts = null as Contact[] | null;
	let gathering = false;
	const gatherContacts = () => {
		if (contacts || gathering || !store.sightings) {
			return;
		}

		gathering = true;
		store.sightings().then((sightings) => refresh(
			() =>
			contacts = rankContacts(sightings, [addressOf(config.from)]),
		), () => gathering = false);
	};

	const compose = (next: Draft) => {
		gatherContacts();
		refresh(() => {
			draft = next;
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
		openTimer = setTimeout(() => say("Opening…"), 200);
		const next = await readSelected().finally(() => clearTimeout(openTimer));
		if (next) {
			refresh(() => {
				opened = next;
				view = "message";
				notice = "";
			});
		}
	};

	const reply = async (kind: "reply" | "reply-all" | "forward" = "reply") => {
		const source = view === "message" ? opened : await readSelected();
		if (!source) {
			return;
		}

		compose(
			kind === "forward"
				? forwardDraft(source.message)
				: kind === "reply-all"
				? replyAllDraft(source.message, config.from)
				: replyDraft(source.message),
		);
	};

	const answerInvite = async (
		event: CalendarEvent,
		answer: Answer,
	): Promise<string> => {
		if (!config.smtp) {
			throw new Error("No SMTP server set up.");
		}

		const outgoing = await buildAnswer(event, answer, config.from);
		await deliver(config.smtp, outgoing);
		answers.set(event.uid, answer);
		const who = event.organizer?.name || event.organizer?.address || "";
		return `Told ${who} you said ${ANSWER_WORDS[answer].said}.`;
	};

	const writeEvent =
		async (event: CalendarEvent, text: string): Promise<URL> => {
			const directory = join(tmpdir(), "riposte-events");
			await mkdir(directory, {recursive: true, mode: 0o700});
			const name = (event.uid || String(Date.now())).replace(/[^\w.-]/g, "_");
			const path = join(directory, `${name.slice(0, 80)}.ics`);
			await writeFile(path, text, {mode: 0o600});
			return pathToFileURL(path);
		};

	const followOpened = () => {
		const item = opened ? eventsById.get(opened.summary.id) : undefined;
		const index = item && agenda
			? agenda.findIndex((each) => each.key === item.key)
			: -1;
		if (index >= 0) {
			agendaCursor = index;
		}
	};

	const loadAgenda = () => {
		if (agendaLoading) {
			return;
		}

		if (!store.events) {
			agendaError = "This mailbox can't look for invitations.";
			return;
		}

		agendaLoading = true;
		store.events().then((mails) => refresh(() => {
			eventsById = indexEvents(mails);
			agenda = buildAgenda(mails, now());
			if (focus !== "calendar") {
				followOpened();
			}
			agendaError = "";
			agendaCursor = Math.min(agendaCursor, Math.max(0, agenda.length - 1));
		}), (error: unknown) => refresh(() => {
			agendaError = error instanceof Error ? error.message : String(error);
		})).finally(() => agendaLoading = false);
	};

	reloadEvents = loadAgenda;

	const openAgendaItem = async (index: number) => {
		const item = agenda ? agenda[index] : undefined;
		if (!item) {
			return;
		}

		agendaCursor = index;
		clearTimeout(openTimer);
		openTimer = setTimeout(() => say("Opening…"), 200);
		const next = await readSummary({
			id: item.mail.id,
			from: item.mail.from.replace(/\s*<[^>]*>$/, ""),
			subject: item.mail.subject,
			date: item.mail.date,
			seen: true,
		}).finally(() => clearTimeout(openTimer));
		refresh(() => {
			opened = {...next, fromAgenda: true};
			view = "message";
			notice = "";
		});
	};

	let followTimer: ReturnType<typeof setTimeout> | undefined;
	const followAgenda = () => {
		clearTimeout(followTimer);
		followTimer = setTimeout(() => {
			void openAgendaItem(agendaCursor).catch(fail);
		}, 120);
	};

	const answerAgendaItem = (answer: Answer) => {
		const item = agenda ? agenda[agendaCursor] : undefined;
		if (!item) {
			return;
		}

		if (item.event.method !== "REQUEST" || isCanceled(item.event)) {
			say("That isn't an invitation you can answer.");
			return;
		}

		say(`Saying ${ANSWER_WORDS[answer].said}…`);
		answerInvite(item.event, answer).then(
			(text) => refresh(() => {
				answers.set(item.key, answer);
				notice = text;
			}),
			(error: unknown) =>
				say(`Not sent: ${error instanceof Error ? error.message : error}`),
		);
	};

	const answerFor = (message: Message): Answer | null => {
		const event = message.calendar ? parseCalendar(message.calendar) : null;
		return event ? answers.get(event.uid) ?? null : null;
	};

	const agendaIndex = (ev: Event) => {
		const item =
			(ev.target as HTMLElement).closest<HTMLElement>(".agenda .item");
		return item && item.dataset.index ? Number(item.dataset.index) : -1;
	};

	const onagendaclick = (ev: Event) => {
		const index = agendaIndex(ev);
		if (index >= 0) {
			refresh(() => {
				focus = "calendar";
				agendaCursor = index;
			});
		}
	};

	const onagendadblclick = (ev: Event) => {
		const index = agendaIndex(ev);
		if (index >= 0) {
			void openAgendaItem(index).catch(fail);
		}
	};

	const runInCalendar = (name: string, count: number | null): boolean => {
		const last = agenda ? agenda.length - 1 : 0;
		const n = count ?? 1;
		switch (name) {
			case "down":
				agendaCursor = Math.min(last, agendaCursor + n);
				followAgenda();
				return true;
			case "up":
				agendaCursor = Math.max(0, agendaCursor - n);
				followAgenda();
				return true;
			case "top":
				agendaCursor = 0;
				followAgenda();
				return true;
			case "bottom":
				agendaCursor = Math.max(0, last);
				followAgenda();
				return true;
			case "focus-message":
				focus = "list";
				return true;
			case "close-calendar":
				focus = "list";
				calendarOpen = false;
				return true;
			case "invite-yes":
				answerAgendaItem("ACCEPTED");
				return true;
			case "invite-no":
				answerAgendaItem("DECLINED");
				return true;
			case "invite-maybe":
				answerAgendaItem("TENTATIVE");
				return true;
			case "refresh":
				loadAgenda();
				return true;
		}

		return false;
	};

	const back = () => {
		refresh(() => {
			if (opened?.fromAgenda) {
				const index = visible().findIndex(
					(summary) => summary.id === opened!.summary.id,
				);
				if (index >= 0) {
					move(index);
				}
			}

			calendarOpen = false;
			if (focus === "calendar") {
				focus = "list";
			}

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

	const act =
		async (action: "archive" | "delete" | "unread" | "read" | "spam") => {
			const summary = current();
			if (!summary) {
				return;
			}

			if (action === "unread" || action === "read") {
				const seen = action === "read";
				undos.push({kind: "seen", summary, seen: summary.seen});
				summary.seen = seen;
				const next = await store.setSeen(summary.id, seen);
				rekey(summary.id, next);
				summary.id = next;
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
			await moveTo(
				summary,
				folders.find((f) => f.role === role) ?? role,
				action,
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
			const next = await store.setSeen(last.summary.id, last.seen);
			rekey(last.summary.id, next);
			last.summary.id = next;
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
			say(`Sending to ${outgoing.recipients.join(", ")}…`);
			await deliver(config.smtp, outgoing);
		} catch (error) {
			sending = false;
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
		}
	};

	const save = (close: boolean): Promise<void> => {
		const saved = draft;
		if (!saved) {
			return Promise.resolve();
		}

		if (close) {
			back();
			say("Saving the draft…");
		}

		const run = saving.then(async () => {
			const outgoing = await buildMessage(saved, config.from);
			const previous = saved.saved;
			saved.saved =
				await store.save("drafts", outgoing.raw, outgoing.messageId) ?? "";
			saved.savedAt = new Date();
			if (previous) {
				await store.discard(previous).catch(() => undefined);
			}

			await refreshFolders("Drafts");
			say("Saved to Drafts.");
		});
		saving = run.catch(() => undefined);
		return run.catch((error: unknown) => {
			if (close && view === "list") {
				compose(saved);
			}

			fail(error);
		});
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
		refresh: () => checkMail(),
		folder: (name) => goTo(name),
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
			case "archive":
			case "delete":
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
		if (help) {
			ev.preventDefault();
			if (key === "?" || key === "<Esc>" || key === "q") {
				refresh(() => help = false);
			}

			return;
		}

		if (view === "message" && calendarOpen && focus === "calendar") {
			if (isTyping(ev)) {
				return;
			}

			const command = calendarReader.feed(key);
			if (!command && !calendarReader.buffer) {
				return;
			}

			ev.preventDefault();
			refresh(() => {
				notice = "";
				if (!command) {
					return;
				}

				if (!runInCalendar(command.name, command.count)) {
					run(command.name, command.count);
				}
			});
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
		} else if (
			name === "archive" ||
			name === "delete" ||
			name === "unread" ||
			name === "spam"
		) {
			void act(name).catch(fail);
		} else if (name === "move") {
			refresh(() => prompt = {kind: "move", value: ""});
		} else if (name === "help") {
			refresh(() => help = true);
		} else if (name === "calendar") {
			refresh(() => {
				calendarOpen = true;
				focus = "calendar";
				followOpened();
				if (!agenda) {
					loadAgenda();
				}
			});
		} else if (
			opened?.fromAgenda &&
			(name === "next-message" || name === "previous-message")
		) {
			const next = agendaCursor + (name === "next-message" ? 1 : -1);
			if (!agenda || next < 0 || next >= agenda.length) {
				say(next < 0 ? "No earlier events." : "No later events.");
				return;
			}

			void openAgendaItem(next).catch(fail);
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
		clearTimeout(prefetchTimer);
		clearTimeout(openTimer);
		clearTimeout(browseTimer);
		clearTimeout(followTimer);
		document.removeEventListener("keydown", onkeydown);
		window.removeEventListener("resize", onresize);
	});

	void (async () => {
		folders = await store.folders();
		if (folders.length) {
			await loadFolder(0);
			loadAgenda();
			for (const each of folders) {
				await updateCount(each);
			}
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
		const today = now();
		const eventOf = (summary: Summary) => {
			const own = eventsById.get(summary.id);
			const item = own && agenda
				? agenda.find((each) => each.key === own.key) ?? own
				: own;
			return item ? rowEvent(item, today, me, answers) : null;
		};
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
					{plain && <span class="mode">plain text</span>}
					<span class="count">
						{view === "compose" && draft
							? draft.savedAt
								? `saved ${draft.savedAt.toTimeString().slice(0, 5)}`
								: "not saved yet"
							: loading
							? search ? "searching…" : "loading…"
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
													i === at ? "<" : ""
												}${eventLabel(eventOf(summary))}`,
											)
											.join(" ");
										const key = rows[0].id;
										const same = drawn.get(key) === shape;
										drawn.set(key, shape);
										return (
											<Rows
												key={key}
												copy={same}
												rows={rows}
												selected={at}
												now={today}
												eventOf={eventOf}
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
								plainMail={opened.plainMail}
								plain={plain}
								ontoggleplain={togglePlain}
								blocked={opened.blocked}
								bindings={config.bindings.message}
								keys={document}
								onquit={back}
								oncommand={onpagercommand}
								onmailto={(fields: MailtoFields) =>
									compose({...emptyDraft(), ...fields})}
								me={addressOf(config.from)}
								onanswer={answerInvite}
								oncalendar={writeEvent}
								answered={answerFor(opened.message)}
								now={now()}
							/>
						)}
						{view === "compose" && draft && (
							<Compose
								draft={draft}
								from={config.from}
								window={window}
								keys={document}
								contacts={contacts}
								onsend={() => send().catch(fail)}
								onclose={() => draftIsEmpty() ? back() : save(true).catch(fail)}
							/>
						)}
					</div>
					{view === "message" && calendarOpen && (
						<div onclick={onagendaclick} ondblclick={onagendadblclick}>
							<Agenda
								items={agenda}
								cursor={agendaCursor}
								focused={focus === "calendar"}
								linked={opened ? eventsById.get(opened.summary.id)?.key : null}
								me={me}
								answers={answers}
								now={now()}
								error={agendaError}
							/>
						</div>
					)}
				</div>
				{view !== "list" &&
					notice &&
					(<div class="prompt notice">{notice}</div>)}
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

interface RowsProps {
	rows: Summary[];
	selected: number;
	now: Date;
	eventOf(summary: Summary): RowEvent | null;
}

function Rows({rows, selected, now, eventOf}: RowsProps): Element {
	return (
		<>
			{rows.map((summary, i) => (
				<Row
					key={summary.id}
					summary={summary}
					selected={i === selected}
					now={now}
					event={eventOf(summary)}
				/>
			))}
		</>
	);
}

function eventLabel(event: RowEvent | null): string {
	return event ? ` ${event.text}${event.mark}${event.canceled ? "x" : ""}` : "";
}

interface RowProps {
	summary: Summary;
	selected: boolean;
	now: Date;
	event: RowEvent | null;
}

function Row({summary, selected, now, event}: RowProps): Element {
	const classes = ["row"];
	if (!summary.seen) {
		classes.push("unread");
	}

	if (selected) {
		classes.push("selected");
	}

	const dateClass = !event
		? "date"
		: event.canceled ? "date upcoming canceled" : "date upcoming";
	return (
		<div class={classes.join(" ")}>
			<span class="flag">{summary.seen ? "" : "●"}</span>
			<span class="from">{summary.from}</span>
			<span class="subject">
				{summary.draft && <span class="draft">Draft </span>}
				{summary.subject}
			</span>
			<span class={dateClass}>
				{event ? event.text : formatDate(summary.date, now)}
				{event && event.mark && (
					<span class={event.markClass}>{event.mark}</span>
				)}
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
