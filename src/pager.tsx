import type {Context, Element} from "@b9g/crank";

import {findText} from "./find.ts";
import {
	type Bindings,
	isTyping,
	keyName,
	KeyReader,
	PAGER_BINDINGS,
} from "./keys.ts";
import {
	decideLink,
	type MailtoFields,
	openExternal,
	parseMailto,
} from "./links.ts";
import {MESSAGE_VIEW_STYLE, MessageView} from "./message-view.tsx";
import type {Message} from "./message.ts";
import {lineHeight} from "./units.ts";

export const PAGER_STYLE = `
	${MESSAGE_VIEW_STYLE}
	.pager { display: flex; flex-direction: column; flex: 1; }
	.headers { padding: 0 1ch; border-bottom: 1px solid #444444; }
	.headers dt { display: inline; color: #808080; }
	.headers dd { display: inline; margin: 0; }
	.headers .subject { font-weight: bold; }
	.scroller { flex: 1; overflow: auto; }
	.version.hidden { display: none; }
	.status {
		display: flex;
		background-color: #262626;
		color: #9e9e9e;
		padding: 0 1ch;
	}
	.status .notice { color: #ffaf00; }
	.status .link { color: #5fafff; overflow: hidden; }
	.status .confirm { color: #000000; background-color: #ffd75f; overflow: hidden; }
	.status .spacer { flex: 1; }
	.status .pending { color: #ffd700; margin-right: 2ch; }
	.status .find { flex: 1; display: flex; color: #ffffff; }
	.status .find input { flex: 1; border: none; background-color: transparent; color: inherit; }
	.status .found { color: #ffffff; margin-right: 2ch; }
`;

export interface PagerProps {
	message: Message;
	mail: Document;
	plainMail?: Document | null;
	plain?: boolean;
	ontoggleplain?(): unknown;
	blocked: number;
	bindings?: Bindings;
	keys: EventTarget;
	onquit(): unknown;
	oncommand?(name: string): unknown;
	onopen?(url: URL): unknown;
	onmailto?(fields: MailtoFields): unknown;
}

export function *Pager(
	this: Context<PagerProps>,
	props: PagerProps,
): Generator<Element> {
	const reader = new KeyReader({...PAGER_BINDINGS, ...props.bindings});
	let scroller: HTMLElement | null = null;
	let line = 0;
	let host = null as Window | null;
	const onresize = () => line = 0;
	let position = "";
	let focusedLink = "";
	let pending = null as URL | null;
	let notice = "";
	let localPlain = false;
	let showPlain = false;
	let finding = false;
	let needle = "";
	let matches: Range[] = [];
	let current = -1;

	const view = () => {
		const mail =
			scroller && scroller.querySelector(".version:not(.hidden) mail-view");
		return mail && mail.shadowRoot;
	};

	const unselect = () => {
		const selection = scroller && scroller.ownerDocument.getSelection();
		if (selection) {
			selection.removeAllRanges();
		}
	};

	const show = (index: number) => {
		const range = matches[index];
		current = index;
		if (!range || !scroller) {
			return;
		}

		const selection = scroller.ownerDocument.getSelection();
		selection?.setBaseAndExtent(
			range.startContainer,
			range.startOffset,
			range.endContainer,
			range.endOffset,
		);
		const rect = range.getBoundingClientRect();
		const box = scroller.getBoundingClientRect();
		if (rect.top < box.top || rect.bottom > box.bottom) {
			scroller.scrollBy(
				0,
				rect.top - box.top - Math.floor((box.height - rect.height) / 3),
			);
		}
	};

	const search = (value: string) => {
		needle = value;
		const root = view();
		matches = root ? findText(root, value) : [];
		if (!matches.length) {
			current = -1;
			unselect();
			return;
		}

		const top = scroller ? scroller.getBoundingClientRect().top : 0;
		const below = matches.findIndex(
			(range) => range.getBoundingClientRect().top >= top,
		);
		show(below === -1 ? 0 : below);
	};

	const stopFinding = () => {
		finding = false;
		needle = "";
		matches = [];
		current = -1;
		unselect();
	};

	const step = (by: number) => {
		if (matches.length) {
			show((current + by + matches.length) % matches.length);
		}
	};

	const onfindkeydown = (ev: Event) => {
		const key = keyName(ev as KeyboardEvent);
		const input = ev.target as HTMLInputElement;
		if (key === "<CR>") {
			ev.preventDefault();
			this.refresh(() => {
				finding = false;
				if (!matches.length) {
					notice = needle ? `Not found: ${needle}` : "";
					needle = "";
				}
			});
		} else if (key === "<Esc>" || (key === "<BS>" && !input.value)) {
			ev.preventDefault();
			this.refresh(stopFinding);
		}
	};

	const onfindinput = (ev: Event) => {
		const value = (ev.target as HTMLInputElement).value;
		this.refresh(() => search(value));
	};

	const browse = (key: string) => {
		if (finding || !needle) {
			return false;
		}

		if (key === "n") {
			this.refresh(() => step(1));
		} else if (key === "N") {
			this.refresh(() => step(-1));
		} else if (key === "<Esc>") {
			this.refresh(stopFinding);
		} else {
			return false;
		}

		return true;
	};

	const onclick = (ev: Event) => {
		const link = linkIn(ev);
		const href = link && link.getAttribute("href");
		if (!href) {
			return;
		}

		ev.preventDefault();
		const decision = decideLink(href);
		this.refresh(() => {
			pending = null;
			notice = "";
			if (decision.action === "refuse") {
				notice = decision.reason;
			} else if (decision.action === "mailto") {
				if (props.onmailto) {
					props.onmailto(parseMailto(decision.url));
				} else {
					notice = "Open a mailbox with riposte to write mail";
				}
			} else {
				pending = decision.url;
			}
		});
	};

	const answer = (key: string) => {
		const url = pending;
		if (!url) {
			return false;
		}

		if (key === "y" || key === "<CR>") {
			this.refresh(() => {
				pending = null;
				notice = `Opened ${url.host}`;
			});
			(props.onopen ?? openExternal)(url);
			return true;
		}

		if (key === "n" || key === "<Esc>") {
			this.refresh(() => pending = null);
			return true;
		}

		return false;
	};

	const run = (name: string, count: number | null) => {
		if (!scroller) {
			return;
		}

		line ||= lineHeight(scroller);
		const rows = Math.max(1, Math.floor(scroller.clientHeight / line));
		const half = Math.max(1, Math.floor(rows / 2));
		const page = Math.max(1, rows - 1);
		const n = count ?? 1;
		switch (name) {
			case "down":
				scroller.scrollBy(0, n * line);
				break;
			case "up":
				scroller.scrollBy(0, -n * line);
				break;
			case "half-down":
				scroller.scrollBy(0, n * half * line);
				break;
			case "half-up":
				scroller.scrollBy(0, -n * half * line);
				break;
			case "page-down":
				scroller.scrollBy(0, n * page * line);
				break;
			case "page-up":
				scroller.scrollBy(0, -n * page * line);
				break;
			case "top":
				scroller.scrollTo(0, count === null ? 0 : (count - 1) * line);
				break;
			case "open-link": {
				const root = view();
				const active = root && root.activeElement;
				const link = active && active.closest<HTMLElement>("a[href]");
				if (link) {
					link.click();
					break;
				}

				const box = scroller.getBoundingClientRect();
				const first =
					root && Array.from(root.querySelectorAll<HTMLElement>("a[href]"))
						.find((candidate) => {
							const rect = candidate.getBoundingClientRect();
							return rect.height > 0 &&
								rect.bottom > box.top &&
								rect.top < box.bottom;
						});
				if (first) {
					first.focus();
				} else {
					notice = "No links on this screen.";
				}

				break;
			}
			case "toggle-plain":
				if (!props.plainMail) {
					notice = "This message has no other version.";
				} else if (props.ontoggleplain) {
					notice = props.plain ? "HTML" : "Plain text";
					props.ontoggleplain();
				} else {
					localPlain = !localPlain;
					notice = localPlain ? "Plain text" : "HTML";
				}

				break;
			case "find":
				finding = true;
				needle = "";
				matches = [];
				current = -1;
				break;
			case "bottom":
				scroller.scrollTo(
					0,
					count === null ? scroller.scrollHeight : (count - 1) * line,
				);
				break;
			default:
				props.oncommand?.(name);
				break;
		}
	};

	const onkeydown = (ev: Event) => {
		if (ev.defaultPrevented || isTyping(ev)) {
			return;
		}

		const key = keyName(ev as KeyboardEvent);
		if (answer(key) || browse(key)) {
			ev.preventDefault();
			return;
		}

		if (key === "<CR>" && focusedLink) {
			return;
		}

		if (notice) {
			this.refresh(() => notice = "");
		}

		const command = reader.feed(key);
		if (command || reader.buffer) {
			ev.preventDefault();
		}

		if (command?.name === "quit") {
			props.onquit();
			return;
		}

		this.refresh(() => command && run(command.name, command.count));
	};

	const onscroll = () => this.refresh();
	const onfocuschange = () => {
		if (this.isUnmounted) {
			return;
		}

		const host =
			scroller && scroller.querySelector(".version:not(.hidden) mail-view");
		const active = host && host.shadowRoot && host.shadowRoot.activeElement;
		const link = active && active.closest("a[href]");
		const next = link ? link.getAttribute("href") ?? "" : "";
		if (next !== focusedLink) {
			this.refresh(() => focusedLink = next);
		}
	};

	const onfocusout = () => setTimeout(onfocuschange);

	const attachScroller = (el: HTMLElement) => {
		scroller = el;
		host = el.ownerDocument.defaultView;
		host?.addEventListener("resize", onresize);
		el.addEventListener("click", onclick);
		el.addEventListener("focusin", onfocuschange);
		el.addEventListener("focusout", onfocusout);
	};

	const updatePosition = () => {
		if (!scroller) {
			return;
		}

		const max = scroller.scrollHeight - scroller.clientHeight;
		if (max <= 0) {
			position = "All";
		} else if (scroller.scrollTop <= 0) {
			position = "Top";
		} else if (scroller.scrollTop >= max) {
			position = "Bot";
		} else {
			position = `${Math.round((scroller.scrollTop / max) * 100)}%`;
		}
	};

	const watched = new WeakSet<ShadowRoot>();
	const onmount = () => {
		for (const host of scroller ? scroller.querySelectorAll("mail-view") : []) {
			const root = host.shadowRoot;
			if (root && !watched.has(root)) {
				watched.add(root);
				root.addEventListener("focusin", onfocuschange);
				root.addEventListener("focusout", onfocusout);
			}
		}

		void Promise.resolve().then(() => this.refresh(updatePosition));
	};

	const {keys} = props;
	keys.addEventListener("keydown", onkeydown);
	this.cleanup(() => {
		keys.removeEventListener("keydown", onkeydown);
		host?.removeEventListener("resize", onresize);
	});

	for (props of this) {
		const {message, blocked, plainMail} = props;
		const wanted = props.ontoggleplain ? !!props.plain : localPlain;
		if (!!plainMail && wanted !== showPlain) {
			showPlain = wanted;
			stopFinding();
			this.after(() => scroller?.scrollTo(0, 0));
		}

		updatePosition();
		if (finding) {
			this.after(() => {
				const input =
					scroller &&
					scroller.parentElement &&
					scroller.parentElement.querySelector<HTMLElement>(".find input");
				input?.focus();
			});
		}

		yield (
			<div class="pager">
				<dl class="headers">
					{message.from && (
						<div>
							<dt>From: </dt>
							<dd>{message.from}</dd>
						</div>
					)}
					{message.to && (
						<div>
							<dt>To: </dt>
							<dd>{message.to}</dd>
						</div>
					)}
					{message.cc && (
						<div>
							<dt>Cc: </dt>
							<dd>{message.cc}</dd>
						</div>
					)}
					{message.date && (
						<div>
							<dt>Date: </dt>
							<dd>{formatDate(message.date)}</dd>
						</div>
					)}
					{message.subject && (
						<div class="subject">
							<dt>Subject: </dt>
							<dd>{message.subject}</dd>
						</div>
					)}
				</dl>
				<div class="scroller" ref={attachScroller} onscroll={onscroll}>
					<div class={showPlain ? "version hidden" : "version"}>
						<MessageView mail={props.mail} onmount={onmount} />
					</div>
					{plainMail && (
						<div class={showPlain ? "version" : "version hidden"}>
							<MessageView mail={plainMail} onmount={onmount} />
						</div>
					)}
				</div>
				<div class="status">
					{finding && (
						<span class="find">
							<span>/</span>
							<input
								value={needle}
								onkeydown={onfindkeydown}
								oninput={onfindinput}
							/>
						</span>
					)}
					{!finding && needle && (
						<span class="found">
							{`/${needle}  ${current + 1}/${matches.length}`}
						</span>
					)}
					{!finding && pending && (
						<span class="confirm">{`Open ${pending.href} ? y/n`}</span>
					)}
					{!finding && !pending && notice && (
						<span class="notice">{notice}</span>
					)}
					{!finding && !needle && !pending && !notice && focusedLink && (
						<span class="link">{`→ ${focusedLink}`}</span>
					)}
					{!finding &&
						!needle &&
						!pending &&
						!notice &&
						!focusedLink &&
						!showPlain &&
						blocked > 0 &&
						(
							<span class="notice">
								{blocked} remote {blocked === 1
									? "resource"
									: "resources"} blocked
							</span>
						)}
					<span class="spacer" />
					{reader.buffer && (<span class="pending">{reader.buffer}</span>)}
					<span class="position">{position}</span>
				</div>
			</div>
		);
	}
}

function formatDate(date: string): string {
	const parsed = new Date(date);
	return Number.isNaN(parsed.getTime()) ? date : parsed.toLocaleString();
}

function linkIn(ev: Event): HTMLAnchorElement | null {
	for (const node of ev.composedPath()) {
		if ((node as HTMLElement).localName === "a") {
			return node as HTMLAnchorElement;
		}
	}

	return null;
}
