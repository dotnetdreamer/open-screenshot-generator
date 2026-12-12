// Shared shapes for the Claude Code agent: what the transports report, what the
// conversation looks like once the stream has been folded into it, and what the
// dock panel is handed to render.

/** What looking for the `claude` binary found. Mirrors ClaudeDetection in claude_code.rs. */
export interface ClaudeDetection {
  found: boolean;
  path?: string | null;
  /** As printed by `claude --version`, for example "2.1.202 (Claude Code)". */
  version?: string | null;
  /** From `claude auth status`. Null when that command is missing or failed. */
  loggedIn?: boolean | null;
  /** "claude.ai" for a subscription login, otherwise an API key or a cloud provider. */
  authMethod?: string | null;
  /** "pro", "max", "team" and so on, for a subscription login. */
  subscriptionType?: string | null;
  /** Why Claude Code cannot run here whatever is installed ("sandboxed"). */
  unavailable?: string | null;
  error?: string | null;
}

/**
 * A folder of the user's app code that Claude Code may read and never change.
 * Only Rust's own folder picker hands one out, and Rust keeps the list of every
 * folder the user picked, so a path the page makes up is refused at start.
 */
export interface AgentFolder {
  /** The folder's own name, for the chip. */
  name: string;
  /** Absolute and canonical, as Rust stored it. What ClaudeStartArgs.folders sends back. */
  path: string;
}

/** Which window Rust parents the folder dialog to: the detached Agent window, or else the editor. */
export type FolderPickerNear = 'agent';

/**
 * All the page chooses about a process. The system prompt and the skills are
 * compiled into the app (src-tauri/claude-agent/), never sent from here.
 */
export interface ClaudeStartArgs {
  spawnId: string;
  /** A Claude Code model alias or full name. Omitted means the user's own default. */
  model?: string;
  /** Passed as `--effort`. Rust refuses anything not in its own list. */
  effort?: ClaudeEffortChoice;
  /** A conversation id from an earlier `system/init`, to carry on where it stopped. */
  resume?: string;
  /**
   * What `pageEpoch()` said when this page loaded. Rust only sees when a start
   * arrives, and Tauri's IPC can deliver one after its page is gone, so the
   * page says which page it is and Rust kills a start from one that is gone.
   */
  pageEpoch?: number;
  /**
   * The chat's code folders, by path, sorted. Rust grants only the ones the
   * user picked in its dialog that still pass its checks, and names the rest
   * in ClaudeStartInfo.missingFolders. Left out when the chat has none, so a
   * start without folders is the same as it always was.
   */
  folders?: string[];
}

export interface ClaudeStartInfo {
  pid: number;
  workspace: string;
  mcpUrl: string;
  /** Requested folders the process was started without. Missing from builds before folders. */
  missingFolders?: string[];
}

/** One process Rust is running, as `list()` reports it. */
export interface ClaudeListedProcess {
  spawnId: string;
  /** In the middle of a turn. */
  busy: boolean;
  /** The folders it was started with. Missing from builds before folders. */
  folders?: string[];
}

/** One thing a running process did. `line` is one line of stream-json on stdout. */
export type ClaudeTransportEvent =
  | { spawnId: string; kind: 'stdout'; line: string }
  | { spawnId: string; kind: 'stderr'; line: string }
  | { spawnId: string; kind: 'exit'; code: number | null; stderrTail?: string[] };

/**
 * How the app reaches a `claude` process. The desktop app spawns it from Rust
 * (desktopTransport.ts). A browser tab cannot spawn anything, so the web build
 * has no transport today; a small local bridge could implement this interface
 * and everything above it would work unchanged.
 */
export interface ClaudeTransport {
  readonly kind: 'desktop' | 'bridge';
  detect(): Promise<ClaudeDetection>;
  start(args: ClaudeStartArgs): Promise<ClaudeStartInfo>;
  /** Write one line of stream-json (a user message) to the process. */
  send(spawnId: string, line: string): Promise<void>;
  /** Let the current turn finish, then exit. */
  closeInput(spawnId: string): Promise<void>;
  /** Kill the process now. The conversation stays resumable. */
  stop(spawnId: string): Promise<void>;
  /**
   * The processes still running, whether each is mid-turn and what it can
   * read, so a reloaded editor can adopt its own and knows whether it missed
   * the end of a turn.
   */
  list(): Promise<ClaudeListedProcess[]>;
  /** Which page load this is, as Rust counts them. Read once, sent with every start. */
  pageEpoch(): Promise<number>;
  listen(callback: (event: ClaudeTransportEvent) => void): Promise<() => void>;
  /**
   * Rust's native folder picker. The folder the user chose, or null when they
   * cancelled. Rejects with a sentence the user can read when Rust refuses the
   * folder (a whole drive, a system folder), or "A folder picker is already
   * open".
   */
  pickFolder(near?: FolderPickerNear): Promise<AgentFolder | null>;
  /** Take a folder off Rust's list of folders the user picked, once no chat uses it. */
  forgetFolder(path: string): Promise<void>;
  /**
   * The bytes of a picture inside a folder a running process was started
   * with. Rejects with a short sentence the agent reads (outside the folders,
   * not a picture, over 20 MB).
   */
  readProjectImage(path: string): Promise<ArrayBuffer>;
}

/**
 * The models offered in the pickers. 'default' passes no --model at all. The
 * others are what --model gets: an alias, or Opus by its full name.
 */
export type ClaudeModelChoice = 'default' | 'fable' | 'claude-opus-5-5' | 'sonnet' | 'haiku';

/**
 * The model every new chat starts on. It is named in full because Claude
 * Code moves the `opus` alias to each new Opus as it comes out.
 */
export const DEFAULT_CLAUDE_MODEL: ClaudeModelChoice = 'claude-opus-5-5';

export const CLAUDE_MODEL_CHOICES: { value: ClaudeModelChoice; label: string }[] = [
  { value: 'default', label: 'Your default model' },
  { value: 'fable', label: 'Fable' },
  { value: 'claude-opus-5-5', label: 'Opus 5.5' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'haiku', label: 'Haiku' },
];

/**
 * The pick that runs `id`, a model Claude Code reported: its family's entry,
 * and Opus 5.5 for every Opus, as the old `opus` pick became. Null for a
 * model no entry names.
 */
export function claudeModelPickFor(id: string | null): ClaudeModelChoice | null {
  if (!id) return null;
  if (/fable/i.test(id)) return 'fable';
  if (/opus/i.test(id)) return 'claude-opus-5-5';
  if (/sonnet/i.test(id)) return 'sonnet';
  if (/haiku/i.test(id)) return 'haiku';
  return null;
}

/**
 * The model the CLI reported for `pick`: the session's model, if `pick` was
 * also the pick when the CLI reported it. Null otherwise: a turn on Haiku
 * says nothing about what the default runs.
 */
export function reportedModelFor(session: Pick<AgentSessionState, 'model' | 'modelPick'>, pick: string): string | null {
  return session.model && session.modelPick === pick ? session.model : null;
}

/**
 * How hard the model thinks before it acts, passed as `--effort`. A model
 * without effort levels (Haiku) ignores it, and one without the level asked
 * for runs at the highest it has below it.
 */
export type ClaudeEffortChoice = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/**
 * Max: a set of store screenshots is worth the extra time and plan usage, and
 * the best design is what the user came for.
 */
export const DEFAULT_CLAUDE_EFFORT: ClaudeEffortChoice = 'max';

/** Strongest first, like the model list. */
export const CLAUDE_EFFORT_CHOICES: { value: ClaudeEffortChoice; label: string }[] = [
  { value: 'max', label: 'Max' },
  { value: 'xhigh', label: 'Extra high' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
];

// ---------------------------------------------------------------------------
// The conversation
// ---------------------------------------------------------------------------

export type AgentItem =
  | {
      kind: 'user';
      id: string;
      text: string;
      /** How many pictures went with it. The pictures themselves are not kept. */
      attachments: number;
      at: number;
    }
  | { kind: 'text'; id: string; text: string; at: number }
  | {
      kind: 'tool';
      id: string;
      /** Claude's tool_use id, which the tool_result refers back to. */
      toolUseId: string;
      /** The design tool's own name, without the mcp__server__ prefix. */
      name: string;
      input: Record<string, unknown>;
      /** One short line about the call's arguments, worked out once so it can travel without them. */
      detail?: string;
      status: 'running' | 'done' | 'error';
      /** The tool's text answer, trimmed. */
      result?: string;
      /** A small rendered PNG, when the tool returned one (export_png). */
      image?: string;
      at: number;
      endedAt?: number;
    }
  | { kind: 'notice'; id: string; tone: 'info' | 'warning' | 'error'; text: string; at: number };

/**
 * Where the conversation is.
 *
 * - idle: nothing has been started in this window.
 * - starting: the process is being spawned.
 * - working: a turn is in progress.
 * - ready: the process is alive and waiting for the next message.
 * - stopped: no process, but the conversation can be resumed by sending.
 */
export type AgentStatus = 'idle' | 'starting' | 'working' | 'ready' | 'stopped';

export interface AgentLastTurn {
  durationMs: number;
  turns: number;
  costUsd: number | null;
}

export interface AgentRateLimit {
  status: string;
  resetsAt: number | null;
  type: string | null;
}

/**
 * How much of the model's context window the conversation takes up, from the
 * token counts Claude Code prints (contextUsage.ts reads them).
 */
export interface AgentContextUsage {
  /**
   * The latest model call's prompt (input, cache reads and cache writes) plus
   * what it wrote, thinking included, since the next call carries all of it.
   * Null after Claude Code summarized the conversation, until the next call
   * measures what is left.
   */
  used: number | null;
  /**
   * What Claude Code says the model holds. It differs by model (1M for Opus
   * 5.5, 200k for Haiku 4.5 on Claude Code 2.1.285), so it is never assumed.
   * Null until a turn on this model has ended, unless an earlier one taught it.
   */
  window: number | null;
  /** The model `used` and `window` describe. */
  model: string | null;
}

export interface AgentSessionState {
  status: AgentStatus;
  /** Claude Code's conversation id, from `system/init`. What --resume takes. */
  sessionId: string | null;
  /** The model the process reported, resolved from whatever alias was asked for. */
  model: string | null;
  /**
   * What was picked when `model` was reported: a Claude Code pick, or the
   * Codex model or 'default' the turn asked for. `model` is the one the next
   * message runs on only while this is still the pick. Null when nobody knows,
   * as for a chat saved before the app kept it.
   */
  modelPick: string | null;
  items: AgentItem[];
  /** A problem that stops the conversation until the user acts. */
  error: string | null;
  turnStartedAt: number | null;
  lastTurn: AgentLastTurn | null;
  /** Whether Claude Code reached the design tools, from `system/init`. */
  toolsConnected: boolean | null;
  /** `system/init` reported an API key rather than the subscription login. */
  billedToApiKey: boolean;
  rateLimit: AgentRateLimit | null;
  /** Null until the conversation's first model call. */
  context: AgentContextUsage | null;
}

export const INITIAL_AGENT_STATE: AgentSessionState = {
  status: 'idle',
  sessionId: null,
  model: null,
  modelPick: null,
  items: [],
  error: null,
  turnStartedAt: null,
  lastTurn: null,
  toolsConnected: null,
  billedToApiKey: false,
  rateLimit: null,
  context: null,
};

/** Where looking for an agent's CLI is, and what it found. Claude Code's by default. */
export interface AgentDetectionState<Result = ClaudeDetection> {
  status: 'unknown' | 'checking' | 'done';
  result: Result | null;
  error: string | null;
}

/**
 * Which CLI a chat talks to. Picked before the chat's first message and fixed
 * from then on, since each keeps the conversation in its own files.
 */
export type AgentKind = 'claude-code' | 'codex';

export const AGENT_KINDS: AgentKind[] = ['claude-code', 'codex'];

/** What the panel calls each agent. */
export const AGENT_NAMES: Record<AgentKind, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
};

/** A picture the user attached in the panel, already stored as an asset. */
export interface AgentAttachment {
  ref: string;
  width: number;
  height: number;
  fileName: string;
}

/**
 * A message the user sent while the agent was working, until the agent reads
 * it. Claude Code is handed one at once and reads it when its current step
 * ends ('sent'), and nothing can take it back from there. Otherwise the app
 * holds it ('held') and sends it once the turn is over, and until then the
 * user can take it back.
 */
export interface AgentQueuedMessage {
  id: string;
  /** What the user typed. */
  text: string;
  /** The pictures that go with it, so Stop can put them back in the box. */
  attachments: AgentAttachment[];
  state: 'sent' | 'held';
  at: number;
}

/** A picture going to Claude with a message. */
export interface AgentImage {
  mediaType: string;
  /** Base64, no data: prefix. */
  data: string;
}

/**
 * What the editor knows that a message may be about: which project and board
 * are open and what is selected. Sent with every message, so "make this
 * bigger" can find its "this".
 */
export interface AgentEditorContext {
  projectId: string | null;
  projectName: string | null;
  artboards: { id: string; name: string; width: number; height: number }[];
  activeArtboardId: string | null;
  selection: { id: string; type: string; name?: string; text?: string }[];
  activeLocale: string | null;
}
