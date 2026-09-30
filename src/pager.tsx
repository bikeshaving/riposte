import type {Context, Element} from "@b9g/crank";

import {
	type Bindings,
	isTyping,
	keyName,
	KeyReader,
	PAGER_BINDINGS,
} from "./keys.ts";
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
	.status {
		display: flex;
		background-color: #262626;
		color: #9e9e9e;
		padding: 0 1ch;
	}
	.status .notice { color: #ffaf00; }
	.status .link { color: #5fafff; overflow: hidden; }
	.status .spacer { flex: 1; }
	.status .pending { color: #ffd700; margin-right: 2ch; }
`;

export interface PagerProps {
	message: Message;
	mail: Document;
	blocked: number;
	bindings?: Bindings;
	keys: EventTarget;
	onquit(): unknown;
	oncommand?(name: string): unknown;
}

export function *Pager(
	this: Context<PagerProps>,
	props: PagerProps,
): Generator<Element> {
	const reader = new KeyReader({...PAGER_BINDINGS, ...props.bindings});
	let scroller: HTMLElement | null = null;
	let position = "";
	let focusedLink = "";

	const run = (name: string, count: number | null) => {
		if (!scroller) {
			return;
		}

		const line = lineHeight(scroller);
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

		const command = reader.feed(keyName(ev as KeyboardEvent));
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
		const host = scroller && scroller.querySelector("mail-view");
		const active = host && host.shadowRoot && host.shadowRoot.activeElement;
		const link = active && active.closest("a[href]");
		const next = link ? link.getAttribute("href") ?? "" : "";
		if (next !== focusedLink) {
			this.refresh(() => focusedLink = next);
		}
	};

	const attachScroller = (el: HTMLElement) => {
		scroller = el;
		el.addEventListener("focusin", onfocuschange);
		el.addEventListener("focusout", () => setTimeout(onfocuschange));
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

	const onmount = () => {
		void Promise.resolve().then(() => this.refresh(updatePosition));
	};

	const {keys} = props;
	keys.addEventListener("keydown", onkeydown);
	this.cleanup(() => keys.removeEventListener("keydown", onkeydown));

	for (props of this) {
		const {message, blocked} = props;
		updatePosition();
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
					<MessageView mail={props.mail} onmount={onmount} />
				</div>
				<div class="status">
					{focusedLink && (<span class="link">{`→ ${focusedLink}`}</span>)}
					{!focusedLink && blocked > 0 && (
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
