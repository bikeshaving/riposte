import {renderer} from "@b9g/crank/dom";
import {
	TermDOM,
	type TermDOMOptions,
	type TerminalTransport,
} from "@b9g/termdom";

import {mailPolicy, serveInline} from "./inline.ts";
import type {Bindings} from "./keys.ts";
import type {Message} from "./message.ts";
import {Pager, PAGER_STYLE} from "./pager.tsx";
import {type ParserWindow, prepare, preparePlain} from "./render.ts";

export interface PagerOptions {
	transport?: TerminalTransport;
	cellSize?: TermDOMOptions["cellSize"];
	remote?: boolean;
	bindings?: Bindings;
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
		cellSize: options.cellSize ?? "auto",
		csp: mailPolicy(options.remote),
	});
	serveInline(term, () => message.inline ?? []);
	const {document, window} = term;
	const {document: mail, blocked} = prepare(
		window as unknown as ParserWindow,
		message.html,
		{remote: options.remote},
	);
	const plainMail = preparePlain(window as unknown as ParserWindow, message);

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

	const attached = term.attach();
	renderer.render(
		(
			<Pager
				message={message}
				mail={mail}
				plainMail={plainMail}
				blocked={blocked.length}
				bindings={options.bindings}
				keys={document}
				onquit={onquit}
				onopen={options.onopen}
			/>
		),
		app,
	);
	const fullscreen = app.requestFullscreen();
	await attached;
	await fullscreen;
	return {term, closed};
}
