import {runWithInput} from "./keychain.ts";

export type Run = (
	command: string,
	args: string[],
	input: string,
) => Promise<void>;

export interface ClipboardOptions {
	env?: Record<string, string | undefined>;
	platform?: string;
	run?: Run;
	osc52(text: string): Promise<void>;
}

function commands(
	env: Record<string, string | undefined>,
	platform: string,
): Array<[string, string[]]> {
	if (env.SSH_TTY || env.SSH_CONNECTION) {
		return [];
	}

	if (platform === "darwin") {
		return [["pbcopy", []]];
	}

	if (platform === "win32") {
		// clip.exe reads the console's code page, which garbles other scripts.
		return [
			[
				"powershell.exe",
				[
					"-NoProfile",
					"-NonInteractive",
					"-Command",
					"[Console]::InputEncoding = [Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())",
				],
			],
		];
	}

	return [
		...(env.WAYLAND_DISPLAY ? [["wl-copy", []] as [string, string[]]] : []),
		...(env.DISPLAY
			? [
				["xclip", ["-selection", "clipboard"]] as [string, string[]],
				["xsel", ["--clipboard", "--input"]] as [string, string[]],
			]
			: []),
	];
}

export async function copyText(text: string, {
	env = process.env,
	platform = process.platform,
	run = runWithInput,
	osc52,
}: ClipboardOptions): Promise<void> {
	for (const [command, args] of commands(env, platform)) {
		if (await run(command, args, text).then(() => true, () => false)) {
			return;
		}
	}

	await osc52(text);
}

interface CopyWindow {
	getSelection(): {toString(): string} | null;
	navigator: {clipboard: {writeText(text: string): Promise<void>}};
	addEventListener(type: string, listener: (event: Event) => void): void;
	removeEventListener(type: string, listener: (event: Event) => void): void;
}

export function copyOnInterrupt(
	window: CopyWindow,
	oncopy: (copying: Promise<void>) => void,
	options: Partial<ClipboardOptions> = {},
): () => void {
	const listener = (event: Event) => {
		const text = window.getSelection()?.toString() ?? "";
		if (!text) {
			return;
		}

		event.preventDefault();
		oncopy(
			copyText(text, {
				osc52: (data) => window.navigator.clipboard.writeText(data),
				...options,
			}),
		);
	};
	window.addEventListener("beforeunload", listener);
	return () => window.removeEventListener("beforeunload", listener);
}
