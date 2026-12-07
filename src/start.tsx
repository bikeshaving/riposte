import {renderer} from "@b9g/crank/dom";
import {
	TermDOM,
	type TermDOMOptions,
	type TerminalTransport,
} from "@b9g/termdom";

import {App, APP_STYLE, type AppProps} from "./app.tsx";
import {cachePath} from "./cache.ts";
import type {ClipboardOptions} from "./clipboard.ts";
import {loadEditor} from "./compose.tsx";
import {type AccountConfig, type Config, saveAccount} from "./config.ts";
import {installGlobals} from "./globals.ts";
import {IMAPStore} from "./imap.ts";
import {MAIL_CELL, MAIL_POLICY, type MailLoads, serveMail} from "./inline.ts";
import {storeSecret} from "./keychain.ts";
import {openExternal} from "./links.ts";
import {
	Onboarding,
	ONBOARDING_STYLE,
	type OnboardingProps,
} from "./onboarding.tsx";
import {statsDirectory, watchStats} from "./stats.ts";
import type {Store} from "./store.ts";
import {verifyAccount} from "./verify.ts";

export interface AppSession {
	term: TermDOM;
	closed: Promise<void>;
}

export type SetupSteps = Pick<
	OnboardingProps,
	"verify" | "storeSecret" | "saveAccount" | "openURL"
>;

export interface AppOptions {
	transport?: TerminalTransport;
	cellSize?: TermDOMOptions["cellSize"];
	setup?: Partial<SetupSteps>;
	createStore?(account: AccountConfig): Store;
	clipboard?: Partial<ClipboardOptions>;
	sending?: AppProps["sending"];
}

export async function openApp(
	initial: Store | null,
	config: Config,
	options: AppOptions = {},
): Promise<AppSession> {
	const term = new TermDOM({
		transport: options.transport,
		cellSize: options.cellSize ?? MAIL_CELL,
		csp: MAIL_POLICY,
	});
	const {document, window} = term;
	let shown: MailLoads = {parts: [], remote: false};
	serveMail(term, () => shown);
	let store = initial;
	const stopStats = options.transport
		? () => undefined
		: watchStats({
			document: document as unknown as Document,
			store: () => store,
		}, statsDirectory(process.env));
	installGlobals(window);
	await loadEditor();

	const style = document.createElement("style");
	style.textContent = APP_STYLE + ONBOARDING_STYLE;
	document.head.append(style);
	document.title = "riposte";
	const root = document.createElement("div");
	root.className = "root";
	document.body.append(root);

	let resolveClosed!: () => void;
	const closed = new Promise<void>((resolve) => resolveClosed = resolve);
	let beforeQuit = () => Promise.resolve();
	let quitting = false;
	const onquit = async () => {
		if (quitting) {
			return;
		}

		quitting = true;
		await beforeQuit().catch(() => undefined);
		stopStats();
		renderer.render(null, root);
		await term.dispose();
		await store?.close().catch(() => undefined);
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

	const showApp = (next: Store, settings: Config) => {
		store = next;
		renderer.render(
			(
				<App
					store={next}
					config={settings}
					window={window as unknown as AppProps["window"]}
					document={document}
					onshown={(loads: MailLoads) => shown = loads}
					clipboard={options.clipboard}
					sending={options.sending}
					onquit={onquit}
					beforequit={(flush: () => Promise<void>) => beforeQuit = flush}
				/>
			),
			root,
		);
	};

	const setup: SetupSteps = {
		verify: verifyAccount,
		storeSecret: (account, password) => storeSecret(account, password),
		saveAccount: (account) => saveAccount(account),
		openURL: (url) => openExternal(new URL(url)),
		...options.setup,
	};
	const createStore =
		options.createStore ??
		((account: AccountConfig) =>
			new IMAPStore(account.imap, {
				cache: cachePath(
					`${account.imap.user}@${account.imap.host}`,
					process.env,
				),
			}));

	const attached = term.attach();
	if (initial) {
		showApp(initial, config);
	} else {
		renderer.render(
			(
				<Onboarding
					keys={document}
					{...setup}
					onready={(account: AccountConfig) =>
						showApp(createStore(account), {...config, ...account})}
					onquit={onquit}
				/>
			),
			root,
		);
	}

	const fullscreen = root.requestFullscreen();
	await attached;
	await fullscreen;
	return {term, closed};
}
