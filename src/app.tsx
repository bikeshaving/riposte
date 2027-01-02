import type {Children, Context, Element} from "@b9g/crank";

import {
	Activity,
	ACTIVITY_STYLE,
	Countdown,
	Glow,
	Leaving,
} from "./activity.tsx";
import {openAttachment} from "./attachments.ts";
import {type ClipboardOptions, copyOnInterrupt} from "./clipboard.ts";
import {styleFromColumn, WIDE} from "./column.ts";
import {Compose, COMPOSE_STYLE, writtenPart} from "./compose.tsx";
import {
	type AccountConfig,
	accountId,
	type Config,
	deleteSecret,
	passwordCommand,
	saveState,
	storeSecret,
} from "./config.ts";
import {
	bindingsFor,
	type HelpGroup,
	helpGroups,
	isTyping,
	keyName,
	type KeyOverrides,
	KeyReader,
	keysFor,
	markKeys,
	showKey,
	showKeys,
} from "./keys.tsx";
import {
	describeUnsubscribe,
	findUnsubscribe,
	gmailURLFromMessage,
	listName,
	type MailtoFields,
	openExternal,
	postUnsubscribe,
	type Unsubscribe,
	unsubscribeDraft,
} from "./links.ts";
import {
	isTextOnly,
	type MailLoads,
	type Message,
	readMessage,
} from "./message.ts";
import {Pager, PAGER_STYLE, Skeleton} from "./pager.tsx";
import {
	addAddressBook,
	type Contact,
	listIdentities,
	pickIdentity,
	rankContacts,
	readAddressBook,
} from "./people.ts";
import {highlight, isEmpty, matches, parseQuery, queryTerms} from "./query.ts";
import {
	lineHeight,
	type ParserWindow,
	prepare,
	prepareMail,
	preparePlain,
} from "./render.tsx";
import {
	buildMessage,
	checkSMTP,
	createOutbox,
	deliver,
	type Draft,
	draftFrom,
	emptyDraft,
	forwardDraft,
	newMessageId,
	parseAddress,
	replyAllDraft,
	replyDraft,
	type SMTPConfig,
	type Waiting,
} from "./sending.ts";
import {Settings, SETTINGS_STYLE} from "./settings.tsx";
import {
	buildThreads,
	createDraftBook,
	type Folder,
	messageKey,
	type Role,
	type Sighting,
	type Store,
	type Summary,
	type Thread,
} from "./store.ts";
import {onStrayError} from "./stray.ts";
import {markdownFromHTML} from "./tomarkdown.ts";
import {authVerdict, trustedServers} from "./trust.ts";

type Undo =
	{kind: "group"; entries: Undo[]} |
	{kind: "send"; id: string} |
	{kind: "discard"; draft: Draft} |
	{kind: "seen"; summary: Summary; seen: boolean} |
	{kind: "starred"; summary: Summary; starred: boolean} |
	{
		kind: "move";
		action: "archive" | "delete" | "spam" | "move";
		moved: Promise<string | null>;
		from: Folder;
		to?: Folder;
		summary: Summary;

		/** Where the row was in the list, so undo puts it back there. */
		index: number;
	};

const PAGE = 200;

/** Wide enough to keep the folders beside the list instead of over it. */
export const DOCKED = "(min-width: 110ch)";

/** The folder pane's width, its border included. */
const SIDE_WIDTH = 22;
const MOVES = new Set([
	"down",
	"up",
	"half-down",
	"half-up",
	"page-down",
	"page-up",
]);

/** The help screen, which the reader for one email file shows too. */
export const HELP_STYLE = `
	.help-frame {
		position: fixed;
		left: 0;
		right: 0;
		top: 1lh;
		bottom: 1lh;
		display: flex;
		flex-direction: column;
		justify-content: flex-end;
	}
	.help {
		min-height: 0;
		overflow: auto;
		padding: 0 1ch;
		border: 1px solid #318798;
		background-color: #1c1c1c;
		color: #d0d0d0;
	}
	.help-title { color: #ffaf00; font-weight: bold; }
	.help-hint { margin-left: 2ch; color: #6c6c6c; font-weight: normal; white-space: pre; }
	.help-group { display: flex; }
	.help-heading { width: 9ch; flex: none; color: #6c6c6c; }
	.help-grid {
		flex: 1;
		min-width: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(33ch, 1fr));
	}
	.help-entry { display: flex; white-space: nowrap; }
	${styleFromColumn(null, ".help")}
	.help-keys { width: 11ch; flex: none; }
	.help-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; color: #bcbcbc; }
`;

export const APP_STYLE = `
	html, body { height: 100%; caret-shape: bar; caret-color: #ffd75f; }
	.app { display: flex; flex-direction: column; height: 100%; }
	.titlebar { display: flex; background-color: #318798; color: #ffffff; padding: 0 1ch; }
	.titlebar .name { font-weight: bold; margin-right: 2ch; }
	.titlebar .account { color: #c4e7ee; margin-right: 2ch; white-space: nowrap; }
	.titlebar .where { flex: 0 1 auto; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.titlebar .search { flex: 0 1 auto; min-width: 0; margin-left: 2ch; color: #ffd75f; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.titlebar .mode { margin-left: auto; padding-left: 2ch; color: #ffd75f; white-space: nowrap; }
	.titlebar .mode + .count { margin-left: 0; }
	.titlebar .count { margin-left: auto; padding-left: 2ch; white-space: nowrap; }
	.main { position: relative; display: flex; flex: 1; min-height: 0; }
	.main.hidden { display: none; }
	.settings-page { display: flex; flex-direction: column; flex: 1; min-height: 0; }
	.side {
		position: absolute;
		top: 0;
		bottom: 0;
		left: 0;
		z-index: 1;
		width: ${SIDE_WIDTH}ch;
		overflow: auto;
		border-right: 1px solid #444444;
		background-color: Canvas;
	}
	.side.docked { position: static; z-index: auto; flex: none; }
	.side .item { display: flex; padding: 0 1ch; white-space: nowrap; color: #bcbcbc; }
	.side .item .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
	.side .item kbd { width: 2ch; flex: none; color: #6dc5d5; }
	.side .item .unread { margin-left: 1ch; color: #ffaf00; }
	.side .item.current { color: #ffffff; font-weight: bold; }
	.side .item.cursor { background-color: #303030; color: #ffffff; }
	.side .heading { padding: 0 1ch; color: #6c6c6c; }
	/* Over the folder pane when it opens over the list, as the status bar is. */
	.view > .dock { position: relative; z-index: 1; background-color: Canvas; }
	.view { position: relative; overflow: hidden; display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 0; }
	.list { flex: 1; min-height: 0; overflow: auto; outline: none; }
	.row { display: flex; padding: 0 1ch; white-space: nowrap; }
	.row.unread { font-weight: bold; }
	.row.selected { background-color: #d0d0d0; color: #000000; }
	.row .flag { width: 2ch; color: #ffaf00; }
	.row .date { display: block; flex: none; width: 8ch; margin-left: 2ch; text-align: right; color: #8a8a8a; }
	.row.selected .flag { color: #af5f00; }
	.row.starred .flag { color: #ffd75f; }
	.row.starred.selected .flag { color: #875f00; }
	.row.picked { background-color: #1f3d44; }
	.row.picked .flag { color: #6dc5d5; }
	.row.picked.selected { background-color: #a9d6de; }
	.row.picked.selected .flag { color: #005f6b; }
	.row.selected .date { color: #444444; }
	.row .from { width: 22ch; display: flex; margin-right: 2ch; }
	@media (max-width: 80ch) { .row .from { width: 14ch; } }
	.row .from .name { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
	.row .from .draft { flex: none; margin-left: 1ch; }
	.row .from .count { flex: none; margin-left: 1ch; color: #8a8a8a; }
	.row.selected .from .count { color: #444444; }
	.row .draft { color: #ff5f5f; }
	.row.selected .draft { color: #af0000; }
	.row .subject { flex: 1; overflow: hidden; text-overflow: ellipsis; }
	.row .match { background-color: #5f5f00; color: #ffffd7; }
	.row.selected .match { background-color: #5f5f00; color: #ffffd7; }
	.row .where { color: #8a8a8a; margin-right: 1ch; }
	.day { display: flex; padding: 0 1ch; white-space: nowrap; color: #5f5f5f; }
	.day .label { flex: none; }
	.day .rule { flex: 1; min-width: 0; margin-left: 1ch; overflow: hidden; }
	.row.selected .where { color: #444444; }
	.empty { padding: 1lh 2ch; color: #808080; }
	.list-status { display: flex; flex: none; background-color: #262626; color: #9e9e9e; padding: 0 1ch; white-space: nowrap; overflow: hidden; }
	.list-status .notice { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
	.list-status .spacer { flex: 1; }
	.list-status .pending { color: #ffd700; margin-right: 2ch; }
	${styleFromColumn(".titlebar, .list-status", ".row, .day")}
	${styleFromColumn(".titlebar.docked", null, SIDE_WIDTH)}
	@media ${WIDE} { .row .from { width: 30ch; } }
	.notice { color: #ffaf00; }
${HELP_STYLE}

	.prompt.confirm { background-color: #318798; color: #ffffff; }
	.prompt {
		position: fixed;
		z-index: 2;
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
	${SETTINGS_STYLE}
`;

type View = "list" | "opening" | "message";

interface Prompt {
	kind: ":" | "/" | "move" | "go" | "password";
	value: string;
	sender?: {address: string; smtp: SMTPConfig};
}

const UNDOES = markKeys(" `u` undoes.");
const YES_NO = markKeys("`y`/`n`");

const PROMPT_LABELS: Record<Prompt["kind"], string> = {
	":": ":",
	"/": "/",
	move: "Move to: ",
	go: "Go to: ",
	password: "Password: ",
};

export interface Help {
	groups: HelpGroup[];
}

/** The help screen, from the keys as they are now. */
export function helpFor(
	view: "list" | "message" | "compose",
	overrides: KeyOverrides = {},
	accounts = 1,
): Help {
	const first = (context: "mailbox" | "folders", action: string) =>
		keysFor(context, action, overrides).slice(0, 1).map(showKey);
	if (view === "compose") {
		return {
			groups: [
				{
					title: "Sending",
					entries: [
						{keys: ["Ctrl+G"], label: "send"},
						{keys: ["Ctrl+Enter"], label: "send"},
						{keys: ["u"], label: "take back a send"},
						{keys: ["Ctrl+S"], label: "save, keep writing"},
						{keys: ["Esc"], label: "done, keep the draft"},
						{keys: ["Ctrl+P"], label: "preview, and back"},
					],
				},
				{
					title: "Editing",
					entries: [
						{keys: ["Ctrl+Z"], label: "undo"},
						{keys: ["Ctrl+Y"], label: "redo"},
						{keys: ["Ctrl+O"], label: "show, fold the quote"},
						{keys: ["Ctrl+W"], label: "to the other pane"},
					],
				},
				{
					title: "Fields",
					entries: [
						{keys: ["Tab"], label: "next field"},
						{keys: ["Shift+Tab"], label: "to the recipients"},
						{keys: ["Ctrl+B"], label: "add a Bcc row"},
						{keys: ["Ctrl+T"], label: "attach a file"},
					],
				},
				{
					title: "To, Cc",
					entries: [
						{keys: ["Ctrl+N"], label: "next suggestion"},
						{keys: ["Ctrl+P"], label: "previous suggestion"},
						{keys: ["Tab", "Enter"], label: "take the suggestion"},
						{keys: ["Backspace"], label: "select, then remove"},
					],
				},
			],
		};
	}

	if (view === "list") {
		const skip = Array.from({length: 9}, (_, i) => `account-${i + 1}`);
		const switching = accounts > 1
			? [
				{
					keys: [
						...first("mailbox", "account-1"),
						...first("mailbox", "account-2"),
					],
					label: "go to each account",
				},
			]
			: [];
		return {
			groups: [
				...helpGroups("mailbox", overrides, skip),
				{
					title: "Folders",
					entries: [
						{keys: first("folders", "open"), label: "open the folder"},
						{
							keys: first("folders", "toggle-folders"),
							label: "back to the list",
						},
					],
				},
				{
					title: "Also",
					entries: [
						...switching,
						{keys: [":settings"], label: "keys and preferences"},
						{keys: [":account"], label: "add or open accounts"},
						{keys: [":signature"], label: "write your signature"},
						{keys: ["Ctrl+C"], label: "copy, cancel send; twice quits"},
					],
				},
			],
		};
	}

	return {
		groups: [
			...helpGroups("reader", overrides),
			{
				title: "Also",
				entries: [
					{keys: ["Ctrl+W"], label: "to your reply draft"},
					{keys: ["Tab"], label: "links, images, quotes"},
					{keys: ["Enter"], label: "open the focused one"},
					{keys: ["o"], label: "picture in a link"},
					{keys: ["n", "N"], label: "next, previous match"},
					{keys: ["Ctrl+C"], label: "copy, cancel send; twice quits"},
				],
			},
			{
				title: "Attached",
				entries: [
					{keys: ["j", "k"], label: "choose"},
					{keys: ["o", "Enter"], label: "open"},
					{keys: ["s"], label: "save to Downloads"},
				],
			},
			{
				title: "Draft",
				entries: [
					{keys: ["Enter", "r"], label: "continue your reply"},
					{keys: ["d"], label: "delete your reply"},
				],
			},
		],
	};
}

/** The help screen, in aligned columns that follow the terminal's width. */
export function HelpView({help}: {help: Help}): Element {
	return (
		<div class="help-frame">
			<div class="help">
				<div class="help-title">
					<span>Keys</span>
					<span class="help-hint">
						{showKeys(markKeys("`j` `k` scroll   `?` or `Esc` closes"))}
					</span>
				</div>
				{help.groups.map((group) => (
					<div class="help-group">
						<span class="help-heading">{group.title}</span>
						<div class="help-grid">
							{group.entries.map((entry) => (
								<div class="help-entry">
									<span class="help-keys">
										{entry.keys.map((key, i) => (
											<>
												{i > 0 && " "}
												<kbd>{key}</kbd>
											</>
										))}
									</span>
									<span class="help-label">{entry.label}</span>
								</div>
							))}
						</div>
					</div>
				))}
			</div>
		</div>
	);
}

interface Shown {
	id: string;
	summary: Summary;
	message: Message;
	mail: Document;
	plainMail(): Document | null;
	images?: boolean;
	allowed?: boolean;
	plain?: boolean;
}

interface ThreadEmail {
	summary: Summary;
	shown: Shown | null;
	open: boolean;
}

interface Opened extends Shown {
	row: Summary;
	thread: Thread;
	emails: ThreadEmail[];
	active: number;
	reveal: number;
}

/** The accounts riposte knows, and switching between them. */
export interface AccountControl {
	list(): AccountConfig[];

	/** The open account's accountId. */
	current(): string;
	switchTo(id: string): Promise<void>;
	add(): Promise<void>;
	remove(id: string): Promise<void>;
}

export interface AppProps {
	store: Store;
	config: Config;
	accounts?: AccountControl;
	window: ParserWindow & Window;
	clipboard?: Partial<ClipboardOptions>;
	sending?: Partial<SenderSteps>;
	document: Document;
	onshown?(loads: MailLoads): unknown;

	/** Opens a web page or a file outside riposte. */
	open?(url: URL): unknown;
	onquit(): unknown;
	beforequit?(flush: () => Promise<void>): unknown;
}

export interface SenderSteps {
	check(smtp: SMTPConfig, secret: string): Promise<unknown>;
	storeSecret(account: string, secret: string): Promise<unknown>;
	deleteSecret(account: string): Promise<unknown>;
}

const CHUNK = 64;

/** Rows for a sent email's sliding copy when there was no dock to measure. */
const LEAVING_ROWS = 10;

/** A second Ctrl+C this soon after the first quits, whatever the first did. */
const TWICE_MS = 1000;

function fingerprint(draft: Draft): string {
	return JSON.stringify([
		draft.to.trim(),
		draft.cc.trim(),
		(draft.bcc ?? "").trim(),
		draft.subject.trim(),
		draft.body.trim(),
		draft.from ?? "",
		(draft.attachments ?? []).map((file) => [file.filename, file.size]),
	]);
}

function originalMarkdown(window: ParserWindow, message: Message): string {
	if (isTextOnly(message)) {
		return message.text;
	}

	const {document} = prepare(window, message.html);
	return markdownFromHTML(document.body) || message.text;
}

export function newestCopies(summaries: Summary[]): Summary[] {
	const newest = new Map<string, Summary>();
	for (const summary of summaries) {
		const key = messageKey(summary.messageId) || summary.id;
		const seen = newest.get(key);
		if (!seen || (summary.date?.getTime() ?? 0) > (seen.date?.getTime() ?? 0)) {
			newest.set(key, summary);
		}
	}

	const kept = new Set(newest.values());
	return summaries.filter((summary) => kept.has(summary));
}

export function markDrafts(
	summaries: Summary[],
	answers: (messageId: string) => boolean,
): void {
	for (const summary of summaries) {
		summary.replyDraft = answers(summary.messageId ?? "");
	}
}

export function *App(
	this: Context<AppProps>,
	props: AppProps,
): Generator<Element> {
	const {store, config, window, document} = props;
	const clock = () => config.now ? config.now() : new Date();
	const refresh = (fn?: () => unknown) => {
		if (!this.isUnmounted) {
			this.refresh(fn);
		}
	};
	let keyOverrides: KeyOverrides = config.keys ?? {};
	let listReader = new KeyReader(bindingsFor("mailbox", keyOverrides));
	let folderReader = new KeyReader(bindingsFor("folders", keyOverrides));
	let reader = listReader;
	let folderKeys = new Map<string, string>();
	const labelFolders = () => {
		folderKeys = new Map();
		for (const [key, name] of Object.entries(
			bindingsFor("folders", keyOverrides),
		)) {
			if (
				!folderKeys.has(name.slice(3)) &&
				name.startsWith("go-") &&
				name !== "go-folder" &&
				[...key].length === 1
			) {
				folderKeys.set(name.slice(3), key);
			}
		}
	};
	labelFolders();
	let settings: Settings | null = null;
	let foldersHidden = config.hideFolders ?? false;
	let folders: Folder[] = [];
	let folder = 0;
	let summaries: Summary[] = [];
	let related: Summary[] = [];
	const book = createDraftBook();
	let drafts = book.entries;
	const touchDrafts = () => drafts = book.entries;
	let selected = 0;
	// Conversations picked with x, by the id of any email in them, so a pick
	// survives the list loading again and a new email joining the conversation.
	const picked = new Set<string>();
	let filter = "";
	let prompt = null as Prompt | null;
	let help = false;
	let confirming = null as {text: string; yes(): Promise<unknown>} | null;
	let notice = "";
	let view = "list" as View;
	let opened = null as Opened | null;
	let opening = null as Summary | null;
	// The conversation being opened, which keys typed meanwhile wait for.
	let whenOpen = null as Promise<unknown> | null;
	let draft = null as Draft | null;
	let returnTo = "list" as "list" | "message";
	let saving = Promise.resolve();
	let justSent = [] as Summary[];
	let pristine = "";
	let loading = true;
	let focus = "list" as "folders" | "list";
	let cursor = 0;
	const counts = new Map<string, number>();
	let browseTimer: ReturnType<typeof setTimeout> | undefined;
	let found = null as {query: string; folder: Folder; results: Summary[]} |
		null;
	let beforeSearch = null as string | null;
	let searchTimer: ReturnType<typeof setTimeout> | undefined;
	const here = () => folders[folder];

	let marked = {summaries, drafts, related, rows: [] as Summary[]};
	const threads = new Map<Summary, Thread>();
	const listed = () => {
		if (
			marked.summaries !== summaries ||
			marked.drafts !== drafts ||
			marked.related !== related
		) {
			markDrafts([...summaries, ...related], book.answers);
			if (here()?.role === "drafts") {
				for (const summary of summaries) {
					summary.draft = true;
				}
			}

			threads.clear();
			const grouped = here()?.role === "drafts"
				? newestCopies(summaries).map((summary) =>
					buildThreads([summary], [])[0])
				: buildThreads(summaries, related);
			for (const thread of grouped) {
				threads.set(thread.here[0], thread);
			}

			marked = {
				summaries,
				drafts,
				related,
				rows: grouped.map((thread) => thread.here[0]),
			};
		}

		return marked.rows;
	};
	const foundThreads = new Map<Summary, Thread>();
	const findThread = (row: Summary): Thread =>
		threads.get(row) ?? foundThreads.get(row) ?? buildThreads([row], [])[0];

	let filtered = {
		rows: [] as Summary[],
		base: [] as Summary[],
		filter: "",
		found: null as typeof found,
		extra: new Set<Summary>(),
	};
	const visible = () => {
		const base = listed();
		const query = parseQuery(filter);
		if (isEmpty(query)) {
			return base;
		}

		if (
			filtered.base === base &&
			filtered.filter === filter &&
			filtered.found === found
		) {
			return filtered.rows;
		}

		const exact = found && found.query === filter.trim() ? found : null;
		const keys = new Set<string>();
		for (const summary of exact?.results ?? []) {
			keys.add(summary.id);
			const key = messageKey(summary.messageId);
			if (key) {
				keys.add(key);
			}
		}

		const isFound = (summary: Summary) =>
			keys.has(summary.id) || keys.has(messageKey(summary.messageId) ?? "");
		const local = base.filter((row) =>
			findThread(row).messages.some((summary) =>
				matches(query, summary) || isFound(summary)));
		const present = new Set<string>();
		for (const summary of summaries) {
			present.add(summary.id);
			const key = messageKey(summary.messageId);
			if (key) {
				present.add(key);
			}
		}

		const others = (found?.results ?? []).filter(
			(summary) =>
				!present.has(summary.id) &&
			!present.has(messageKey(summary.messageId) ?? "") &&
			(exact || matches(query, summary)),
		);
		markDrafts(others, book.answers);
		foundThreads.clear();
		const extra = new Set<Summary>();
		for (const thread of buildThreads(others, [])) {
			foundThreads.set(thread.here[0], thread);
			extra.add(thread.here[0]);
		}

		const latest = (row: Summary) =>
			findThread(row).latest.date?.getTime() ?? 0;
		const rows = [...local, ...extra].sort((a, b) => latest(b) - latest(a));
		filtered = {rows, base, filter, found, extra};
		return rows;
	};
	const sourceFolder = (summary: Summary): Folder =>
		found && !summaries.includes(summary) && found.results.includes(summary)
			? found.folder
			: here();

	let line = 0;
	let windowStart = 0;
	let windowEnd = 0;
	let laidOut = {
		list: null as Summary[] | null,
		today: "",
		starts: [] as number[],
		labels: [] as Array<string | null>,
		total: 0,
	};
	const layout = (list: Summary[]) => {
		const now = clock();
		const today = now.toDateString();
		if (laidOut.list === list && laidOut.today === today) {
			return laidOut;
		}

		const starts: number[] = [];
		const labels: Array<string | null> = [];
		let at = 0;
		let previous: string | null = null;
		for (const row of list) {
			const date = findThread(row).latest.date;
			const day = date ? date.toDateString() : "";
			const label = day === previous || (previous === null && day === today)
				? null
				: dayLabel(date, now);
			previous = day;
			starts.push(at);
			labels.push(label);
			at += label ? 2 : 1;
		}

		laidOut = {list, today, starts, labels, total: at};
		return laidOut;
	};
	const lineAtIndex = (index: number) => {
		const {starts, labels} = layout(visible());
		return (starts[index] ?? 0) + (labels[index] ? 1 : 0);
	};
	const indexAtLine = (at: number) => {
		const {starts} = layout(visible());
		let low = 0;
		let high = starts.length - 1;
		while (low < high) {
			const middle = Math.ceil((low + high) / 2);
			if (starts[middle] <= at) {
				low = middle;
			} else {
				high = middle - 1;
			}
		}

		return Math.max(0, low);
	};
	const rows = () => {
		line ||= lineHeight(document.body);
		return Math.max(1, Math.floor(window.innerHeight / line) - 2);
	};
	let limit = PAGE;
	let more = false;
	let fetching = false;
	let loadMore = () => {};
	let updateOpened = () => {};
	const move = (to: number) => {
		const count = visible().length;
		selected = Math.max(0, Math.min(count - 1, to));
		if (more && !fetching && !filter && selected >= count - 20) {
			loadMore();
		}
	};

	const keepInView = (list: HTMLElement) => {
		line ||= lineHeight(document.body);
		const top = Math.ceil(list.scrollTop / line);
		const bottom = Math.floor((list.scrollTop + list.clientHeight) / line) - 1;
		let first = indexAtLine(top);
		if (lineAtIndex(first) < top) {
			first++;
		}

		let last = indexAtLine(bottom);
		if (lineAtIndex(last) > bottom) {
			last--;
		}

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
		const list = document.querySelector<HTMLElement>(".list");
		if (!list) {
			return;
		}

		line ||= lineHeight(document.body);
		const first = Math.round(list.scrollTop / line);
		const count = Math.max(1, Math.floor(list.clientHeight / line));
		const at = lineAtIndex(selected);
		if (at < first) {
			list.scrollTop = layout(visible()).starts[selected] * line;
		} else if (at >= first + count) {
			list.scrollTop = (at - count + 1) * line;
		}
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
	let loaded = new Set<string>();
	let blockedTimer: ReturnType<typeof setTimeout> | undefined;
	const showLoads = (message: Message, remote = false) => {
		const seen = new Set<string>();
		const fetched = new Set<string>();
		blocked = seen;
		loaded = fetched;
		const note = (urls: Set<string>, url: string) => {
			if (!urls.has(url)) {
				urls.add(url);
				clearTimeout(blockedTimer);
				blockedTimer = setTimeout(() => refresh(), 50);
			}
		};
		props.onshown?.({
			parts: message.inline ?? [],
			remote: remote && !config.offline,
			onblocked: (url: string) => note(seen, url),
			onloaded: (url: string) => note(fetched, url),
		});
	};
	const showActive = (shown: Shown) => showLoads(shown.message, !!shown.images);
	let allowList = new Set(config.allowImages ?? []);
	const checkedSender = (message: Message) => {
		const trusted = trustedServers(config.imap?.host);
		const verdict = authVerdict(message.headers ?? [], trusted, message.from);
		return verdict !== null && verdict.level === "good";
	};
	const allowsImages = (message: Message) =>
		!config.offline &&
		here()?.role !== "junk" &&
		allowList.has(parseAddress(message.from)) &&
		checkedSender(message);
	const togglePlain = () => {
		refresh(() => plain = !plain);
		remember();
	};
	const plainFor = (shown: Shown) => shown.plain ?? plain;
	const updateActive = (patch: Partial<Shown>) => {
		if (opened) {
			const email = opened.emails[opened.active];
			if (email.shown) {
				email.shown = {...email.shown, ...patch};
			}

			opened = {...opened, ...patch};
		}
	};
	const toggleShown = () => {
		if (opened) {
			const next = !plainFor(opened);
			refresh(() => updateActive({plain: next}));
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

	// Changes the unread count at once; the server's own count follows.
	const bumpCount = (target: Folder | undefined, by: number) => {
		const count = target ? counts.get(target.path) : undefined;
		if (target && count !== undefined && by) {
			counts.set(target.path, Math.max(0, count + by));
		}
	};

	const loadDrafts = async () => {
		const where = folders.find((each) => each.role === "drafts");
		if (!where) {
			return;
		}

		const next = folders[folder] === where
			? summaries
			: await store.list(where, {limit: PAGE}).catch(() => null);
		if (next) {
			refresh(() => {
				const current = visible()[selected];
				book.sync(next);
				touchDrafts();
				const index = current ? visible().indexOf(current) : -1;
				move(index >= 0 ? index : selected);
			});
		}
	};

	const loadRelated = async (target: Folder) => {
		const role = target.role === "sent" ? "inbox" : "sent";
		const where = folders.find((each) => each.role === role);
		const listed = where && target.role !== "drafts"
			? await store.list(where, {limit: PAGE}).catch(() => [])
			: [];
		const filed = new Set(
			listed.map((summary) => messageKey(summary.messageId)),
		);
		justSent = justSent.filter((summary) =>
			!filed.has(messageKey(summary.messageId)));
		const kin = store.relatives && target.role !== "drafts"
			? await store.relatives([...summaries, ...listed]).catch(() => [])
			: [];
		const next = [
			...role === "sent" ? [...justSent, ...listed] : listed,
			...kin,
		];
		if (folders[folder] === target) {
			refresh(() => {
				const current = visible()[selected];
				related = next;
				updateOpened();
				const index = current
					? visible().findIndex((row) =>
						findThread(row).here.includes(current))
					: -1;
				move(index >= 0 ? index : selected);
			});
		}
	};

	let loads = 0;
	const refreshList = async () => {
		const load = loads;
		const next = await store.list(folders[folder], {limit});
		if (load !== loads) {
			return;
		}

		void updateCount(folders[folder]);
		refresh(() => {
			const current = visible()[selected];
			summaries = next;
			updateOpened();
			more = next.length >= limit;
			const index = current
				? visible().findIndex((row) =>
					findThread(row).here.some((summary) => summary.id === current.id))
				: -1;
			move(index >= 0 ? index : selected);
		});
		void loadDrafts();
		void loadRelated(folders[folder]);
	};

	let checking = false;
	const checkMail = async () => {
		const where = folders[folder];
		if (!where || checking) {
			return;
		}

		checking = true;
		begin("check", "Checking mail");
		try {
			const before = new Set(summaries.map((summary) => summary.id));
			const others = folders.filter((each) =>
				each !== where && (each.role === "drafts" || each.role === "sent"));
			await Promise.all([
				store.sync?.(where, limit),
				...others.map((each) =>
					store.sync?.(each, PAGE).catch(() => false)),
			]);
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
		clearTimeout(searchTimer);
		found = null;
		beforeSearch = null;
		folder = (index + folders.length) % folders.length;
		cursor = folder;
		loading = true;
		summaries = [];
		related = [];
		selected = 0;
		picked.clear();
		filter = "";
		limit = PAGE;
		more = false;
		refresh();
		unwatch?.();
		const target = folders[folder];
		const stops: Array<() => void> = [];
		if (store.watch) {
			stops.push(
				store.watch(target, () => {
					void refreshList().catch(fail);
				}),
			);
		}

		const draftsFolder = folders.find((each) => each.role === "drafts");
		const sentFolder = folders.find((each) => each.role === "sent");
		if (store.listen && draftsFolder && draftsFolder !== target) {
			stops.push(
				store.listen(draftsFolder, () => {
					loadDrafts().catch(fail);
				}),
			);
		}

		if (store.listen && sentFolder && sentFolder !== target) {
			stops.push(
				store.listen(sentFolder, () => {
					loadRelated(target).catch(fail);
				}),
			);
		}

		unwatch = () => {
			for (const stop of stops) {
				stop();
			}
		};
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
			void loadRelated(target);
		} finally {
			if (load === loads) {
				refresh(() => loading = false);
			}
		}
	};

	const keepSelection = (update: () => void) => {
		const current = visible()[selected];
		update();
		const index = current
			? visible().findIndex((row) =>
				findThread(row).here.some((summary) => summary.id === current.id))
			: -1;
		move(index >= 0 ? index : selected);
	};

	const pullIn = async (query: string) => {
		const where = folders[folder];
		if (!store.search || !where || query.length < 2 || found?.query === query) {
			return;
		}

		const load = loads;
		begin("search", "Searching");
		try {
			const result = await store.search(query, where);
			if (load === loads && filter.trim() === query) {
				refresh(() => keepSelection(() => {
					found = {query, folder: result.folder, results: result.results};
				}));
			}
		} finally {
			end("search");
		}
	};

	const setFilter = (value: string) => {
		if (!filter.trim() && value.trim()) {
			beforeSearch = visible()[selected]?.id ?? null;
		}

		filter = value;
		move(0);
		clearTimeout(searchTimer);
		const query = value.trim();
		if (query) {
			searchTimer = setTimeout(() => {
				pullIn(query).catch(fail);
			}, 400);
		}
	};

	const clearSearch = () => {
		clearTimeout(searchTimer);
		const before = beforeSearch;
		filter = "";
		found = null;
		beforeSearch = null;
		const index = before
			? visible().findIndex((row) =>
				findThread(row).here.some((summary) => summary.id === before))
			: -1;
		move(Math.max(0, index));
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

	const readShown = async (summary: Summary): Promise<Shown> => {
		const id = summary.id;
		const message = await readMessage(await source(id));
		const {document: mail} = prepareMail(window, message, {remote: true});
		let made: Document | null | undefined;
		const plainMail = () =>
			made === undefined ? (made = preparePlain(window, message)) : made;
		const allowed = allowsImages(message);
		return {id, summary, message, mail, plainMail, images: allowed, allowed};
	};

	const markRead = (thread: Thread) => {
		const where = here();
		const unseen = thread.here.filter((candidate) => !candidate.seen);
		bumpCount(where, -unseen.length);
		for (const each of unseen) {
			each.seen = true;
			void store.setSeen(each.id, true).then((next) => {
				each.id = next;
				return updateCount(where);
			}).catch(fail);
		}
	};

	const readConversation = async (row: Summary): Promise<Opened> => {
		const thread = findThread(row);
		const emails: ThreadEmail[] = thread.messages
			.map((summary) => ({summary, shown: null, open: true}));
		await Promise.all(
			emails.map(async (email, i) => {
				if (!email.open) {
					return;
				}

				email.shown = await readShown(email.summary).catch((error: unknown) => {
					if (i === emails.length - 1) {
						throw error;
					}

					email.open = false;
					return null;
				});
			}),
		);
		const unread = emails.findIndex((email) =>
			email.shown && !email.summary.seen);
		markRead(thread);
		const active = unread === -1 ? emails.length - 1 : unread;
		return {...emails[active].shown!, row, thread, emails, active, reveal: 0};
	};

	updateOpened = () => {
		if (!opened) {
			return;
		}

		const conversation = opened;
		const summaryKey = (summary: Summary) =>
			messageKey(summary.messageId) || summary.id;
		const known = new Map(
			conversation.emails.map((email) =>
				[summaryKey(email.summary), email]),
		);
		const thread = buildThreads(summaries, related).find((each) =>
			each.messages.some((summary) => known.has(summaryKey(summary))));
		if (
			!thread ||
			thread.messages.every((summary) => known.has(summaryKey(summary)))
		) {
			return;
		}

		const active = conversation.emails[conversation.active];
		const emails = thread.messages.map((summary) =>
			known.get(summaryKey(summary)) ?? {summary, shown: null, open: false});
		opened = {
			...conversation,
			thread,
			emails,
			active: Math.max(0, emails.indexOf(active)),
		};
		for (const email of emails) {
			if (!known.has(summaryKey(email.summary))) {
				void readShown(email.summary).then((shown) => {
					email.shown = shown;
					email.open = true;
					if (opened && opened.emails === emails) {
						refresh(() => opened = {...opened!});
					}
				}, () => undefined);
			}
		}
	};

	let identities = listIdentities(config.from, config.identities ?? []);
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
				identities = listIdentities(config.from, config.identities ?? [], seen);
				const me = identities.map(parseAddress);
				contacts = addAddressBook(rankContacts(seen, me), book, me);
			}), () => gathering = false);
	};

	const saveIdentities = (saved: string[]) => {
		config.identities = saved;
		identities = listIdentities(config.from, saved, sightings);
		if (config.statePath) {
			void saveState(config.statePath, {identities: saved}).catch(fail);
		}
	};

	const steps: SenderSteps = {
		check: checkSMTP,
		storeSecret,
		deleteSecret,
		...props.sending,
	};
	const accountSending = (address: string) => {
		const account = props.accounts
			? props.accounts.list().find((a) => parseAddress(a.from) === address)
			: undefined;
		return account ? account.smtp : undefined;
	};
	// A sender set up with :from comes first; then another account's own
	// address, so an email from it never goes out through this account.
	const smtpFor = (from: string) =>
		config.senders?.[parseAddress(from)] ??
		accountSending(parseAddress(from)) ??
		config.smtp;
	const saveSender = async (
		{address, smtp}: {address: string; smtp: SMTPConfig},
		secret: string,
	) => {
		begin("server", `Checking ${smtp.host}`);
		try {
			await steps.check(smtp, secret);
			const account = `${smtp.user}@${smtp.host}`;
			if (!config.incognito) {
				await steps.storeSecret(account, secret);
			}

			config.senders = {
				...config.senders,
				[address]: config.incognito
					? {...smtp, password: secret}
					: {...smtp, passwordCommand: passwordCommand(account)},
			};
			if (config.statePath) {
				await saveState(config.statePath, {senders: config.senders});
			}

			say(`Mail from ${address} now goes through ${smtp.host}.`);
		} catch (error) {
			say(
				`Not saved: ${error instanceof Error ? error.message : String(error)}`,
			);
		} finally {
			end("server");
		}
	};
	const serverCommand = (args: string[]) => {
		const [address = "", where = "", user = ""] = args;
		const key = parseAddress(address);
		if (key.includes("@") && where === "none") {
			const {[key]: dropped, ...rest} = config.senders ?? {};
			config.senders = rest;
			const named = dropped && `${dropped.user}@${dropped.host}`;
			if (
				named &&
				dropped.passwordCommand === passwordCommand(named) &&
				!Object.values(rest).some((smtp) =>
					smtp.passwordCommand === dropped.passwordCommand)
			) {
				void steps.deleteSecret(named).catch(fail);
			}

			if (config.statePath) {
				void saveState(config.statePath, {senders: rest}).catch(fail);
			}

			say(`Mail from ${key} goes through ${config.smtp?.host ?? "nowhere"}.`);
		} else if (key.includes("@") && where && user) {
			const [host, portText] = where.split(":");
			const port = Number(portText) || 465;
			refresh(
				() => prompt = {
					kind: "password",
					value: "",
					sender: {
						address: key,
						smtp: {host, port, secure: port === 465, user},
					},
				},
			);
		} else {
			say(
				"Use :from server address host[:port] username, or :from server address none.",
			);
		}
	};

	const fromCommand = (arg: string) => {
		const [verb, ...rest] = arg.trim().split(/\s+/);
		const entry = rest.join(" ");
		const saved = config.identities ?? [];
		if (verb === "server") {
			serverCommand(rest);
		} else if (verb === "add" && parseAddress(entry).includes("@")) {
			saveIdentities([
				...saved.filter((each) => parseAddress(each) !== parseAddress(entry)),
				entry,
			]);
			say(`You can send as ${entry} now.`);
		} else if (verb === "remove" && entry) {
			saveIdentities(
				saved.filter((each) => parseAddress(each) !== parseAddress(entry)),
			);
			say(`Removed ${entry}.`);
		} else if (!verb) {
			say(
				`You send as ${
					identities.map((each) => {
						const server = config.senders?.[parseAddress(each)];
						return server ? `${each} through ${server.host}` : each;
					}).join(", ")
				}.`,
			);
		} else {
			say("Use :from add Name <address>, or :from remove address.");
		}
	};

	// The address whose signature the composer is editing, when it is.
	let signing: string | null = null;
	const signatureFor = (from: string) => {
		const signatures = config.signatures ?? {};
		return signatures[parseAddress(from)] ??
			signatures[parseAddress(config.from)] ??
			"";
	};

	// A new email starts with the signature under two empty lines, and a
	// reply has it above the quoted email.
	const sign = (next: Draft): Draft => {
		const signature = signatureFor(next.from || config.from);
		if (signature && (!next.body || next.body.startsWith("\n"))) {
			next.body = `\n\n${signature}\n${next.body.replace(/^\n+/, "\n")}`;
		} else if (signature) {
			next.body = `${next.body.trimEnd()}\n\n${signature}\n`;
		}

		return next;
	};

	const compose = (next: Draft) => {
		gatherContacts();
		next.messageId ||= newMessageId(next.from || config.from);
		signing = null;
		refresh(() => {
			draft = next;
			pristine = fingerprint(next);
			notice = "";
			if (!(view === "message" && opened)) {
				returnTo = "list";
				view = "list";
			}
		});
	};

	const snippets = new Map<string, string>();
	const loadSnippets = (thread: Thread) => {
		for (const summary of thread.messages) {
			if (thread.messages.length < 2 || snippets.has(summary.id)) {
				continue;
			}

			snippets.set(summary.id, "");
			void source(summary.id)
				.then(readMessage)
				.then((message) => {
					const text =
						message.text ||
						prepare(window, message.html).document.body.textContent ||
						"";
					snippets.set(summary.id, makeSnippet(text));
					refresh();
				})
				.catch(() => snippets.delete(summary.id));
		}
	};

	const open = async () => {
		if (here().role === "drafts") {
			const summary = visible()[selected];
			if (summary) {
				const read = async (each: Summary) =>
					draftFrom(await readMessage(await source(each.id)), each.id);
				const entry = book.find(summary.messageId ?? "");
				compose(entry ? await book.load(entry, read) : await read(summary));
			}

			return;
		}

		const row = visible()[selected];
		if (!row) {
			return;
		}

		refresh(() => {
			opening = row;
			view = "opening";
			notice = "";
		});
		await new Promise((resolve) => window.requestAnimationFrame(resolve));
		const reading = readConversation(row).then((next) => {
			if (opening === row && view === "opening") {
				showActive(next);
				refresh(() => {
					opening = null;
					opened = next;
					view = "message";
				});
				loadSnippets(next.thread);
			}
		}, (error: unknown) => {
			if (opening === row) {
				refresh(() => {
					opening = null;
					view = "list";
				});
			}

			throw error;
		});
		whenOpen = reading;
		await reading;
	};

	const activate = async (index: number, reveal: boolean) => {
		const conversation = opened;
		const email = conversation?.emails[index];
		if (!conversation || !email) {
			return;
		}

		email.shown ??= await readShown(email.summary);
		email.open = true;
		if (opened?.row !== conversation.row) {
			return;
		}

		showActive(email.shown);
		refresh(() => {
			opened = {
				...opened!,
				...email.shown!,
				active: index,
				reveal: reveal ? opened!.reveal + 1 : opened!.reveal,
			};
			notice = "";
		});
	};

	const activateOnFocus = (index: number) => {
		activate(index, false).catch(fail);
	};

	const toggleImages = () => {
		if (!opened) {
			return;
		}

		if (config.offline) {
			say("The demo doesn't load images from the web.");
			return;
		}

		const {message} = opened;
		const images = !opened.images;
		showLoads(message, images);
		const {document: mail} = prepareMail(window, message, {remote: true});
		refresh(() => updateActive({mail, images, allowed: false}));
		say(images ? "Images on for this email." : "Images off.");
	};

	const saveAllowList = () => {
		config.allowImages = [...allowList];
		if (config.statePath) {
			void saveState(config.statePath, {allowImages: config.allowImages})
				.catch(fail);
		}
	};

	const toggleAllowImages = () => {
		if (!opened) {
			return;
		}

		if (config.offline) {
			say("The demo doesn't load images from the web.");
			return;
		}

		const {message} = opened;
		const sender = parseAddress(message.from);
		const allowing = !allowList.has(sender);
		if (allowing && !checkedSender(message)) {
			say(
				`riposte can't confirm this email came from ${sender}, so it won't load its images on its own. ${markKeys("`i` shows them for this email.")}`,
			);
			return;
		}

		allowList = new Set(allowList);
		if (allowing) {
			allowList.add(sender);
		} else {
			allowList.delete(sender);
		}

		saveAllowList();
		showLoads(message, allowing);
		const {document: mail} = prepareMail(window, message, {remote: true});
		refresh(() => updateActive({mail, images: allowing, allowed: false}));
		say(
			allowing
				? `Images from ${sender} will always show now. ${markKeys("Press `I` to turn that off.")}`
				: `Images from ${sender} won't show on their own now.`,
		);
	};

	const readDraft = async (summary: Summary): Promise<Draft> =>
		draftFrom(await readMessage(await source(summary.id)), summary.id);

	const conversationDraft = () =>
		opened
			? book.forConversation(
				opened.emails.map((email) => email.summary.messageId ?? ""),
			)
			: null;

	const reply = async (kind: "reply" | "reply-all" | "forward" = "reply") => {
		if (view === "message") {
			returnTo = draft ? returnTo : "message";
		} else {
			const row = visible()[selected];
			if (!row) {
				return;
			}

			const conversation = await readConversation(row);
			showActive(conversation);
			refresh(() => {
				opened = conversation;
				opening = null;
				view = "message";
			});
			loadSnippets(conversation.thread);
			returnTo = "list";
		}

		const original = opened;
		if (!original) {
			return;
		}

		const entry = kind === "forward" ? null : conversationDraft();
		if (entry) {
			compose(await book.load(entry, readDraft));
			return;
		}

		const quoted = originalMarkdown(window, original.message);
		const next = kind === "forward"
			? forwardDraft(original.message, quoted)
			: kind === "reply-all"
			? replyAllDraft(original.message, identities, quoted)
			: replyDraft(original.message, quoted);
		const own = identities.find((entry) =>
			parseAddress(entry) === parseAddress(original.message.from));
		if (own && kind === "reply") {
			next.to = original.message.to;
		}

		const from = own ?? pickIdentity(original.message, identities);
		if (from && parseAddress(from) !== parseAddress(config.from)) {
			next.from = from;
		}

		compose(sign(next));
	};

	const editSignature = (arg: string) => {
		const [first = "", ...rest] = arg.trim().split(/\s+/);
		const named = first.includes("@") ? parseAddress(first) : "";
		const address = named || parseAddress(config.from);
		const verb = named ? rest.join(" ") : arg.trim();
		const signatures = {...config.signatures};
		if (verb === "none") {
			delete signatures[address];
			config.signatures = signatures;
			if (config.statePath) {
				void saveState(config.statePath, {signatures}).catch(fail);
			}

			say(`No signature for ${address} now.`);
			return;
		}

		if (verb) {
			say(
				markKeys(
					"Use `:signature`, `:signature ADDRESS` or `:signature none`.",
				),
			);
			return;
		}

		compose({
			...emptyDraft(),
			from: identities.find((entry) => parseAddress(entry) === address),
			subject: `Signature for ${address}`,
			body: `${signatures[address] ?? ""}\n`,
		});
		signing = address;
		say(
			markKeys(
				"Write the signature in the body. `Ctrl+S` or `Esc` keeps it, and `:q!` leaves it as it was.",
			),
		);
	};

	const keepSignature = (close: boolean) => {
		const address = signing;
		if (address === null || !draft) {
			return;
		}

		const text = draft.body.trim();
		const signatures = {...config.signatures};
		if (text) {
			signatures[address] = text;
		} else {
			delete signatures[address];
		}

		config.signatures = signatures;
		if (config.statePath) {
			void saveState(config.statePath, {signatures}).catch(fail);
		}

		pristine = fingerprint(draft);
		if (close) {
			signing = null;
			refresh(() => draft = null);
		}

		say(
			text
				? `Signature kept for ${address}.`
				: `No signature for ${address} now.`,
		);
	};

	const setKeyOverrides = (overrides: KeyOverrides) => {
		keyOverrides = overrides;
		config.keys = overrides;
		listReader = new KeyReader(bindingsFor("mailbox", overrides));
		folderReader = new KeyReader(bindingsFor("folders", overrides));
		reader = listReader;
		labelFolders();
		if (config.statePath) {
			void saveState(config.statePath, {keys: overrides}).catch(fail);
		}
	};

	const accountList = () => props.accounts ? props.accounts.list() : [];
	const goToAccount = (n: number) => {
		const account = accountList()[n - 1];
		if (!account || !props.accounts) {
			say(`There's no account ${n}.`);
		} else if (accountId(account) !== props.accounts.current()) {
			void props.accounts.switchTo(accountId(account)).catch(fail);
		}
	};
	const openSettings = (section = 0) => {
		if (draft) {
			say("Close the draft first.");
			return;
		}

		refresh(() => {
			view = "list";
			opened = null;
			opening = null;
			help = false;
			settings = new Settings({
				overrides: () => keyOverrides,
				setOverrides: setKeyOverrides,
				plain: () => plain,
				togglePlain: () => {
					plain = !plain;
					remember();
				},
				allowed: () => [...allowList].sort(),
				disallow: (address) => {
					allowList = new Set(allowList);
					allowList.delete(address);
					saveAllowList();
				},
				accounts: () => {
					if (!props.accounts) {
						return config.offline
							? [{id: "demo", label: config.from, current: true}]
							: null;
					}

					const current = props.accounts.current();
					return accountList().map((a) => ({
						id: accountId(a),
						label: a.from,
						current: accountId(a) === current,
					}));
				},
				switchAccount: (id) => {
					settings = null;
					void props.accounts?.switchTo(id).catch(fail);
				},
				addAccount: props.accounts
					? () => {
						settings = null;
						void props.accounts?.add().catch(fail);
					}
					: undefined,
				removeAccount: (id) => {
					if (props.accounts && id === props.accounts.current()) {
						settings = null;
					}

					void props.accounts?.remove(id).then(() => refresh(), fail);
				},
				update: () => refresh(),
				close: () => {
					settings?.stop();
					settings = null;
				},
			}, section);
		});
	};

	const accountCommand = (arg: string) => {
		const wanted = arg.trim();
		if (!wanted) {
			openSettings(2);
		} else if (wanted === "add") {
			if (props.accounts) {
				void props.accounts.add().catch(fail);
			} else {
				say("Accounts can't be added here.");
			}
		} else if (/^[0-9]+$/.test(wanted)) {
			goToAccount(Number(wanted));
		} else {
			const at = accountList().findIndex((a) =>
				a.from.toLowerCase().includes(wanted.toLowerCase()),
			);
			if (at < 0) {
				say(`No account matches ${wanted}.`);
			} else {
				goToAccount(at + 1);
			}
		}
	};

	const back = () => {
		refresh(() => {
			view = "list";
			opened = null;
			opening = null;
			draft = null;
		});
	};

	const closeCompose = (keep = true) => {
		const closing = draft;
		if (signing !== null) {
			signing = null;
			refresh(() => draft = null);
			return;
		}

		if (closing && !keep) {
			book.revert(closing);
			touchDrafts();
		} else if (
			closing &&
			(writtenPart(closing.body) || closing.attachments?.length) &&
			fingerprint(closing) !== pristine
		) {
			book.keep(closing);
			touchDrafts();
		}

		if (view === "message" && opened && returnTo === "message") {
			refresh(() => draft = null);
			window.requestAnimationFrame(
				() =>
					document
						.querySelector<HTMLElement>(".drawer-bar.draft-entry")
						?.focus(),
			);
		} else if (view === "message") {
			back();
		} else {
			refresh(() => draft = null);
		}
	};

	const openDraft = () => {
		const entry = conversationDraft();
		if (entry && opened) {
			returnTo = "message";
			book.load(entry, readDraft).then(compose, fail);
		}
	};

	const removeDraft = async (
		key: string,
		removed: Draft | null,
		summary: Summary | null,
		verb: "deleted" | "discarded",
	) => {
		const where = folders.find((each) => each.role === "drafts");
		book.forget(key);
		refresh(touchDrafts);
		await saving;
		// A save still going when this began lists the drafts again when it
		// ends, which brings this one back.
		book.forget(key);
		refresh(touchDrafts);
		const id = removed && removed.saved
			? removed.saved
			: summary ? summary.id : "";
		if (!id || !where) {
			if (removed) {
				undos.push({kind: "discard", draft: removed});
			}

			say(`Draft ${verb}.${removed ? UNDOES : ""}`);
			return;
		}

		const moved = store.move(id, "trash");
		// In Drafts its row goes too, and u puts it back where it was.
		const index = here() === where
			? summaries.findIndex((each) => each.id === id)
			: -1;
		if (index >= 0) {
			refresh(() => {
				summaries = summaries.filter((each) => each.id !== id);
				move(selected);
			});
		}

		undos.push({
			kind: "move",
			action: "delete",
			moved,
			from: where,
			to: folders.find((each) => each.role === "trash"),
			index,
			summary:
				summary ??
				{
					id,
					from: "me",
					subject: removed ? removed.subject : "",
					date: null,
					seen: true,
					messageId: key,
				},
		});
		void moved
			.then(() => store.discardDraft?.(`<${key}>`))
			.catch(() => undefined);
		say(`Draft ${verb}.${UNDOES}`);
	};

	const deleteDraft = async () => {
		const entry = conversationDraft();
		if (entry) {
			await removeDraft(entry.key, entry.draft, entry.summary, "deleted");
		}
	};

	const draftView = () => {
		const entry = conversationDraft();
		if (!entry) {
			return null;
		}

		if (!entry.draft) {
			book.load(entry, readDraft).then(() => refresh(), () => undefined);
		}

		return {
			text: entry.draft ? writtenPart(entry.draft.body) : "…",
			when: entry.draft && entry.draft.savedAt
				? entry.draft.savedAt
				: entry.summary ? entry.summary.date : null,
		};
	};

	const askDeleteDraft = () => {
		refresh(
			() => confirming = {
				text: `Delete this draft? ${YES_NO}`,
				yes: () => deleteDraft().catch(fail),
			},
		);
	};

	// Deletes what is being written: the copy in Drafts, if it was saved, goes
	// to Trash, and u brings it back either way.
	const askDeleteWriting = () => {
		const writing = draft;
		if (!writing) {
			return;
		}

		refresh(() => confirming = {
			text: `Delete this draft? ${YES_NO}`,
			yes: async () => {
				const entry = book.find(writing.messageId ?? "");
				closeCompose(false);
				await removeDraft(
					messageKey(writing.messageId),
					writing,
					entry ? entry.summary : null,
					"deleted",
				);
			},
		});
	};

	const openedRow = (conversation: Opened): Summary => {
		const list = visible();
		if (list.includes(conversation.row)) {
			return conversation.row;
		}

		const keys = new Set(
			conversation.emails.map((email) =>
				messageKey(email.summary.messageId) || email.summary.id),
		);
		return list.find((row) =>
			findThread(row).messages.some((summary) =>
				keys.has(messageKey(summary.messageId) || summary.id))) ??
			conversation.row;
	};
	const current = () =>
		view === "message" && opened ? opened.summary : visible()[selected];
	const currentRow = () =>
		view === "message" && opened ? openedRow(opened) : visible()[selected];
	const conversation = () => {
		const row = currentRow();
		return row ? findThread(row).here : [];
	};

	const isPicked = (row: Summary) =>
		picked.size > 0 && findThread(row).here.some((each) => picked.has(each.id));
	const pickedRows = () =>
		view === "list" && picked.size ? visible().filter(isPicked) : [];
	const chosenThreads = () => {
		const rows = pickedRows();
		return rows.length
			? rows.map((row) => findThread(row).here)
			: [conversation()].filter((thread) => thread.length);
	};
	const chosenNow = () => chosenThreads().flat();
	const pick = (count: number) => {
		const rows = visible();
		for (let i = selected; i < Math.min(rows.length, selected + count); i++) {
			const here = findThread(rows[i]).here;
			if (isPicked(rows[i])) {
				for (const each of here) {
					picked.delete(each.id);
				}
			} else {
				picked.add(rows[i].id);
			}
		}

		move(selected + count);
	};
	let mine = {of: null as string[] | null, forms: new Set<string>()};
	const isMine = (summary: Summary) => {
		if (mine.of !== identities) {
			mine = {
				of: identities,
				forms: new Set(
					identities.flatMap((entry) => [
						parseAddress(entry),
						entry.replace(/\s*<[^>]*>\s*$/, "").replace(/^"|"$/g, "").trim()
							.toLowerCase(),
					]),
				),
			};
		}

		const from = summary.from.trim().toLowerCase();
		return !!from && mine.forms.has(from);
	};
	let searched = {
		filter: "",
		terms: undefined as ReturnType<typeof queryTerms> | undefined,
	};
	const searchTerms = () => {
		if (searched.filter !== filter) {
			searched = {
				filter,
				terms: filter.trim() ? queryTerms(parseQuery(filter)) : undefined,
			};
		}

		return searched.terms;
	};

	const describe = (row: Summary): RowData => {
		const thread = findThread(row);
		const names: string[] = [];
		for (const summary of thread.messages) {
			const name = isMine(summary) ? "me" : summary.from;
			if (!names.includes(name)) {
				names.push(name);
			}
		}

		return {
			summary: row,
			names: names.length > 1
				? names.map((name) =>
					name === "me" ? name : name.replace(/^\S+\s+(?=\S)/, ""))
					.join(", ")
				: names[0] ?? "",
			count: thread.messages.length,
			unread: thread.here.some((summary) => !summary.seen),
			starred: thread.here.some((summary) => summary.starred),
			picked: isPicked(row),
			date: thread.latest.date,
			replyDraft: thread.messages.some((summary) => summary.replyDraft),
			terms: searchTerms(),
			where:
				filtered.extra.has(row) &&
				found &&
					found.folder.path !== here()?.path
					? found.folder.name
					: undefined,
		};
	};
	const byDate = (a: Summary, b: Summary) =>
		(b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0);

	const findFolder = (name: string) => {
		const wanted = name.trim().toLowerCase();
		return folders.find((f) => f.name.toLowerCase() === wanted) ??
			folders.find((f) => f.role === wanted) ??
			folders.find((f) => f.name.toLowerCase().startsWith(wanted));
	};

	const moveTo = async (
		chosen: Summary[],
		target: Folder | Role,
		action: "archive" | "delete" | "spam" | "move",
	): Promise<void> => {
		const from = sourceFolder(chosen[0]);
		const elsewhere = chosen.filter(
			(summary) => sourceFolder(summary) !== from,
		);
		if (elsewhere.length) {
			// Picked search results can sit in two folders. Each folder's emails
			// move together, and each move is undone by itself.
			const first = chosen.filter((summary) => sourceFolder(summary) === from);
			await Promise.all([
				moveTo(first, target, action),
				moveTo(elsewhere, target, action),
			]);
			return;
		}

		const same = typeof target === "string"
			? from.role === target
			: target.path === from.path;
		if (same) {
			say(`Already in ${from.name}.`);
			return;
		}

		for (const summary of chosen) {
			if (summary.draft && summary.messageId) {
				book.forget(summary.messageId);
			}
		}

		touchDrafts();
		picked.clear();
		const unseen = chosen.filter((summary) => !summary.seen).length;
		const positions = new Map(
			chosen.map((summary) => [summary, summaries.indexOf(summary)]),
		);
		const done = `${
			action === "archive" ? "Archived." : action === "delete" ? "Moved to Trash." : action === "spam" ? "Marked as spam." : `Moved to ${typeof target === "string" ? target : target.name}.`
		}${UNDOES}`;
		refresh(() => {
			bumpCount(from, -unseen);
			summaries = summaries.filter((candidate) => !chosen.includes(candidate));
			if (found) {
				found = {
					...found,
					results: found.results.filter((candidate) =>
						!chosen.includes(candidate)),
				};
			}

			move(selected);
		});
		if (view === "message") {
			back();
		}

		const entries: Undo[] = chosen.map((summary) => ({
			kind: "move",
			action,
			moved: store.move(summary.id, target),
			from,
			to: typeof target === "string" ? findFolder(target) : target,
			summary,
			index: positions.get(summary) ?? -1,
		}));
		const entry: Undo = {kind: "group", entries};
		undos.push(entry);
		say(done);
		const errors = await Promise.all(
			entries.map((each) =>
				each.kind === "move"
					? each.moved.then(() => null, (error: unknown) => ({error}))
					: null),
		);
		const failed = errors.find(Boolean);
		if (failed) {
			undos.splice(undos.indexOf(entry), 1);
			const lost = chosen.filter((_, i) => errors[i]);
			if (here() === from) {
				refresh(() => {
					summaries = putBack(
						summaries,
						lost.map((summary) => ({
							summary,
							index: positions.get(summary) ?? -1,
						})),
					);
				});
			}

			void updateCount(from);

			throw failed.error;
		}

		void updateCount(from);
		if (typeof target !== "string") {
			void updateCount(target);
		} else {
			const path = here()?.path;
			const fresh = await store.folders();
			refresh(() => {
				folders = fresh;
				const at = fresh.findIndex((f) => f.path === path);
				if (at >= 0) {
					folder = at;
					cursor = at;
				}
			});
		}

		refresh(() => move(selected));
	};

	const act = async (
		action: "archive" | "delete" | "unread" | "read" | "spam",
		chosen = chosenNow(),
	) => {
		if (!chosen.length) {
			return;
		}

		if (action === "unread" || action === "read") {
			const seen = action === "read";
			undos.push({
				kind: "group",
				entries: chosen.map((summary) => ({
					kind: "seen",
					summary,
					seen: summary.seen,
				})),
			});
			const where = here();
			const changed = chosen.filter((summary) => summary.seen !== seen);
			refresh(() => {
				bumpCount(where, seen ? -changed.length : changed.length);
				for (const summary of chosen) {
					summary.seen = seen;
				}
			});
			if (view === "message") {
				back();
			}

			say(seen ? "Marked read." : "Marked unread.");
			try {
				await Promise.all(
					chosen.map(async (summary) => {
						summary.id = await store.setSeen(summary.id, seen);
					}),
				);
			} catch (error) {
				refresh(() => {
					for (const summary of changed) {
						summary.seen = !seen;
					}
				});
				throw error;
			} finally {
				void updateCount(where);
			}

			return;
		}

		if (action === "spam" && sourceFolder(chosen[0]).role === "junk") {
			await moveTo(
				chosen,
				folders.find((f) => f.role === "inbox") ?? "inbox",
				"move",
			);
			return;
		}

		const role = action === "archive"
			? "archive"
			: action === "spam" ? "junk" : "trash";
		await moveTo(chosen, folders.find((f) => f.role === role) ?? role, action);
	};

	const askDelete = () => {
		const threads = chosenThreads();
		const chosen = threads.flat();
		if (chosen.length) {
			const subject = chosen[0].subject || "(no subject)";
			const count = chosen.length > 1 ? ` (${chosen.length} emails)` : "";
			const what = threads.length > 1
				? `${threads.length} conversations`
				: `“${subject}”${count}`;
			refresh(
				() => confirming = {
					text: `Move ${what} to Trash? ${YES_NO}`,
					yes: () => act("delete", chosen),
				},
			);
		}
	};

	// A star goes on the newest email of a conversation, as in Gmail, and
	// taking it off clears every email of the conversation here.
	const star = async () => {
		const threads = chosenThreads();
		if (!threads.length) {
			return;
		}

		if (!store.setStarred) {
			say("This mailbox can't star emails.");
			return;
		}

		const bare = threads.filter((thread) =>
			!thread.some((each) => each.starred));
		const on = bare.length > 0;
		const changed = on
			? bare.map((thread) => [...thread].sort(byDate)[0])
			: threads.flat().filter((each) => each.starred);
		undos.push({
			kind: "group",
			entries: changed.map((summary) => ({
				kind: "starred",
				summary,
				starred: !on,
			})),
		});
		refresh(() => {
			for (const summary of changed) {
				summary.starred = on;
			}
		});
		say(on ? "Starred." : "Unstarred.");
		try {
			await Promise.all(
				changed.map(async (summary) => {
					summary.id = await store.setStarred!(summary.id, on);
				}),
			);
		} catch (error) {
			refresh(() => {
				for (const summary of changed) {
					summary.starred = !on;
				}
			});
			throw error;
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

	/** The email in Gmail's web app, or as an .eml in the system's mail app. */
	const openElsewhere = async () => {
		const summary = current();
		if (!summary) {
			return;
		}

		const open = props.open ?? openExternal;
		const imap = config.imap;
		const gmail = imap?.host === "imap.gmail.com"
			? gmailURLFromMessage(imap.user, summary)
			: null;
		if (gmail) {
			open(gmail);
			say("Opened in Gmail.");
			return;
		}

		const raw = await source(summary.id);
		await openAttachment({
			filename: `${summary.subject.trim() || "email"}.eml`,
			mimeType: "message/rfc822",
			size: raw.byteLength,
			content: raw,
		}, open);
		say("Opened in the mail app.");
	};

	const askUnsubscribe = async () => {
		const summary = current();
		if (!summary) {
			return;
		}

		if (config.offline) {
			say("The demo doesn't unsubscribe.");
			return;
		}

		const message = view === "message" && opened
			? opened.message
			: await readMessage(await source(summary.id));
		const headers = message.headers ?? [];
		const plan = findUnsubscribe(headers);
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
				text: `${warning}Unsubscribe from ${name}? ${describeUnsubscribe(plan)} ${YES_NO}`,
				yes: () => runUnsubscribe(plan, name),
			},
		);
	};

	const moveCurrent = async (name: string) => {
		const chosen = chosenNow();
		const target = findFolder(name);
		if (!chosen.length) {
			return;
		}

		if (!target) {
			say(`No folder named ${name}.`);
			return;
		}

		await moveTo(chosen, target, "move");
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

	const refreshFolders = async (role: "drafts" | "sent") => {
		folders = await store.folders();
		if (folders[folder]?.role === role) {
			await loadFolder(folder);
		} else if (role === "drafts") {
			await loadDrafts();
		} else if (folders[folder]) {
			await loadRelated(folders[folder]);
		}
	};

	let sending = false;
	let quitting = false;
	const forgetSend = (id: string) => {
		const index = undos.findIndex((entry) =>
			entry.kind === "send" && entry.id === id);
		if (index >= 0) {
			undos.splice(index, 1);
		}
	};
	const deliverWaiting = async ({id, outgoing, draft: sent}: Waiting) => {
		forgetSend(id);
		const to = outgoing.recipients.join(", ");
		begin("send", "Sending");
		const smtp = config.offline ? null : smtpFor(outgoing.from);
		try {
			if (!smtp) {
				throw new Error("No SMTP server set up.");
			}

			await deliver(smtp, outgoing);
		} catch (error) {
			end("send");
			const reason = error instanceof Error ? error.message : String(error);
			if (quitting) {
				throw error;
			}

			if (!draft) {
				compose(sent);
				pristine = "";
				say(`Not sent: ${reason}`);
				return;
			}

			const saved = await store
				.save("drafts", outgoing.copy ?? outgoing.raw, outgoing.messageId)
				.then(() => true, () => false);
			if (!saved) {
				say(`Not sent: ${reason}. It goes to Drafts when riposte next starts.`);
				throw error;
			}

			if (sent.saved) {
				await store.discard(sent.saved).catch(() => undefined);
			}

			await refreshFolders("drafts").catch(() => undefined);
			say(`Not sent to ${to}: ${reason}. It's in Drafts.`);
			return;
		}

		const replied = [...summaries, ...related].find((summary) =>
			messageKey(summary.messageId) === messageKey(sent.inReplyTo));
		const mine: Summary = {
			id: `sent:${outgoing.messageId}`,
			from: parseAddress(sent.from || config.from),
			subject: sent.subject,
			date: clock(),
			seen: true,
			messageId: outgoing.messageId,
			inReplyTo: sent.inReplyTo ?? "",
			references: (sent.references ?? "").split(/\s+/).filter(Boolean),
			threadId: replied?.threadId ?? "",
		};
		sources.set(mine.id, Promise.resolve(outgoing.copy ?? outgoing.raw));
		justSent = [mine, ...justSent];
		try {
			await saving;
			await store.save(
				"sent",
				outgoing.copy ?? outgoing.raw,
				outgoing.messageId,
				smtp !== config.smtp,
			);
			if (sent.saved) {
				await store.discard(sent.saved).catch(() => undefined);
				summaries = summaries.filter((summary) => summary.id !== sent.saved);
			}

			await store.discardDraft?.(outgoing.messageId).catch(() => undefined);

			await refreshFolders("sent");
			await loadDrafts();
			say(`Sent to ${to}.`);
		} catch (error) {
			say(
				`Sent to ${to}, but filing it failed: ${
					error instanceof Error ? error.message : error
				}`,
			);
		} finally {
			end("send");
		}
	};
	const outbox = createOutbox({path: config.statePath, send: deliverWaiting});
	// Emails sent in this session that are still waiting, and how many rows
	// each one's copy is, as it slides off the bottom of the screen.
	const leaving = new Map<string, number>();
	const send = async (sure = false) => {
		if (!draft || sending) {
			return;
		}

		if (signing !== null) {
			keepSignature(true);
			return;
		}

		if (!draft.to.trim()) {
			say("E: add a recipient in To: before sending");
			return;
		}

		if (config.offline) {
			say(markKeys("The demo doesn't send mail. `Esc` saves a draft."));
			return;
		}

		if (!smtpFor(draft.from || config.from)) {
			say(markKeys("No SMTP server set up. `Esc` saves a draft."));
			return;
		}

		if (
			!sure &&
			!draft.attachments?.length &&
			/\battach(?:ed|ment|ments|ing)?\b/i.test(writtenPart(draft.body))
		) {
			refresh(
				() => confirming = {
					text: `You mention an attachment, but nothing is attached. Send anyway? ${YES_NO}`,
					yes: () => send(true),
				},
			);
			return;
		}

		sending = true;
		const sent = draft;
		book.forget(sent.messageId);
		touchDrafts();

		let outgoing: Awaited<ReturnType<typeof buildMessage>>;
		try {
			outgoing = await buildMessage(sent, config.from, clock());
		} catch (error) {
			say(`Not sent: ${error instanceof Error ? error.message : error}`);
			return;
		} finally {
			sending = false;
		}

		const dock = document.querySelector<HTMLElement>(".dock");
		line ||= lineHeight(document.body);
		const rows = dock && line
			? Math.round(dock.getBoundingClientRect().height / line)
			: 0;
		closeCompose(false);
		const sendDelay = config.sendDelay ?? 10;
		const entry = outbox.add(outgoing, sent, sendDelay);
		if (sendDelay > 0) {
			leaving.set(entry.id, rows || LEAVING_ROWS);
			undos.push({kind: "send", id: entry.id});
			say(markKeys("`Ctrl+C`/`u` cancel send · `Ctrl+G` send now"));
		}
	};
	const unsend = (id: string) => {
		const entry = outbox.cancel(id);
		if (!entry) {
			say("Already sent.");
			return;
		}

		compose(entry.draft);
		pristine = "";
		say("Not sent.");
	};

	const retarget = async (
		entries: Undo[],
		from: string,
		to: string,
	): Promise<void> => {
		for (const each of entries) {
			if (each.kind === "group") {
				await retarget(each.entries, from, to);
			} else if (
				each.kind === "move" && await each.moved.catch(() => undefined) === from
			) {
				each.moved = Promise.resolve(to);
			} else if (
				(each.kind === "seen" || each.kind === "starred") &&
				each.summary.id === from
			) {
				each.summary.id = to;
			}
		}
	};

	const undoOne = async (
		entry: Exclude<Undo, {kind: "group"} | {kind: "send"} | {kind: "discard"}>,
	): Promise<{
		text: string;
		restored?: {summary: Summary; index: number} | null;
	}> => {
		if (entry.kind === "seen") {
			// The list may have been loaded again since the mark was made, so
			// the row to change is found by its id.
			const mark = () => {
				for (const each of [entry.summary, ...summaries, ...related]) {
					if (each.id === entry.summary.id) {
						each.seen = entry.seen;
					}
				}
			};
			refresh(mark);
			entry.summary.id = await store.setSeen(entry.summary.id, entry.seen);
			refresh(mark);
			return {text: entry.seen ? "Marked read again." : "Marked unread again."};
		}

		if (entry.kind === "starred") {
			const mark = () => {
				for (const each of [entry.summary, ...summaries, ...related]) {
					if (each.id === entry.summary.id) {
						each.starred = entry.starred;
					}
				}
			};
			refresh(mark);
			entry.summary.id = await store.setStarred!(
				entry.summary.id,
				entry.starred,
			);
			refresh(mark);
			return {text: entry.starred ? "Starred again." : "Unstarred again."};
		}

		const movedTo = await entry.moved.catch(() => undefined);
		if (movedTo === undefined) {
			return {text: "That move failed, so there's nothing to undo."};
		}

		if (!movedTo) {
			return {
				text: "This server can't say where the message went, so it can't be undone.",
			};
		}

		const id = await store.move(movedTo, entry.from);
		if (id) {
			await retarget(undos, entry.summary.id, id);
		}

		void updateCount(entry.from);
		if (entry.to) {
			void updateCount(entry.to);
		}

		const text = entry.action === "archive"
			? "Unarchived."
			: entry.action === "delete"
			? "Restored from Trash."
			: `Moved back to ${entry.from.name}.`;
		if (here().path !== entry.from.path) {
			return {text};
		}

		return {
			text,
			restored: id
				? {summary: {...entry.summary, id}, index: entry.index}
				: null,
		};
	};

	const undo = async () => {
		const last = undos.pop();
		if (!last) {
			say("Nothing to undo.");
			return;
		}

		if (last.kind === "send") {
			unsend(last.id);
			return;
		}

		if (last.kind === "discard") {
			compose(last.draft);
			pristine = "";
			say("Draft back.");
			return;
		}

		const entries = last.kind === "group" ? last.entries : [last];
		let text = "";
		const restored: Array<{summary: Summary; index: number}> = [];
		let stale = false;
		for (const entry of entries) {
			if (
				entry.kind === "group" ||
				entry.kind === "send" ||
				entry.kind === "discard"
			) {
				continue;
			}

			const result = await undoOne(entry);
			text = result.text;
			if (result.restored) {
				restored.push(result.restored);
			} else if (result.restored === null) {
				stale = true;
			}
		}

		say(text);
		if (entries.some((entry) =>
			entry.kind === "move" && entry.from.role === "drafts")) {
			void loadDrafts();
		}

		if (stale) {
			await refreshList();
			return;
		}

		if (restored.length) {
			refresh(() => {
				summaries = putBack(summaries, restored);
				move(
					visible().findIndex((row) =>
						findThread(row).here.includes(restored[0].summary)),
				);
			});
		}
	};

	const draftIsUnchanged = () => !draft || fingerprint(draft) === pristine;

	const save = (close: boolean): Promise<void> => {
		const saved = draft;
		if (!saved) {
			return Promise.resolve();
		}

		if (signing !== null) {
			keepSignature(close);
			return Promise.resolve();
		}

		// Closing says so where "Saved to Drafts." will go; the title bar
		// still glows while it saves.
		if (close) {
			closeCompose();
			say("Saving to Drafts…");
		}

		begin("save", close ? "" : "Saving draft");
		book.keep(saved);
		touchDrafts();
		const run = saving.then(async () => {
			const outgoing = await buildMessage(saved, config.from, clock());
			const previous = saved.saved;
			saved.saved =
				await store.save(
					"drafts",
					outgoing.copy ?? outgoing.raw,
					outgoing.messageId,
				) ?? "";
			saved.savedAt = clock();
			book.settle(saved);
			if (draft === saved) {
				pristine = fingerprint(saved);
			}

			if (previous) {
				await store.discard(previous).catch(() => undefined);
			}

			await refreshFolders("drafts");
			say("Saved to Drafts.");
		});
		saving = run.catch(() => undefined);
		void saving.then(() => end("save"));
		return run.catch((error: unknown) => {
			if (close && !draft) {
				compose(saved);
			}

			fail(error);
		});
	};

	const closeEditor = () => {
		if (draftIsUnchanged()) {
			closeCompose();
		} else {
			save(true).catch(fail);
		}
	};

	const commands: Record<string, (arg: string, bang: boolean) => unknown> = {
		q: (_, bang) => {
			if (view === "list") {
				props.onquit();
			} else if (draft && !bang && !draftIsUnchanged()) {
				say(markKeys("E37: No write since last change (add `!` to discard)"));
			} else if (draft) {
				closeCompose(!bang);
			} else {
				back();
			}
		},
		qa: () => props.onquit(),
		send: () => send(),
		w: () => save(false),
		wq: () => save(true),
		x: () => save(true),
		compose: () => compose(sign(emptyDraft())),
		signature: (arg) => editSignature(arg),
		reply: () => reply(),
		archive: () => act("archive"),
		delete: () => askDelete(),
		unread: () => act("unread"),
		star: () => star(),
		unsubscribe: () => askUnsubscribe(),
		refresh: () => checkMail(),
		folder: (name) => goTo(name),
		from: (arg) => fromCommand(arg),
		help: () => refresh(() => help = true),
		settings: () => openSettings(),
		account: (arg) => accountCommand(arg),
	};
	commands.quit = commands.q;
	commands.c = commands.compose;
	commands.r = commands.reply;
	commands.cd = commands.folder;
	commands.h = commands.help;
	commands.set = commands.settings;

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
				.indexOf(row) + windowStart
			: -1;
	};

	const onlistscroll = (ev: Event) => {
		const list = ev.currentTarget as HTMLElement;
		line ||= lineHeight(document.body);
		const top = indexAtLine(Math.floor(list.scrollTop / line));
		if (top < windowStart || top + rows() > windowEnd) {
			refresh();
		}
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
		if (view === "message" || view === "opening") {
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

		if (name === "toggle-sidebar") {
			if (window.matchMedia(DOCKED).matches) {
				foldersHidden = !foldersHidden;
				config.hideFolders = foldersHidden;
				if (config.statePath) {
					void saveState(config.statePath, {hideFolders: foldersHidden})
						.catch(fail);
				}

				if (foldersHidden && focus === "folders") {
					focusList();
				}
			} else if (focus === "folders") {
				focusList();
			} else {
				focus = "folders";
				cursor = folder;
			}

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
			case "open-elsewhere":
				void openElsewhere().catch(fail);
				break;
			case "archive":
			case "unread":
			case "read":
			case "spam":
				void act(name).catch(fail);
				break;
			case "star":
				void star().catch(fail);
				break;
			case "pick":
				pick(n);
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
				compose(sign(emptyDraft()));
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
				prompt = {kind: "/", value: filter};
				break;
			case "command":
				prompt = {kind: ":", value: ""};
				break;
			case "clear":
				if (picked.size) {
					picked.clear();
				} else if (filter) {
					clearSearch();
				} else {
					move(0);
				}

				notice = "";
				break;
			case "quit":
				props.onquit();
				break;
			default:
				if (name.startsWith("account-")) {
					goToAccount(Number(name.slice("account-".length)));
				}
		}
	};

	let lastInDock = null as HTMLElement | null;
	const switchPane = () => {
		const focused = document.activeElement as HTMLElement | null;
		const dock = document.querySelector<HTMLElement>(".dock");
		if (!dock) {
			return;
		}

		if (focused && dock.contains(focused)) {
			lastInDock = focused;
			const target =
				document.querySelector<HTMLElement>(".pager .email.active .headers") ??
				document.querySelector<HTMLElement>(".pager .scroller") ??
				document.querySelector<HTMLElement>(".view > .list");
			target?.focus();
		} else {
			const target = lastInDock && dock.contains(lastInDock)
				? lastInDock
				: dock.querySelector<HTMLElement>(".text");
			target?.focus();
		}
	};

	const onkeydown = (ev: Event) => {
		if (ev.defaultPrevented || prompt) {
			return;
		}

		const key = keyName(ev as KeyboardEvent);
		if (settings && key !== "<C-c>" && key !== "<C-q>") {
			ev.preventDefault();
			const open = settings;
			refresh(() => open.feed(key));
			return;
		}
		if (key === "<C-g>" && !draft && outbox.waiting.length) {
			ev.preventDefault();
			outbox.sendNow();
			return;
		}

		if (key === "<C-w>" && (draft || view === "message")) {
			ev.preventDefault();
			if (draft) {
				switchPane();
			} else {
				openDraft();
			}

			return;
		}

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
			const box = document.querySelector<HTMLElement>(".help");
			const by: Record<string, number> = {
				j: 1,
				"<Down>": 1,
				k: -1,
				"<Up>": -1,
				"<C-d>": 10,
				"<C-u>": -10,
			};
			if (key === "?" || key === "<Esc>" || key === "q") {
				refresh(() => help = false);
			} else if (box && by[key]) {
				box.scrollTop += by[key] * lineHeight(box);
			}

			return;
		}

		if (view === "opening") {
			ev.preventDefault();
			if (key === "q" || key === "<Esc>") {
				back();
			} else {
				// Typed ahead: the key goes to the conversation once it's open,
				// and nowhere if it never opens.
				const row = opening;
				const {key: name, ctrlKey, altKey, metaKey, shiftKey} =
					ev as KeyboardEvent;
				void whenOpen?.then(async () => {
					// After the conversation is drawn, where its keys work.
					await new Promise((resolve) => setTimeout(resolve));
					if (
						view === "message" &&
						opened &&
						row &&
						opened.thread.messages.some((each) => each.id === row.id)
					) {
						const typed = new Event("keydown", {
							bubbles: true,
							cancelable: true,
						});
						(document.activeElement ?? document.body).dispatchEvent(
							Object.assign(typed, {
								key: name,
								ctrlKey,
								altKey,
								metaKey,
								shiftKey,
							}),
						);
					}
				}, () => undefined);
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

		const target = ev.target as HTMLElement | null;
		if (isTyping(ev) || (target && target.closest(".dock"))) {
			return;
		}

		reader = focus === "folders" ? folderReader : listReader;
		const pending = reader.buffer;
		const command = reader.feed(key);
		if (!command && !reader.buffer && !pending) {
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
			const {kind, value, sender} = prompt;
			refresh(() => {
				prompt = null;
				if (kind === "/" && !value.trim()) {
					clearSearch();
				}
			});
			if (kind === "/" && value.trim()) {
				clearTimeout(searchTimer);
				void pullIn(value.trim()).catch(fail);
			}
			if (kind === ":") {
				execute(value);
			} else if (kind === "move") {
				void moveCurrent(value).catch(fail);
			} else if (kind === "go") {
				goTo(value);
			} else if (kind === "password" && sender) {
				void saveSender(sender, value).catch(fail);
			}
		} else if (key === "<Esc>" || (key === "<BS>" && !input.value)) {
			ev.preventDefault();
			refresh(() => {
				if (prompt?.kind === "/") {
					clearSearch();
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
					setFilter(value);
				}
			}
		});
	};

	const onpagercommand = (name: string) => {
		if (name === "reply" || name === "reply-all" || name === "forward") {
			void reply(name).catch(fail);
		} else if (name === "delete") {
			const focused = document.activeElement as HTMLElement | null;
			if (focused && focused.closest(".draft-entry")) {
				askDeleteDraft();
			} else {
				askDelete();
			}
		} else if (name === "undo") {
			void undo().catch(fail);
		} else if (name === "unsubscribe") {
			void askUnsubscribe().catch(fail);
		} else if (name === "open-elsewhere") {
			void openElsewhere().catch(fail);
		} else if (name === "archive" || name === "unread" || name === "spam") {
			void act(name).catch(fail);
		} else if (name === "star") {
			void star().catch(fail);
		} else if (name === "move") {
			refresh(() => prompt = {kind: "move", value: ""});
		} else if (name === "images") {
			toggleImages();
		} else if (name === "allow-images") {
			toggleAllowImages();
		} else if (name === "refresh") {
			void checkMail().catch(fail);
		} else if (name === "help") {
			refresh(() => help = true);
		} else if (name === "next-message" || name === "previous-message") {
			if (!opened) {
				return;
			}

			const next = opened.active + (name === "next-message" ? 1 : -1);
			if (next < 0) {
				say("This is the oldest email in the conversation.");
			} else if (next >= opened.emails.length) {
				say(
					opened.emails.length > 1
						? "This is the newest email in the conversation."
						: "This conversation has one email.",
				);
			} else {
				void activate(next, true).catch(fail);
			}
		} else if (
			name === "next-conversation" || name === "previous-conversation"
		) {
			const step = name === "next-conversation" ? 1 : -1;
			const index = view === "opening" && opening
				? visible().indexOf(opening)
				: opened ? visible().indexOf(openedRow(opened)) : selected;
			const next = (index >= 0 ? index : selected) + step;
			if (next < 0 || next >= visible().length) {
				say(step > 0 ? "No older conversations." : "No newer conversations.");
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
	// Before the listeners that copy or cancel a send, so they never see a
	// second Ctrl+C, which quits.
	let interrupted = -Infinity;
	const quitOnTwice = (ev: Event) => {
		const now = performance.now();
		if (now - interrupted < TWICE_MS) {
			ev.stopImmediatePropagation();
			ev.preventDefault();
			void props.onquit();
		}

		interrupted = now;
	};
	window.addEventListener("beforeunload", quitOnTwice);
	const stopCopying = copyOnInterrupt(
		window,
		(copying) => {
			copying.then(() => say("Copied."), fail);
		},
		props.clipboard,
	);
	const sendBeforeClosing = (ev: Event) => {
		const last = outbox.waiting.at(-1);
		if (!ev.defaultPrevented && !draft && last) {
			ev.preventDefault();
			forgetSend(last.id);
			unsend(last.id);
			return;
		}

		// Quitting this way first keeps the draft and sends what is waiting.
		if (
			!ev.defaultPrevented && (outbox.pending || (draft && !draftIsUnchanged()))
		) {
			ev.preventDefault();
			void props.onquit();
		}
	};
	window.addEventListener("beforeunload", sendBeforeClosing);
	props.beforequit?.(async () => {
		quitting = true;
		// Ctrl+C, Ctrl+Q and :qa keep what is being written.
		if (draft && !draftIsUnchanged()) {
			await save(true);
		}

		if (outbox.pending) {
			say("Sending before quitting…");
		}

		await outbox.flush();
	});
	const draftLeftovers = async () => {
		let filed = 0;
		for (const {id, outgoing} of await outbox.restore()) {
			const saved = await store
				.save("drafts", outgoing.copy ?? outgoing.raw, outgoing.messageId)
				.then(() => true, () => false);
			if (saved) {
				outbox.release(id);
				filed++;
			}
		}

		if (filed) {
			await refreshFolders("drafts").catch(() => undefined);
			say(
				filed === 1
					? "Unsent email moved to Drafts."
					: `${filed} unsent emails moved to Drafts.`,
			);
		}
	};
	void draftLeftovers().catch(fail);
	const unstray = onStrayError(say);
	this.cleanup(() => {
		unstray();
		unwatch?.();
		clearTimeout(searchTimer);
		outbox.dispose();
		window.removeEventListener("beforeunload", sendBeforeClosing);
		window.removeEventListener("beforeunload", quitOnTwice);
		stopCopying();
		clearTimeout(blockedTimer);
		clearTimeout(prefetchTimer);
		clearTimeout(browseTimer);
		document.removeEventListener("keydown", onkeydown);
		window.removeEventListener("resize", onresize);
	});

	const takeFolders = (fresh: Folder[]) => {
		const open = folders[folder]?.path;
		const at = (path: string | undefined) =>
			Math.max(0, fresh.findIndex((each) => each.path === path));
		const kept = fresh.some((each) => each.path === open);
		refresh(() => {
			cursor = at(folders[cursor]?.path);
			folders = fresh;
			folder = at(open);
		});
		return kept;
	};

	void (async () => {
		const cached = store.cachedFolders
			? await store.cachedFolders().catch(() => [])
			: [];
		if (cached.length) {
			folders = cached;
			void loadFolder(0).catch(fail);
			if (!takeFolders(await store.folders())) {
				await loadFolder(0);
			}
		} else {
			folders = await store.folders();
		}

		if (folders.length) {
			if (!cached.length) {
				await loadFolder(0);
			}

			await checkMail().catch(fail);
			for (const each of folders) {
				await updateCount(each);
			}

			gatherContacts();
		} else {
			refresh(() => {
				loading = false;
				notice = `No mail in ${store.name}. ${
					markKeys("Press `c` to write some.")
				}`;
			});
		}
	})().catch(fail);

	let side: HTMLElement | null = null;
	const revealSetting = () => {
		if (settings) {
			document
				.querySelector<HTMLElement>(".settings .setting.cursor")
				?.scrollIntoView({block: "nearest"});
		}
	};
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
		const docked = window.matchMedia(DOCKED).matches && !foldersHidden;
		const shownSettings = settings as Settings | null;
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
		line ||= lineHeight(document.body);
		const listElement = document.querySelector<HTMLElement>(".list");
		const top = listElement
			? indexAtLine(Math.floor(listElement.scrollTop / line))
			: 0;
		const {starts, labels, total} = layout(list);
		const chunks = splitIntoChunks(list);
		const firstChunk = Math.max(
			0,
			Math.floor((Math.min(top, selected) - rows()) / CHUNK),
		);
		const lastChunk = Math.min(
			chunks.length,
			Math.floor((Math.max(top + rows(), selected) + rows()) / CHUNK) + 1,
		);
		windowStart = firstChunk * CHUNK;
		windowEnd = Math.min(list.length, lastChunk * CHUNK);
		const inWindow = new Set(
			chunks.slice(firstChunk, lastChunk).map((rows) => rows[0].id),
		);
		for (const key of drawn.keys()) {
			if (!inWindow.has(key)) {
				drawn.delete(key);
			}
		}
		this.after(revealCursor);
		this.after(revealSetting);
		this.after(prefetch);
		this.after(revealSelected);
		if (prompt) {
			this.after(
				() => document.querySelector<HTMLElement>(".prompt input")?.focus(),
			);
		}

		for (const id of leaving.keys()) {
			if (!outbox.waiting.some((entry) => entry.id === id)) {
				leaving.delete(id);
			}
		}

		const activity = outbox.waiting.length
			? (
				<Countdown
					label="Sending"
					until={outbox.waiting[0].sendAt}
					total={(config.sendDelay ?? 10) * 1000}
				/>
			)
			: (
				<Activity
					label={loading
						? `Loading ${here()?.name ?? "mail"}`
						: [...busy.values()].filter(Boolean).at(-1) ?? ""}
				/>
			);
		yield (
			<div class="app">
				<Glow
					class={docked && view === "list" ? "titlebar docked" : "titlebar"}
					busy={loading || busy.size > 0 || view === "opening"}
				>
					<span class="name">riposte</span>
					<span class="account">{parseAddress(config.from)}</span>
					<span class="where" onclick={ontitleclick}>
						{shownSettings
							? "Settings"
							: folders[folder] ? folders[folder].name : ""}
					</span>
					{filter.trim() && view === "list" && (
						<span class="search">{`“${filter.trim()}”`}</span>
					)}
					{(view === "message" && opened ? plainFor(opened) : plain) && (
						<span class="mode">plain text</span>
					)}
					<span class="count">
						{draft
							? draft.savedAt
								? `saved ${draft.savedAt.toTimeString().slice(0, 5)}`
								: draft.saved ? "saved" : "not saved yet"
							: loading
							? ""
							: pickedRows().length
							? `${pickedRows().length} selected`
							: filter.trim() && view === "list"
							? `${list.length} ${list.length === 1 ? "match" : "matches"}`
							: `${
								folders[folder] ? counts.get(folders[folder].path) ?? unread : unread
							} unread`}
					</span>
				</Glow>
				{shownSettings && (
					<div class="settings-page">{shownSettings.view()}</div>
				)}
				<div class={shownSettings ? "main hidden" : "main"}>
					{view === "list" &&
						(focus === "folders" ||
							docked ||
							listReader.leadsTo((name) => name.startsWith("go-"))) &&
						(
							<div
								class={docked ? "side docked" : "side"}
								onclick={onfolderclick}
								ref={(el: HTMLElement) => side = el}
							>
								{folders.map((f, i) => {
									const classes = ["item"];
									if (i === folder) {
										classes.push("current");
									}

									if (i === cursor && focus === "folders") {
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
									tabindex="-1"
									onmousedown={onlistmousedown}
									onclick={onlistclick}
									ondblclick={onlistdblclick}
									onscroll={onlistscroll}
								>
									{loading && !list.length && (
										<div class="empty">Loading…</div>
									)}
									{!loading && !list.length && (
										<div class="empty">
											{!filter.trim()
												? "No messages."
												: busy.has("search")
												? "Searching…"
												: `Nothing matches “${filter.trim()}”.`}
										</div>
									)}
									{windowStart > 0 && (
										<div
											class="spacer"
											style={`height: ${starts[windowStart] * line}px`}
										/>
									)}
									{chunks.slice(firstChunk, lastChunk).map((rows, i) => {
										const start = (firstChunk + i) * CHUNK;
										const at = selected - start;
										const data = rows.map(describe);
										const days = labels.slice(start, start + rows.length);
										const shape =
											data
												.map((row, i) =>
													`${days[i] ?? ""}|${row.summary.id}${row.unread ? "*" : ""}${
														row.starred ? "s" : ""
													}${row.picked ? "x" : ""}${
														row.summary.draft ? "d" : ""
													}${row.replyDraft ? "r" : ""}${row.count}${row.names}${
														row.date?.getTime() ?? ""
													}${i === at ? "<" : ""}`,
												)
												.join(" ") + filter;
										const key = rows[0].id;
										const same = drawn.get(key) === shape;
										drawn.set(key, shape);
										return (
											<Rows
												key={key}
												copy={same}
												rows={data}
												days={days}
												selected={at}
												now={clock()}
											/>
										);
									})}
									{windowEnd < list.length && (
										<div
											class="spacer"
											style={`height: ${(total - starts[windowEnd]) * line}px`}
										/>
									)}
								</div>
								<div class="list-status">
									<span class="notice">{showKeys(notice)}</span>
									<span class="spacer" />
									{activity}
									{filter && (<span class="pending">/{filter}</span>)}
									{reader.buffer &&
									(<span class="pending">{reader.buffer}</span>)}
									<span>
										{list.length ? `${selected + 1}/${list.length}` : ""}
									</span>
								</div>
								{draft && (
									<div class="dock">
										<Compose
											key={draft}
											draft={draft}
											from={config.from}
											identities={identities}
											window={window}
											keys={document}
											contacts={contacts}
											inline
											onsend={() => send().catch(fail)}
											onsave={() => save(false).catch(fail)}
											onclose={closeEditor}
											ondelete={askDeleteWriting}
										/>
									</div>
								)}
							</>
						)}
						{view === "opening" && opening && (() => {
							const thread = findThread(opening);
							const latest = thread.latest;
							return (
								<Skeleton
									subject={latest.subject}
									from={latest.from}
									date={latest.date}
									activity={activity}
									emails={thread.messages
										.map((summary, i) => ({
											key: messageKey(summary.messageId) || String(i),
											from: isMine(summary) ? "me" : summary.from,
											date: summary.date,
										}))}
								/>
							);
						})()}
						{view === "message" && opened && (
							<Pager
								key={opened.thread}
								bindings={bindingsFor("reader", keyOverrides)}
								emails={opened.emails.map((email, i) => ({
									key: messageKey(email.summary.messageId) || String(i),
									from: isMine(email.summary) ? "me" : email.summary.from,
									date: email.summary.date,
									snippet: snippets.get(email.summary.id) ?? "",
									open: email.open && !!email.shown,
									message: email.shown?.message,
									mail: email.shown?.mail,
									plainMail: email.shown?.plainMail,
									plain: email.shown ? plainFor(email.shown) : false,
									active: i === opened!.active,
								}))}
								reveal={opened.reveal}
								draft={draft ? null : draftView()}
								notice={notice}
								activity={activity}
								composer={draft && (
									<Compose
										key={draft}
										draft={draft}
										from={config.from}
										identities={identities}
										window={window}
										keys={document}
										contacts={contacts}
										inline
										onsend={() => send().catch(fail)}
										onsave={() => save(false).catch(fail)}
										onclose={closeEditor}
										ondelete={askDeleteWriting}
									/>
								)}
								onopendraft={openDraft}
								onactivate={activateOnFocus}
								message={opened.message}
								mail={opened.mail}
								plainMail={opened.plainMail}
								plain={plainFor(opened)}
								trusted={trustedServers(config.imap?.host)}
								ontoggleplain={toggleShown}
								blocked={blocked.size}
								allowed={opened.allowed && opened.images && loaded.size
									? parseAddress(opened.message.from)
									: undefined}
								keys={document}
								onquit={() => draft ? closeEditor() : back()}
								oncommand={onpagercommand}
								onmailto={(fields: MailtoFields) =>
									compose(sign({...emptyDraft(), ...fields}))}
							/>
						)}
						{outbox.waiting
							.filter((entry) => leaving.has(entry.id))
							.map((entry) => (
								<Leaving
									key={entry.id}
									to={entry.draft.to.trim().replace(/,$/, "")}
									subject={entry.draft.subject}
									body={writtenPart(entry.draft.body)}
									rows={leaving.get(entry.id)!}
									sendAt={entry.sendAt}
									total={(config.sendDelay ?? 10) * 1000}
								/>
							))}
					</div>
				</div>
				{view === "opening" && notice && (
					<div class="prompt notice">
						<span>{showKeys(notice)}</span>
					</div>
				)}
				{confirming && (
					<div class="prompt confirm">
						<span>{showKeys(confirming.text)}</span>
					</div>
				)}
				{help && (
					<HelpView
						help={helpFor(
							draft ? "compose" : view === "list" ? "list" : "message",
							keyOverrides,
							props.accounts ? props.accounts.list().length : 1,
						)}
					/>
				)}
				{prompt && (
					<div class="prompt">
						<span>
							{prompt.sender
								? `Password for ${prompt.sender.smtp.user} at ${prompt.sender.smtp.host}: `
								: PROMPT_LABELS[prompt.kind]}
						</span>
						<input
							type={prompt.kind === "password" ? "password" : "text"}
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

export function makeSnippet(text: string): string {
	return text
		.split(/\r?\n/)
		.filter((line) => !/^\s*>/.test(line) && !/wrote:\s*$/i.test(line))
		.join(" ")
		.replace(/\*\*|__/g, "")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 160);
}

function splitIntoChunks(list: Summary[]): Summary[][] {
	const chunks: Summary[][] = [];
	for (let start = 0; start < list.length; start += CHUNK) {
		chunks.push(list.slice(start, start + CHUNK));
	}

	return chunks;
}

interface RowData {
	summary: Summary;
	names: string;
	count: number;
	unread: boolean;
	starred: boolean;
	picked: boolean;
	date: Date | null;
	replyDraft: boolean;
	terms?: {from: string[]; subject: string[]};
	where?: string;
}

function marked(text: string, terms: string[] | undefined): Children {
	if (!terms?.length) {
		return text;
	}

	return highlight(text, terms).map((part) =>
		part.match ? <span class="match">{part.text}</span> : part.text);
}

function Rows(
	{rows, days, selected, now}: {
		rows: RowData[];
		days: Array<string | null>;
		selected: number;
		now: Date;
	},
): Element {
	return (
		<>
			{rows.map((row, i) => (
				<>
					{days[i] && (
						<div key={`day ${row.summary.id}`} class="day">
							<span class="label">{`── ${days[i]}`}</span>
							<span class="rule">{"─".repeat(400)}</span>
						</div>
					)}
					<Row
						key={row.summary.id}
						row={row}
						selected={i === selected}
						now={now}
					/>
				</>
			))}
		</>
	);
}

function Row(
	{row, selected, now}: {row: RowData; selected: boolean; now: Date},
): Element {
	const {summary} = row;
	const classes = ["row"];
	if (row.unread) {
		classes.push("unread");
	}

	if (selected) {
		classes.push("selected");
	}

	if (row.starred) {
		classes.push("starred");
	}

	if (row.picked) {
		classes.push("picked");
	}

	// One column says the most the row has to say: selected, then starred,
	// then unread, which the bold row says as well.
	const flag = row.picked ? "✓" : row.starred ? "★" : row.unread ? "●" : "";
	return (
		<div class={classes.join(" ")}>
			<span class="flag">{flag}</span>
			<span class="from">
				<span class="name">{marked(row.names, row.terms?.from)}</span>
				{row.count > 1 && <span class="count">{`(${row.count})`}</span>}
				{row.replyDraft && <span class="draft">Draft</span>}
			</span>
			<span class="subject">
				{row.where && <span class="where">{row.where}</span>}
				{summary.draft && <span class="draft">Draft </span>}
				{marked(summary.subject, row.terms?.subject)}
			</span>
			<span class="date">{formatDate(row.date, now)}</span>
		</div>
	);
}

const WEEKDAY_FORMAT = new Intl.DateTimeFormat("en-US", {
	weekday: "long",
	month: "short",
	day: "numeric",
});
const WEEKDAY_YEAR_FORMAT = new Intl.DateTimeFormat("en-US", {
	weekday: "long",
	month: "short",
	day: "numeric",
	year: "numeric",
});

export function dayLabel(date: Date | null, now = new Date()): string {
	if (!date) {
		return "No date";
	}

	const yesterday = new Date(now);
	yesterday.setDate(now.getDate() - 1);
	if (date.toDateString() === now.toDateString()) {
		return "Today";
	}

	if (date.toDateString() === yesterday.toDateString()) {
		return "Yesterday";
	}

	return date.getFullYear() === now.getFullYear()
		? WEEKDAY_FORMAT.format(date)
		: WEEKDAY_YEAR_FORMAT.format(date);
}

const DAY_FORMAT = new Intl.DateTimeFormat("en-US", {
	month: "short",
	day: "numeric",
});
const MONTH_FORMAT = new Intl.DateTimeFormat("en-US", {
	month: "short",
	year: "numeric",
});

/**
 * Puts rows back at the places they were taken from, earliest place first,
 * or by date where the place isn't known.
 */
export function putBack(
	list: Summary[],
	rows: Array<{summary: Summary; index: number}>,
): Summary[] {
	const next = [...list];
	const placed = [...rows].sort((a, b) => a.index - b.index);
	for (const {summary, index} of placed) {
		if (index < 0) {
			const time = summary.date?.getTime() ?? 0;
			const at = next.findIndex((other) => (other.date?.getTime() ?? 0) < time);
			next.splice(at < 0 ? next.length : at, 0, summary);
		} else {
			next.splice(Math.min(index, next.length), 0, summary);
		}
	}

	return next;
}

/**
 * A row's date: the time for today and yesterday, whose rows sit under a
 * header naming the day, and the day or month for older ones.
 */
export function formatDate(date: Date | null, now = new Date()): string {
	if (!date) {
		return "";
	}

	const yesterday = new Date(now);
	yesterday.setDate(now.getDate() - 1);
	if (
		date.toDateString() === now.toDateString() ||
		date.toDateString() === yesterday.toDateString()
	) {
		return date.toTimeString().slice(0, 5);
	}

	if (date.getFullYear() === now.getFullYear()) {
		return DAY_FORMAT.format(date);
	}

	return MONTH_FORMAT.format(date);
}
