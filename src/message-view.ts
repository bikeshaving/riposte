import type {Context, Element} from "@b9g/crank";
import {jsx} from "@b9g/crank/standalone";

import {mountMessage} from "./render.ts";

export const MESSAGE_VIEW_STYLE = `
	mail-view { display: block; }
`;

export interface MessageViewProps {
	mail: Document;
	onmount?(): unknown;
}

export function *MessageView(
	this: Context<MessageViewProps>,
	props: MessageViewProps,
): Generator<Element> {
	let host: HTMLElement | null = null;
	let mounted: Document | null = null;
	for (props of this) {
		const {mail, onmount} = props;
		this.after(() => {
			if (host && mail !== mounted) {
				mountMessage(host, mail);
				mounted = mail;
				onmount?.();
			}
		});
		yield jsx`<mail-view ref=${(el: HTMLElement) => host = el} />`;
	}
}
