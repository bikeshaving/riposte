import {renderer} from "@b9g/crank/dom";
import {
	TermDOM,
	type TermDOMOptions,
	type TerminalTransport,
} from "@b9g/termdom";

import {type AccountControl, App, APP_STYLE, type AppProps} from "./app.tsx";
import {removeOpened} from "./attachments.ts";
import type {ClipboardOptions} from "./clipboard.ts";
import {loadEditor} from "./compose.tsx";
import {
	type AccountConfig,
	accountId,
	type Config,
	deleteSecret,
	passwordCommand,
	removeAccount,
	saveAccount,
	storeSecret,
	useAccount,
} from "./config.ts";
import {deleteMail} from "./forget.ts";
import {IMAPStore} from "./imap.ts";
import {openExternal} from "./links.ts";
import {MAIL_CELL, MAIL_POLICY, type MailLoads, serveMail} from "./message.ts";
import {
	Onboarding,
	ONBOARDING_STYLE,
	type OnboardingProps,
} from "./onboarding.tsx";
import {verifyAccount} from "./sending.ts";
import {cachePath, type Store} from "./store.ts";

const NAMES = [
	"document",
	"window",
	"customElements",
	"HTMLElement",
	"Node",
	"Element",
	"Text",
	"NodeFilter",
	"Range",
	"Selection",
	"Event",
	"CustomEvent",
	"MutationObserver",
	"getComputedStyle",
];

export function installGlobals(window: object): void {
	for (const name of NAMES) {
		Object.defineProperty(globalThis, name, {
			value: (window as Record<string, unknown>)[name],
			configurable: true,
			writable: true,
		});
	}
}

export interface AppSession {
	term: TermDOM;
	closed: Promise<void>;
	// Quits as q does.
	close(): Promise<void>;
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
	open?: AppProps["open"];
	deleteSecret?(account: string): Promise<unknown>;

	/**
	 * Development instrumentation: called once the document exists, and the
	 * function it returns when the app quits. Releases never pass it.
	 */
	watch?(watched: {document: Document}): () => void;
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
	const stopWatching =
		options.watch?.({document: document as unknown as Document}) ??
		(() => undefined);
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
		stopWatching();
		renderer.render(null, root);
		await term.dispose();
		await store?.close().catch(() => undefined);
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

	// Incognito, an account added now keeps its password here, not in the
	// system's credential store, and isn't saved.
	const incognito = !!config.incognito;
	const passwords = new Map<string, string>();
	const setup: SetupSteps = {
		verify: verifyAccount,
		storeSecret: (account, password) => storeSecret(account, password),
		saveAccount: (account) => saveAccount(account),
		openURL: (url) => openExternal(new URL(url)),
		...options.setup,
		...incognito
			? {
				storeSecret: (account: string, password: string) => {
					passwords.set(account, password);
					return Promise.resolve();
				},
				saveAccount: () => Promise.resolve(),
			}
			: {},
	};
	const withPassword = (account: AccountConfig): AccountConfig => {
		const password = passwords.get(account.imap.user);
		if (password === undefined) {
			return account;
		}

		const kept = {password, passwordCommand: undefined};
		return {
			...account,
			imap: {...account.imap, ...kept},
			smtp: account.smtp.user === account.imap.user
				? {...account.smtp, ...kept}
				: account.smtp,
		};
	};
	const createStore =
		options.createStore ??
		((account: AccountConfig) =>
			new IMAPStore(account.imap, {
				cache: incognito ? null : cachePath(accountId(account), process.env),
			}));

	// The config the open App was given. The App writes the choices it
	// remembers into it, so a switch to another account starts from it.
	let current = config;
	let accounts = config.accounts ?? [];
	// Filled in below: it switches accounts by showing the App again.
	const holder: {control?: AccountControl} = {};
	const showApp = (next: Store, settings: Config) => {
		store = next;
		current = settings;
		renderer.render(
			(
				<App
					key={settings.imap ? accountId(settings as AccountConfig) : ""}
					store={next}
					config={settings}
					window={window as unknown as AppProps["window"]}
					document={document}
					onshown={(loads: MailLoads) => shown = loads}
					clipboard={options.clipboard}
					sending={options.sending}
					open={options.open}
					accounts={settings.offline ? undefined : holder.control}
					onquit={onquit}
					beforequit={(flush: () => Promise<void>) => beforeQuit = flush}
				/>
			),
			root,
		);
	};

	// Leaving an account sends what it has waiting, as quitting does, so
	// nothing waits on an account that isn't open.
	const leave = async () => {
		await beforeQuit().catch(() => undefined);
		beforeQuit = () => Promise.resolve();
	};

	const open = async (account: AccountConfig) => {
		const old = store;
		await leave();
		showApp(createStore(account), {
			...current,
			from: account.from,
			imap: account.imap,
			smtp: account.smtp,
			accounts,
		});
		if (old && old !== store) {
			await old.close().catch(() => undefined);
		}

		if (config.statePath) {
			await useAccount(config.statePath, accountId(account));
		}
	};

	const currentId = () =>
		current.imap ? accountId(current as AccountConfig) : "";

	const showOnboarding = (adding: boolean) => {
		renderer.render(
			(
				<Onboarding
					keys={document}
					{...setup}
					adding={adding}
					onready={(added: AccountConfig) => {
						const account = withPassword(added);
						const id = accountId(account);
						accounts = [
							...accounts.filter((a) => accountId(a) !== id),
							account,
						];
						if (adding) {
							void open(account);
						} else {
							showApp(createStore(account), {...config, ...account, accounts});
						}
					}}
					onquit={adding && store ? () => showApp(store!, current) : onquit}
				/>
			),
			root,
		);
	};

	holder.control = {
		list: () => accounts,
		current: currentId,
		switchTo: async (id) => {
			const account = accounts.find((a) => accountId(a) === id);
			if (account && id !== currentId()) {
				await open(account);
			}
		},
		add: async () => {
			await leave();
			showOnboarding(true);
		},
		remove: async (id) => {
			const removed = accounts.find((a) => accountId(a) === id);
			const left = accounts.filter((a) => accountId(a) !== id);
			if (!removed || !left.length) {
				return;
			}

			accounts = left;
			current.accounts = left;
			if (config.statePath) {
				await removeAccount(config.statePath, id);
			}

			const {user, passwordCommand: command} = removed.imap;
			if (
				!incognito &&
				command === passwordCommand(user) &&
				!left.some((a) => a.imap.user === user)
			) {
				await (options.deleteSecret ?? deleteSecret)(user);
			}

			if (id === currentId()) {
				await open(left[0]);
			}

			// Its store is closed by now, if it was the one open.
			if (!incognito && !options.createStore) {
				await deleteMail(id, process.env);
			}
		},
	};

	const attached = term.attach();
	if (initial) {
		showApp(initial, config);
	} else {
		showOnboarding(false);
	}

	const fullscreen = root.requestFullscreen();
	await attached;
	await fullscreen;
	const close = () => onquit().then(() => closed);
	return {term, closed, close};
}
