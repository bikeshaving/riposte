import {renderer} from "@b9g/crank/dom";
import {
	TermDOM,
	type TermDOMOptions,
	type TerminalTransport,
} from "@b9g/termdom";

import {HELP_STYLE, HelpView} from "./app.tsx";
import {removeOpened} from "./attachments.ts";
import type {ClipboardOptions} from "./clipboard.ts";
import {
	type Bindings,
	bindingsFor,
	helpGroups,
	keyName,
	type KeyOverrides,
} from "./keys.tsx";
import {
	MAIL_CELL,
	MAIL_POLICY,
	type MailLoads,
	type Message,
	serveMail,
} from "./message.ts";
import {Pager, PAGER_STYLE} from "./pager.tsx";
import {
	lineHeight,
	type ParserWindow,
	prepareMail,
	preparePlain,
} from "./render.tsx";

export interface PagerOptions {
	transport?: TerminalTransport;
	cellSize?: TermDOMOptions["cellSize"];
	remote?: boolean;
	bindings?: Bindings;

	/** The user's keys, as the settings page changed them. */
	keys?: KeyOverrides;

	/** Whether an email opens as plain text. */
	plain?: boolean;
	clipboard?: Partial<ClipboardOptions>;
	onopen?(url: URL): unknown;
}

/** What the reader can't do with no account and no mailbox behind it. */
const NEEDS_MAILBOX = [
	"next-message",
	"previous-message",
	"next-conversation",
	"previous-conversation",
	"reply",
	"reply-all",
	"forward",
	"archive",
	"delete",
	"spam",
	"move",
	"unread",
	"star",
	"unsubscribe",
	"undo",
	"allow-images",
	"open-elsewhere",
	"refresh",
];

export interface PagerSession {
	term: TermDOM;
	closed: Promise<void>;
}

export async function openPager(
	message: Message,
	options: PagerOptions = {},
): Promise<PagerSession> {
	const term = new TermDOM({
		transport: options.transport,
		cellSize: options.cellSize ?? MAIL_CELL,
		csp: MAIL_POLICY,
	});
	const blocked = new Set<string>();
	let show = () => {};
	const shown: MailLoads = {
		parts: message.inline ?? [],
		remote: !!options.remote,
		onblocked: (url: string) => {
			blocked.add(url);
			show();
		},
	};
	serveMail(term, () => shown);
	const {document, window} = term;
	let mail = prepareMail(window as unknown as ParserWindow, message, {
		remote: true,
	}).document;
	let made: Document | null | undefined;
	const plainMail = () =>
		made === undefined
			? (made = preparePlain(window as unknown as ParserWindow, message))
			: made;

	const style = document.createElement("style");
	style.textContent = `html, body, .app { height: 100%; }\n.app { display: flex; flex-direction: column; }${PAGER_STYLE}${HELP_STYLE}`;
	document.head.append(style);
	if (message.subject) {
		document.title = message.subject;
	}

	const app = document.createElement("div");
	app.className = "app";
	document.body.append(app);

	let resolveClosed!: () => void;
	const closed = new Promise<void>((resolve) => resolveClosed = resolve);
	const onquit = async () => {
		renderer.render(null, app);
		await term.dispose();
		await removeOpened().catch(() => undefined);
		resolveClosed();
	};

	document.addEventListener(
		"keydown",
		(ev: Event) => {
			const key = ev as KeyboardEvent;
			if (
				key.ctrlKey &&
				!key.altKey &&
				!key.metaKey &&
				key.key.toLowerCase() === "q"
			) {
				ev.preventDefault();
				ev.stopPropagation();
				void onquit();
			}
		},
		{capture: true},
	);

	const overrides = options.keys ?? {};
	const help = {
		groups: helpGroups("reader", overrides, NEEDS_MAILBOX).map((group) => ({
			...group,
			entries: group.entries.map((entry) =>
				entry.label === "back to the list" ? {...entry, label: "quit"} : entry),
		})),
	};
	let helping = false;

	// While the help is open its keys come first: they scroll it or close it.
	document.addEventListener(
		"keydown",
		(ev: Event) => {
			if (!helping) {
				return;
			}

			ev.preventDefault();
			ev.stopPropagation();
			const key = keyName(ev as KeyboardEvent);
			const box = document.querySelector(".help") as HTMLElement | null;
			const by: Record<string, number> = {j: 1, "<Down>": 1, k: -1, "<Up>": -1};
			if (key === "?" || key === "<Esc>" || key === "q") {
				helping = false;
				show();
			} else if (box && by[key]) {
				box.scrollTop += by[key] * lineHeight(box);
			}
		},
		{capture: true},
	);

	const toggleImages = () => {
		shown.remote = !shown.remote;
		blocked.clear();
		mail = prepareMail(window as unknown as ParserWindow, message, {
			remote: true,
		}).document;
		show();
	};

	const oncommand = (name: string) => {
		if (name === "images") {
			toggleImages();
		} else if (name === "help") {
			helping = true;
			show();
		}
	};

	show = () => renderer.render(
		(
			<>
				<Pager
					message={message}
					mail={mail}
					plainMail={plainMail}
					blocked={blocked.size}
					plain={options.plain}
					bindings={{...bindingsFor("reader", overrides), ...options.bindings}}
					keys={document}
					clipboard={options.clipboard ?? {}}
					onquit={onquit}
					oncommand={oncommand}
					onopen={options.onopen}
				/>
				{helping && <HelpView help={help} />}
			</>
		),
		app,
	);

	const attached = term.attach();
	show();
	const fullscreen = app.requestFullscreen();
	await attached;
	await fullscreen;
	return {term, closed};
}
