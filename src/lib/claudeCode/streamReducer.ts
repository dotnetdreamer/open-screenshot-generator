// Folds Claude Code's stream-json output into a conversation.
//
// Pure: a state and one parsed stdout line in, the next state out. No clock, no
// ids minted from randomness; `now` is passed in. That keeps it testable in
// node against recorded transcripts, and safe to replay.
//
// What a turn looks like on the wire (claude -p --output-format stream-json):
//   {"type":"system","subtype":"init","session_id":..,"model":..,"mcp_servers":[..]}
//   {"type":"assistant","message":{"id":..,"content":[{"type":"text",...}]},"uuid":..}
//   {"type":"assistant","message":{"content":[{"type":"tool_use","id":..,"name":..,"input":..}]}}
//   {"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":..,"content":[..]}]}}
//   ...
//   {"type":"result","subtype":"success","is_error":false,"result":..,"duration_ms":..}
// Each content block arrives as its own assistant message. `init` is repeated
// at the start of every turn. The token counts on the assistant lines and the
// result give the context ring its reading (contextUsage.ts says which ones).

import { CONTEXT_REQUEST_PREFIX, contextWindowOf, lastCallTokens, reportedContext, usageTokens } from './contextUsage';
import { toolDetail } from './toolLabels';
import type { AgentContextUsage, AgentFolder, AgentItem, AgentSessionState } from './types';

/** Longest tool answer kept in the transcript. The panel shows a line of it. */
const MAX_RESULT_CHARS = 1200;

/**
 * Claude Code's own tools, as against the design server's. A picture one of
 * them returns (a PNG the agent Read from the user's folder) stays off the
 * row: the model has already seen it, and a data URL kept per file read is how
 * the editor ran out of memory in issue #19. export_png's picture stays.
 */
const CLAUDE_CODE_TOOLS = new Set(['Skill', 'Read', 'Grep', 'Glob']);

/** Whether a tool's row keeps the picture its result carried. */
export function keepsToolImage(name: string): boolean {
  return !CLAUDE_CODE_TOOLS.has(name);
}

/** What folding needs to know beyond the stream. */
export interface ReduceOptions {
  /** The chat's code folders, for how a file path reads. */
  folders?: readonly AgentFolder[];
  /**
   * Context windows learned from earlier turns, by model id. Only a `result`
   * says how big a model's window is, and a new chat's first calls come
   * before its first one.
   */
  contextWindows?: Readonly<Record<string, number>>;
}

/** The notice for a compact_boundary, which shrinks the context. */
export const COMPACTED_NOTICE = 'Claude Code summarized the chat so far to free up context';

/** A transcript longer than this drops its oldest items. */
export const MAX_ITEMS = 400;

/**
 * Tools from the app's own server arrive as mcp__<server>__<tool>. The server
 * name has hyphens and never a double underscore, so the first `__` after it
 * is the split.
 */
export function stripToolPrefix(name: string): string {
  const match = /^mcp__.+?__(.+)$/.exec(name);
  return match ? match[1] : name;
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function trimItems(items: AgentItem[]): AgentItem[] {
  return items.length > MAX_ITEMS ? items.slice(items.length - MAX_ITEMS) : items;
}

/** Text of a tool_result's content, which is either a string or content blocks. */
function toolResultText(content: unknown, withImage: boolean): { text: string; image?: string } {
  if (typeof content === 'string') return { text: content };
  if (!Array.isArray(content)) return { text: '' };
  const parts: string[] = [];
  let image: string | undefined;
  for (const block of content) {
    if (!isObject(block)) continue;
    if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text);
    if (block.type === 'image' && withImage && !image) {
      // Claude Code re-emits an MCP image either as an Anthropic image block
      // ({source:{type:'base64',media_type,data}}) or as the MCP shape
      // ({data,mimeType}). Rust empties the bytes of a large one.
      const source = isObject(block.source) ? block.source : null;
      const data = str(source?.data) ?? str(block.data);
      const mediaType = str(source?.media_type) ?? str(block.mimeType) ?? 'image/png';
      if (data) image = `data:${mediaType};base64,${data}`;
    }
  }
  return { text: parts.join('\n'), image };
}

function clip(text: string, max = MAX_RESULT_CHARS): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * The context as one main-thread model call measured it, or `context` as it
 * was when the line says nothing about it. Every content block of a call is a
 * line of its own with the same usage, so the repeats change nothing.
 */
function measuredContext(
  context: AgentContextUsage | null,
  message: Json | null,
  options: ReduceOptions
): AgentContextUsage | null {
  const model = str(message?.model);
  if (!model || model === '<synthetic>') return context;
  const used = usageTokens(message?.usage);
  if (used === null) return context;
  const window = (model === context?.model ? context.window : null) ?? options.contextWindows?.[model] ?? null;
  if (context?.used === used && context.window === window && context.model === model) return context;
  return { used, window, model };
}

/**
 * The context at the end of a turn: the last call with its final output, and
 * the model's window. An interrupted turn reports neither, and keeps what its
 * assistant lines measured.
 */
function finalContext(state: AgentSessionState, msg: Json): AgentContextUsage | null {
  const { context } = state;
  const model = context?.model ?? state.model;
  const used = lastCallTokens(msg.usage) ?? context?.used ?? null;
  const window = contextWindowOf(msg.modelUsage, model) ?? context?.window ?? null;
  if (used === null && window === null) return context;
  if (context?.used === used && context.window === window && context.model === model) return context;
  return { used, window, model };
}

const SIGN_IN_MESSAGE = 'Claude Code is not signed in. Run claude in a terminal, sign in, then send your message again';

/** Whether a message from Claude Code means its login is missing or expired. */
export function looksSignedOut(text: string): boolean {
  return /\/login|not logged in|invalid api key|oauth token has expired|please (run|sign in)|authenticat/i.test(text);
}

/** Turn a result subtype into something a person can act on. */
function describeResultError(msg: Json): string {
  const subtype = str(msg.subtype) ?? '';
  const result = str(msg.result)?.trim() ?? '';
  if (subtype === 'error_max_turns') return 'Claude Code stopped after too many steps. Ask it to carry on';
  if (subtype === 'error_max_budget_usd') return 'Claude Code reached its spending limit for this chat';
  const status = num(msg.api_error_status);
  if (status === 401 || status === 403 || looksSignedOut(result)) return SIGN_IN_MESSAGE;
  if (status === 429) return 'Your Claude plan hit its usage limit. Try again when it resets';
  const errors = Array.isArray(msg.errors) ? msg.errors.filter((e): e is string => typeof e === 'string' && !!e) : [];
  // "undefined" is what an aborted turn reports as its result.
  if (result && result !== 'undefined') return result;
  if (errors.length) return errors.join('; ');
  return 'Claude Code stopped with an error';
}

/** A turn the user stopped ends with a terminal reason like "aborted_streaming". */
function wasStopped(msg: Json): boolean {
  return /^abort|interrupt/i.test(str(msg.terminal_reason) ?? '');
}

/**
 * Apply one parsed stdout line. Anything unrecognised returns the state as it
 * was, which is what makes new message types from a newer Claude Code harmless.
 */
export function reduceStreamMessage(
  state: AgentSessionState,
  msg: unknown,
  now: number,
  options: ReduceOptions = {}
): AgentSessionState {
  if (!isObject(msg)) return state;
  const type = str(msg.type);

  if (type === 'system') {
    const subtype = str(msg.subtype);
    if (subtype === 'init') {
      const servers = Array.isArray(msg.mcp_servers) ? msg.mcp_servers.filter(isObject) : [];
      const ours = servers[0];
      // Claude Code reports each server's client state, and it starts the turn
      // without waiting for them. A server still connecting says "pending" and
      // is usually up a few seconds later, so only a real failure counts.
      const status = ours ? str(ours.status) : null;
      const pending = status === 'pending';
      const connected = status === 'connected';
      const apiKeySource = str(msg.apiKeySource);
      const billedElsewhere = !!apiKeySource && apiKeySource !== 'none';
      const next: AgentSessionState = {
        ...state,
        sessionId: str(msg.session_id) ?? state.sessionId,
        model: str(msg.model) ?? state.model,
        toolsConnected: pending ? (state.toolsConnected === true ? true : null) : connected,
        billedToApiKey: billedElsewhere,
      };
      const notices: AgentItem[] = [];
      // Each said once per conversation, not on every turn's init.
      if (!connected && !pending && state.toolsConnected !== false) {
        notices.push({
          kind: 'notice',
          id: `notice-tools-${str(msg.uuid) ?? now}`,
          tone: 'error',
          text: 'Claude Code could not reach the design tools, so it cannot change the canvas. Start a new chat to try again',
          at: now,
        });
      }
      if (billedElsewhere && !state.billedToApiKey) {
        notices.push({
          kind: 'notice',
          id: `notice-billing-${str(msg.uuid) ?? now}`,
          tone: 'warning',
          text: `This chat is billed to an API key (${apiKeySource}), not your Claude plan`,
          at: now,
        });
      }
      if (notices.length) next.items = trimItems([...state.items, ...notices]);
      return next;
    }
    if (subtype === 'api_retry') {
      const attempt = num(msg.attempt);
      return {
        ...state,
        items: trimItems([
          ...state.items,
          {
            kind: 'notice',
            id: `notice-retry-${str(msg.uuid) ?? now}`,
            tone: 'info',
            text: attempt ? `Claude is busy, retrying (attempt ${attempt})` : 'Claude is busy, retrying',
            at: now,
          },
        ]),
      };
    }
    if (subtype === 'compact_boundary') {
      // Claude Code replaced the earlier messages with a summary. What is left
      // is unknown until the next call measures it: compact_metadata's
      // post_tokens counts the messages but not the system prompt or tools.
      const id = `notice-compact-${str(msg.uuid) ?? now}`;
      if (state.items.some((item) => item.id === id)) return state;
      return {
        ...state,
        context: state.context ? { ...state.context, used: null } : null,
        items: trimItems([...state.items, { kind: 'notice', id, tone: 'info', text: COMPACTED_NOTICE, at: now }]),
      };
    }
    return state;
  }

  if (type === 'control_response') {
    // The answer to a context question the store asked. An interrupt's
    // answer, or an error, says nothing about the context.
    const response = isObject(msg.response) ? msg.response : null;
    if (response?.subtype !== 'success' || !str(response.request_id)?.startsWith(CONTEXT_REQUEST_PREFIX)) return state;
    const context = reportedContext(state.context, response.response);
    return context === state.context ? state : { ...state, context };
  }

  if (type === 'rate_limit_event') {
    const info = isObject(msg.rate_limit_info) ? msg.rate_limit_info : null;
    if (!info) return state;
    return {
      ...state,
      rateLimit: {
        status: str(info.status) ?? 'allowed',
        resetsAt: num(info.resetsAt),
        type: str(info.rateLimitType),
      },
    };
  }

  if (type === 'assistant') {
    // A sub-agent's messages carry the parent tool call's id. The agent has no
    // tool that starts one, so anything here is noise.
    if (msg.parent_tool_use_id) return state;
    const message = isObject(msg.message) ? msg.message : null;
    const content = Array.isArray(message?.content) ? message.content : [];
    const uuid = str(msg.uuid) ?? `${str(message?.id) ?? 'msg'}-${now}`;
    let items = state.items;
    content.forEach((block, index) => {
      if (!isObject(block)) return;
      const id = content.length > 1 ? `${uuid}-${index}` : uuid;
      if (block.type === 'text') {
        const text = str(block.text)?.trim();
        if (!text) return;
        if (items.some((item) => item.id === id)) return;
        items = [...items, { kind: 'text', id, text, at: now }];
      } else if (block.type === 'tool_use') {
        const toolUseId = str(block.id) ?? id;
        if (items.some((item) => item.kind === 'tool' && item.toolUseId === toolUseId)) return;
        const name = stripToolPrefix(str(block.name) ?? 'tool');
        const input = isObject(block.input) ? block.input : {};
        items = [
          ...items,
          {
            kind: 'tool',
            id,
            toolUseId,
            name,
            input,
            detail: toolDetail(name, input, options.folders) ?? undefined,
            status: 'running',
            at: now,
          },
        ];
      }
    });
    const context = measuredContext(state.context, message, options);
    if (items === state.items && context === state.context) return state;
    return { ...state, items: items === state.items ? items : trimItems(items), context };
  }

  if (type === 'user') {
    if (msg.parent_tool_use_id) return state;
    const message = isObject(msg.message) ? msg.message : null;
    const content = Array.isArray(message?.content) ? message.content : [];
    let changed = false;
    // A design tool that answered proves the server is up, which settles an
    // init that said "pending".
    let designToolAnswered = false;
    const items = state.items.map((item) => {
      if (item.kind !== 'tool') return item;
      const block = content.find(
        (entry): entry is Json => isObject(entry) && entry.type === 'tool_result' && entry.tool_use_id === item.toolUseId
      );
      if (!block) return item;
      changed = true;
      if (!block.is_error && !CLAUDE_CODE_TOOLS.has(item.name)) designToolAnswered = true;
      const { text, image } = toolResultText(block.content, keepsToolImage(item.name));
      return {
        ...item,
        status: block.is_error ? ('error' as const) : ('done' as const),
        result: clip(text.trim()),
        image,
        endedAt: now,
      };
    });
    if (!changed) return state;
    return designToolAnswered && state.toolsConnected !== true ? { ...state, items, toolsConnected: true } : { ...state, items };
  }

  if (type === 'result') {
    // Anything still spinning belongs to a turn that is over now, whatever
    // happened to its tool_result (a reload in the middle loses events).
    const items = state.items.map((item) =>
      item.kind === 'tool' && item.status === 'running' ? { ...item, status: 'done' as const, endedAt: now } : item
    );
    const stopped = wasStopped(msg);
    const isError = !stopped && (msg.is_error === true || (str(msg.subtype) ?? 'success') !== 'success');
    const next: AgentSessionState = {
      ...state,
      status: state.status === 'working' || state.status === 'starting' ? 'ready' : state.status,
      sessionId: str(msg.session_id) ?? state.sessionId,
      turnStartedAt: null,
      lastTurn: {
        durationMs: num(msg.duration_ms) ?? (state.turnStartedAt ? now - state.turnStartedAt : 0),
        turns: num(msg.num_turns) ?? 0,
        costUsd: num(msg.total_cost_usd),
      },
      items,
      context: finalContext(state, msg),
    };
    if (stopped) {
      next.items = trimItems([
        ...items,
        { kind: 'notice', id: `notice-stopped-${str(msg.uuid) ?? now}`, tone: 'info', text: 'Stopped', at: now },
      ]);
    } else if (isError) {
      next.items = trimItems([
        ...items,
        { kind: 'notice', id: `notice-result-${str(msg.uuid) ?? now}`, tone: 'error', text: describeResultError(msg), at: now },
      ]);
    }
    return next;
  }

  return state;
}

/** Why a process that died in the middle of a turn died, for the transcript. */
export function describeExit(code: number | null, stderrTail: string[]): string {
  const tail = stderrTail.map((line) => line.trim()).filter(Boolean);
  const joined = tail.join('\n');
  if (looksSignedOut(joined)) return SIGN_IN_MESSAGE;
  const last = [...tail].reverse().find((line) => !/^\s*at\s/.test(line));
  if (last) return `Claude Code stopped: ${last.length > 300 ? `${last.slice(0, 300)}…` : last}`;
  return code === null ? 'Claude Code stopped' : `Claude Code stopped (exit code ${code})`;
}

/** Parse one stdout line and fold it in. A line that is not JSON is ignored. */
export function reduceStreamLine(
  state: AgentSessionState,
  line: string,
  now: number,
  options: ReduceOptions = {}
): AgentSessionState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return state;
  }
  return reduceStreamMessage(state, parsed, now, options);
}

/** The user's side of a turn, added the moment it is sent. */
export function appendUserTurn(
  state: AgentSessionState,
  turn: { id: string; text: string; attachments: number },
  now: number
): AgentSessionState {
  return {
    ...state,
    status: 'working',
    error: null,
    turnStartedAt: now,
    items: trimItems([...state.items, { kind: 'user', id: turn.id, text: turn.text, attachments: turn.attachments, at: now }]),
  };
}

/**
 * A queued message the agent has just read goes into the transcript at that
 * point. `newTurn` is true when the turn before it had ended, and restarts
 * the clock. Otherwise the running turn took it after a step and its clock
 * runs on.
 */
export function appendQueuedTurn(
  state: AgentSessionState,
  turn: { id: string; text: string; attachments: number },
  now: number,
  newTurn: boolean
): AgentSessionState {
  return {
    ...state,
    status: 'working',
    error: null,
    turnStartedAt: newTurn || !state.turnStartedAt ? now : state.turnStartedAt,
    items: trimItems([...state.items, { kind: 'user', id: turn.id, text: turn.text, attachments: turn.attachments, at: now }]),
  };
}

export function appendNotice(
  state: AgentSessionState,
  notice: { id: string; tone: 'info' | 'warning' | 'error'; text: string },
  now: number
): AgentSessionState {
  return { ...state, items: trimItems([...state.items, { kind: 'notice', ...notice, at: now }]) };
}

/**
 * The process is gone. A turn it was in the middle of is over, and anything
 * still marked running never finished.
 */
export function markExited(state: AgentSessionState, now: number): AgentSessionState {
  const items = state.items.map((item) =>
    item.kind === 'tool' && item.status === 'running' ? { ...item, status: 'error' as const, endedAt: now } : item
  );
  return { ...state, status: state.status === 'idle' ? 'idle' : 'stopped', turnStartedAt: null, items };
}
