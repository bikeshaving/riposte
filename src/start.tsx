import {renderer} from "@b9g/crank/dom";
import {
	TermDOM,
	type TermDOMOptions,
	type TerminalTransport,
} from "@b9g/termdom";

import {App, APP_STYLE, type AppProps} from "./app.tsx";
import {loadEditor} from "./compose.tsx";
import type {Config} from "./config.ts";
import {installGlobals} from "./globals.ts";
import type {Store} from "./store.ts";

export interface AppSession {
	term: TermDOM;
	closed: Promise<void>;
}

export interface AppOptions {
	transport?: TerminalTransport;
	cellSize?: TermDOMOptions["cellSize"];
}

export async function openApp(
	store: Store,
	config: Config,
	options: AppOptions = {},
): Promise<AppSession> {
	const term = new TermDOM({
		transport: options.transport,
		cellSize: options.cellSize ?? "auto",
	});
	const {document, window} = term;
	installGlobals(window);
	await loadEditor();

	const style = document.createElement("style");
	style.textContent = APP_STYLE;
	document.head.append(style);
	document.title = "riposte";
	const root = document.createElement("div");
	root.className = "root";
	document.body.append(root);

	let resolveClosed!: () => void;
	const closed = new Promise<void>((resolve) => resolveClosed = resolve);
	const onquit = async () => {
		renderer.render(null, root);
		await term.dispose();
		await store.close().catch(() => undefined);
		resolveClosed();
	};

	const attached = term.attach();
	renderer.render(
		(
			<App
				store={store}
				config={config}
				window={window as unknown as AppProps["window"]}
				document={document}
				onquit={onquit}
			/>
		),
		root,
	);
	const fullscreen = root.requestFullscreen();
	await attached;
	await fullscreen;
	return {term, closed};
}
