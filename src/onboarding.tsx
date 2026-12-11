import type {Context, Element} from "@b9g/crank";

import type {AccountConfig} from "./config.ts";
import {passwordCommand} from "./keychain.ts";
import {keyName} from "./keys.ts";
import {
	detectProvider,
	isAddress,
	normalizeAppPassword,
	type Provider,
	PROVIDERS,
} from "./providers.ts";
import type {AccountSettings} from "./verify.ts";

export const ONBOARDING_STYLE = `
	.onboarding { display: flex; flex-direction: column; height: 100%; }
	.onboarding .title { background-color: #318798; color: #ffffff; padding: 0 1ch; font-weight: bold; }
	.onboarding .body { flex: 1; padding: 1lh 2ch; }
	.onboarding .field { display: flex; margin-bottom: 1lh; }
	.onboarding .field label { width: 16ch; color: #8a8a8a; }
	.onboarding .field input { flex: 1; max-width: 48ch; border: none; background-color: #262626; color: inherit; }
	.onboarding .field input:focus { background-color: #303030; }
	.onboarding .hint { color: #8a8a8a; margin-bottom: 1lh; }
	.onboarding .provider { border-top: 1px solid #444444; padding-top: 1lh; margin-bottom: 1lh; }
	.onboarding .provider h2 { color: #ffaf00; font-weight: bold; }
	.onboarding .link { color: #6dc5d5; text-decoration: underline; }
	.onboarding .error { color: #ff5f5f; margin-bottom: 1lh; }
	.onboarding .working { color: #ffd75f; margin-bottom: 1lh; }
	.onboarding .choices button { margin-right: 2ch; }
	.onboarding .status { background-color: #262626; color: #9e9e9e; padding: 0 1ch; white-space: nowrap; overflow: hidden; }
`;

type Step = "address" | "password" | "checking";

export interface OnboardingProps {
	keys: EventTarget;
	verify(account: AccountSettings, password: string): Promise<unknown>;
	storeSecret(account: string, password: string): Promise<unknown>;
	saveAccount(account: AccountConfig): Promise<unknown>;
	openURL(url: string): unknown;
	onready(account: AccountConfig): unknown;
	onquit(): unknown;

	/** Adding to the accounts already set up, so Esc goes back to them. */
	adding?: boolean;
}

export function accountFor(
	provider: Provider,
	address: string,
	name: string,
): AccountConfig {
	const user = address.trim();
	const command = passwordCommand(user);
	return {
		from: name.trim() ? `${name.trim()} <${user}>` : user,
		imap: {...provider.imap, user, passwordCommand: command},
		smtp: {...provider.smtp, user, passwordCommand: command},
	};
}

export function *Onboarding(
	this: Context<OnboardingProps>,
	props: OnboardingProps,
): Generator<Element> {
	let step = "address" as Step;
	let address = "";
	let name = "";
	let password = "";
	let chosen = null as Provider | null;
	let error = "";
	let root = null as HTMLElement | null;

	const provider = () => chosen ?? detectProvider(address) ?? null;

	const check = async () => {
		const current = provider();
		const secret = normalizeAppPassword(password);
		if (!current || !secret) {
			this.refresh(() => error = "Paste the app password first.");
			return;
		}

		const account = accountFor(current, address, name);
		this.refresh(() => {
			error = "";
			step = "checking";
		});
		try {
			await props.verify({
				name: current.name,
				imap: account.imap,
				smtp: account.smtp,
			}, secret);
			await props.storeSecret(account.imap.user, secret);
			await props.saveAccount(account);
		} catch (caught) {
			this.refresh(() => {
				step = "password";
				error = caught instanceof Error ? caught.message : String(caught);
			});
			return;
		}

		props.onready(account);
	};

	const next = () => {
		if (step === "address") {
			if (!isAddress(address)) {
				this.refresh(() => error = "That doesn't look like an email address.");
				return;
			}

			if (!provider()) {
				this.refresh(() =>
					error = "Riposte can set up Gmail and iCloud for now. If this address uses one of them, choose it below.",
				);
				return;
			}

			this.refresh(() => {
				error = "";
				step = "password";
			});
			return;
		}

		if (step === "password") {
			void check();
		}
	};

	const onkeydown = (ev: Event) => {
		const key = keyName(ev as KeyboardEvent);
		if (step === "checking") {
			ev.preventDefault();
			return;
		}

		if (key === "<CR>") {
			const target = ev.target as HTMLElement;
			if (target.localName === "button") {
				return;
			}

			ev.preventDefault();
			if (step === "address" && target.dataset.field === "address") {
				const nameField =
					root && root.querySelector<HTMLElement>("[data-field=name]");
				nameField?.focus();
				return;
			}

			next();
		} else if (key === "<Esc>") {
			ev.preventDefault();
			if (step === "password") {
				this.refresh(() => {
					step = "address";
					error = "";
				});
			} else {
				props.onquit();
			}
		} else if (key === "<C-o>") {
			ev.preventDefault();
			const current = provider();
			if (step === "password" && current) {
				props.openURL(current.appPasswordURL);
			}
		}
	};

	const field = (setter: (value: string) => void) => (ev: Event) => {
		const before = provider();
		setter((ev.target as HTMLInputElement).value);
		if ((error && step === "address") || provider() !== before) {
			this.refresh(() => {
				if (step === "address") {
					error = "";
				}
			});
		}
	};

	const {keys} = props;
	keys.addEventListener("keydown", onkeydown);
	this.cleanup(() => keys.removeEventListener("keydown", onkeydown));

	const choose = (id: Provider["id"]) => () => {
		this.refresh(() => {
			chosen = PROVIDERS.find((candidate) => candidate.id === id) ?? null;
			error = "";
			step = "password";
		});
	};

	for ({} of this) {
		const current = provider();
		this.after(() => {
			if (!root) {
				return;
			}

			const selector = step === "password"
				? "[data-field=password]"
				: step === "address" ? "[data-field=address]" : null;
			const target = selector && root.querySelector<HTMLElement>(selector);
			if (target && !root.contains(root.ownerDocument.activeElement)) {
				target.focus();
			}
		});
		yield (
			<div class="onboarding" ref={(el: HTMLElement) => root = el}>
				<div class="title">
					{props.adding
						? "riposte · add an account"
						: "riposte · set up your mail"}
				</div>
				<div class="body">
					{step === "address"
						? (
							<>
								<div class="field">
									<label>Email address</label>
									<input
										data-field="address"
										value={address}
										oninput={field((value) => address = value)}
									/>
								</div>
								<div class="field">
									<label>Your name</label>
									<input
										data-field="name"
										value={name}
										oninput={field((value) => name = value)}
									/>
								</div>
								<div class="hint">
									{current
										? <>{current.name}. Press <kbd>Enter</kbd> to continue.</>
										: "Your name is how people see you when you write to them."}
								</div>
							</>
						)
						: (
							<>
								<div class="hint">{address}</div>
								{current && (
									<div class="provider">
										<h2>{current.name}</h2>
										{current.steps.map((line) => <div>{line}</div>)}
										<div>
											<span class="link">{current.appPasswordURL}</span>
											{"  (Ctrl-O opens it)"}
										</div>
									</div>
								)}
								<div class="field">
									<label>App password</label>
									<input
										type="password"
										data-field="password"
										value={password}
										oninput={(ev: Event) => {
											const input = ev.target as HTMLInputElement;
											const stripped = normalizeAppPassword(input.value);
											if (stripped !== input.value) {
											input.value = stripped;
											}

											field((value) => password = value)(ev);
										}}
									/>
								</div>
							</>
						)}
					{error && <div class="error">{error}</div>}
					{step === "address" && error && isAddress(address) && !provider() && (
						<div class="choices">
							<button onclick={choose("gmail")}>Gmail / Google Workspace
							</button>
							<button onclick={choose("icloud")}>iCloud Mail</button>
						</div>
					)}
					{step === "checking" && (
						<div class="working">
							{`Signing in to ${current ? current.name : "your account"}…`}
						</div>
					)}
				</div>
				<div class="status">
					{step === "address"
						? (
							<>
								<kbd>Enter</kbd> next · <kbd>Esc</kbd>{" "}
								{props.adding ? "back to your mail" : "quit"}
							</>
						)
						: (
							<>
								<kbd>Enter</kbd> sign in · <kbd>Ctrl+O</kbd> open the page ·{" "}
								<kbd>Esc</kbd> back
							</>
						)}
				</div>
			</div>
		);
	}
}
