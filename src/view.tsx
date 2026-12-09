import {renderer} from "@b9g/crank/dom";
import {
	TermDOM,
	type TermDOMOptions,
	type TerminalTransport,
} from "@b9g/termdom";

import type {ClipboardOptions} from "./clipboard.ts";
import {MAIL_CELL, MAIL_POLICY, type MailLoads, serveMail} from "./inline.ts";
import {type Bindings, PAGER_BINDINGS} from "./keys.ts";
import type {Message} from "./message.ts";
import {Pager, PAGER_STYLE} from "./pager.tsx";
import {type ParserWindow, prepareMail, preparePlain} from "./render.ts";

export interface PagerOptions {
	transport?: TerminalTransport;
	cellSize?: TermDOMOptions["cellSize"];
	remote?: boolean;
	bindings?: Bindings;
	clipboard?: Partial<ClipboardOptions>;
	onopen?(url: URL): unknown;
}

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
	style.textContent = `html, body, .app { height: 100%; }\n.app { display: flex; flex-direction: column; }${PAGER_STYLE}`;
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

	const toggleImages = () => {
		shown.remote = !shown.remote;
		blocked.clear();
		mail = prepareMail(window as unknown as ParserWindow, message, {
			remote: true,
		}).document;
		show();
	};

	show = () => renderer.render(
		(
			<Pager
				message={message}
				mail={mail}
				plainMail={plainMail}
				blocked={blocked.size}
				bindings={{...PAGER_BINDINGS, ...options.bindings}}
				keys={document}
				clipboard={options.clipboard ?? {}}
				onquit={onquit}
				oncommand={(name: string) => name === "images" && toggleImages()}
				onopen={options.onopen}
			/>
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
