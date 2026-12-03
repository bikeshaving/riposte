export type Role =
	"inbox" | "flagged" | "sent" | "drafts" | "archive" | "trash" | "junk";

export interface Folder {
	name: string;
	path: string;
	role?: Role;
}

export interface Summary {
	id: string;
	from: string;
	subject: string;
	date: Date | null;
	seen: boolean;
	starred?: boolean;
	note?: boolean;
	draft?: boolean;
	messageId?: string;
	inReplyTo?: string;
	references?: string[];
	threadId?: string;
	replyDraft?: boolean;
}

export interface SearchResult {
	folder: Folder;
	results: Summary[];
}

export interface Sighting {
	name: string;
	address: string;
	date: Date | null;
	sent: boolean;
	bulk?: boolean;
	mine?: boolean;
}

export interface Store {
	readonly name: string;
	readonly counts?: Record<string, number>;
	folders(): Promise<Folder[]>;
	cachedFolders?(): Promise<Folder[]>;
	list(folder: Folder, options?: {limit?: number}): Promise<Summary[]>;
	read(id: string): Promise<Uint8Array>;
	setSeen(id: string, seen: boolean): Promise<string>;
	setStarred?(id: string, starred: boolean): Promise<string>;
	move(id: string, to: Role | Folder): Promise<string | null>;
	save(
		role: "sent" | "drafts",
		raw: Uint8Array,
		messageId?: string,
		always?: boolean,
	): Promise<string | null>;
	discard(id: string): Promise<void>;
	discardDraft?(messageId: string): Promise<void>;
	unread?(folder: Folder): Promise<number>;
	sync?(folder: Folder, limit: number): Promise<boolean>;
	relatives?(summaries: Summary[]): Promise<Summary[]>;
	search?(query: string, folder: Folder): Promise<SearchResult>;
	watch?(folder: Folder, onchange: () => unknown): () => void;
	listen?(folder: Folder, onchange: () => unknown): () => void;
	sightings?(): Promise<Sighting[]>;
	close(): Promise<void>;
}

export const ROLE_ORDER: Role[] = [
	"inbox",
	"flagged",
	"drafts",
	"sent",
	"archive",
	"junk",
	"trash",
];

export function sortFolders(folders: Folder[]): Folder[] {
	const rank = (folder: Folder) =>
		folder.role ? ROLE_ORDER.indexOf(folder.role) : ROLE_ORDER.length;
	return [...folders].sort(
		(a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name),
	);
}
