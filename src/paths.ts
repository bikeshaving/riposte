import {existsSync, mkdirSync, renameSync} from "node:fs";
import {homedir} from "node:os";
import {dirname, join} from "node:path";

export type Kind = "config" | "state" | "cache";

export const NAME = "ripost";

/** The name before ripost, whose folders moveOldFolders carries over. */
export const OLD_NAME = "riposte";

const XDG = {
	config: ["XDG_CONFIG_HOME", ".config"],
	state: ["XDG_STATE_HOME", join(".local", "state")],
	cache: ["XDG_CACHE_HOME", ".cache"],
} as const;

/**
 * Where ripost keeps a kind of file. An XDG variable wins everywhere. Without
 * one, Windows uses its AppData folders and every other system the XDG
 * defaults under the home folder.
 */
export function directory(
	kind: Kind,
	env: Record<string, string | undefined>,
	platform: string = process.platform,
	name: string = NAME,
): string {
	const [variable, fallback] = XDG[kind];
	if (env[variable]) {
		return join(env[variable]!, name);
	}

	if (platform !== "win32") {
		return join(homedir(), fallback, name);
	}

	if (kind === "config") {
		const roaming = env.APPDATA || join(homedir(), "AppData", "Roaming");
		return join(roaming, name);
	}

	const local = env.LOCALAPPDATA || join(homedir(), "AppData", "Local");
	return join(local, name, kind === "cache" ? "Cache" : "State");
}

/**
 * Moves the folders riposte, ripost's old name, kept, where ripost has none
 * yet, and the state file in them to its new name. Run once at startup.
 */
export function moveOldFolders(
	env: Record<string, string | undefined>,
	platform: string = process.platform,
): void {
	for (const kind of ["config", "state", "cache"] as const) {
		const from = directory(kind, env, platform, OLD_NAME);
		const to = directory(kind, env, platform);
		if (existsSync(from) && !existsSync(to)) {
			mkdirSync(dirname(to), {recursive: true});
			renameSync(from, to);
		}
	}

	const state = directory("state", env, platform);
	for (const suffix of ["", "-wal", "-shm"]) {
		const from = join(state, `${OLD_NAME}.db${suffix}`);
		const to = join(state, `${NAME}.db${suffix}`);
		if (existsSync(from) && !existsSync(to)) {
			renameSync(from, to);
		}
	}
}
