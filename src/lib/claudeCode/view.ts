// What the Agent panel renders, in one serialisable object.
//
// The editor builds it from the live store and hands it to the docked panel at
// full fidelity. A detached panel window gets the same shape put through
// slimAgentView first (rule 30 in AGENTS.md): only the latest items, no tool
// arguments, no pictures, so a long chat never outgrows the dock bus.

import type { ClaudeAgentSnapshot } from './store';
import { clipText } from '@/lib/clipText';
import {
  DEFAULT_CODEX_MODEL,
  DEFAULT_CODEX_MODEL_LABEL,
  type CodexDetection,
  type CodexEffortChoice,
  type CodexModelChoice,
} from '@/lib/codex/types';
import { chatListItems, type AgentChatListItem } from './chats';
import { MAX_FOLDER_PATH, folderLabels } from './folders';
import {
  reportedModelFor,
  type AgentAttachment,
  type AgentContextUsage,
  type AgentDetectionState,
  type AgentItem,
  type AgentKind,
  type AgentLastTurn,
  type AgentQueuedMessage,
  type AgentRateLimit,
  type AgentStatus,
  type ClaudeEffortChoice,
  type ClaudeModelChoice,
} from './types';

export type { AgentAttachment } from './types';

export interface AgentPanelView {
  /** This build can run the agent (the desktop app). */
  available: boolean;
  /** Which CLI the chat talks to. */
  agent: AgentKind;
  /** Nothing has been sent in the chat yet, so it can still switch to the other CLI. */
  agentSwitchable: boolean;
  /** Claude Code's detection. */
  detection: AgentDetectionState;
  /** Codex's, for a Codex chat's setup card and account line. */
  codexDetection: AgentDetectionState<CodexDetection>;
  status: AgentStatus;
  /** Stop was pressed and the turn has not ended yet. Pressing it again ends the turn at once. */
  stopping: boolean;
  /** Messages sent while the agent works, oldest first, until it reads them. */
  queue: AgentQueuedMessage[];
  /**
   * A message sent now reaches the running turn: Claude Code reads it when
   * its current step ends. Otherwise it waits for the turn to be over.
   */
  steerable: boolean;
  model: ClaudeModelChoice;
  /** The effort picked for the next Claude Code process. Claude Code never reports it back. */
  effort: ClaudeEffortChoice;
  /** The model the next Codex turn asks for. */
  codexModel: CodexModelChoice;
  codexEffort: CodexEffortChoice;
  /** What the Codex model menu offers: its default, then the models its detection listed. */
  codexModels: AgentPanelModel[];
  /**
   * The model the next message runs on, where the app knows it (nextModel).
   * Null when only the pick is known, which the header names instead.
   */
  nextModel: string | null;
  items: AgentItem[];
  /** Earlier items this view leaves out. */
  omitted: number;
  toolsConnected: boolean | null;
  billedToApiKey: boolean;
  rateLimit: AgentRateLimit | null;
  lastTurn: AgentLastTurn | null;
  turnStartedAt: number | null;
  /** How full the context window is, for the ring beside Send. Null until there is a reading. */
  context: AgentContextUsage | null;
  /** Whether there is a conversation to carry on, even with no process running. */
  resumable: boolean;
  /** What the next message is about, for the chip above the input: "Headline". */
  contextLabel: string | null;
  /** Past chats, newest first, the one on screen marked. */
  chats: AgentChatListItem[];
  /** The project open in the editor, which Past chats lists first. */
  projectId: string | null;
  /** The chat's code folders, in the order they were added. At most 3. */
  folders: AgentPanelFolder[];
  /** The folder dialog is open: the add button shows it is busy and ignores clicks, in every window. */
  folderPicking: boolean;
  /** Why the last folder was not added (a refusal, the cap), for the composer's error line. */
  folderNotice: string | null;
  /** The running agent can read code folders. */
  foldersLive: boolean;
  /** A folder was added that the agent was not started with, so Send works with an empty box. */
  foldersPending: boolean;
  /**
   * Links in replies show as text, not as links: the agent can read a code
   * folder now, or this chat's agent once could. The conversation keeps what
   * it read, so this lasts as long as the chat does.
   */
  linksAsText: boolean;
}

/** One entry of the Codex model menu. */
export interface AgentPanelModel {
  /** 'default', or what turn/start takes. */
  value: string;
  label: string;
  /** The effort levels it takes. Empty when nobody knows, which offers them all. */
  efforts: string[];
}

/**
 * The Codex model menu: Codex's own default first, then each model its login
 * has. Until those are known, the model new chats start on stands in for
 * them, so the menu names the pick rather than showing its id.
 */
export function codexModelChoices(detection: CodexDetection | null): AgentPanelModel[] {
  const models = detection?.models ?? [];
  const fallback = models.find((model) => model.isDefault);
  const listed = models.length
    ? models.map((model) => ({ value: model.id, label: model.displayName || model.id, efforts: model.efforts }))
    : [{ value: DEFAULT_CODEX_MODEL, label: DEFAULT_CODEX_MODEL_LABEL, efforts: [] }];
  return [{ value: 'default', label: "Codex's default model", efforts: fallback?.efforts ?? [] }, ...listed];
}

/** A code folder as the panel shows it. */
export interface AgentPanelFolder {
  name: string;
  /** What the remove intent sends back. Never cut, so it still matches. */
  path: string;
  /** What the chip says: the name, or "parent/name" when two folders share a name. */
  label: string;
}

/**
 * The model the next message runs on, as far as the panel can tell. For
 * Claude Code it is the one reported for the pick on screen, which says its
 * version. For Codex it is the model picked, or for its default the one its
 * login lists as default, which each turn names.
 */
function nextModel(agent: ClaudeAgentSnapshot): string | null {
  if (agent.chat.agent !== 'codex') return reportedModelFor(agent.session, agent.model);
  if (agent.codexModel !== 'default') return agent.codexModel;
  const listed = (agent.codexDetection.result?.models ?? []).find((model) => model.isDefault);
  return listed?.id ?? reportedModelFor(agent.session, 'default');
}

export function toAgentPanelView(
  agent: ClaudeAgentSnapshot,
  contextLabel: string | null,
  project: { projectId: string | null; nameOf?: (projectId: string) => string | null } = { projectId: null }
): AgentPanelView {
  const { session } = agent;
  const labels = folderLabels(agent.chat.folders);
  return {
    available: agent.available,
    agent: agent.chat.agent,
    agentSwitchable:
      session.items.length === 0 && !session.sessionId && session.status !== 'working' && session.status !== 'starting',
    detection: agent.detection,
    codexDetection: agent.codexDetection,
    status: session.status,
    stopping: agent.stopping,
    queue: agent.queue,
    steerable: agent.steerable,
    model: agent.model,
    effort: agent.effort,
    codexModel: agent.codexModel,
    codexEffort: agent.codexEffort,
    codexModels: codexModelChoices(agent.codexDetection.result),
    nextModel: nextModel(agent),
    items: session.items,
    omitted: 0,
    toolsConnected: session.toolsConnected,
    billedToApiKey: session.billedToApiKey,
    rateLimit: session.rateLimit,
    lastTurn: session.lastTurn,
    turnStartedAt: session.turnStartedAt,
    context: session.context,
    resumable: !!session.sessionId,
    contextLabel,
    chats: chatListItems(agent.chats, agent.chat.id, project.nameOf),
    projectId: project.projectId,
    folders: agent.chat.folders.map((folder, index) => ({ name: folder.name, path: folder.path, label: labels[index] })),
    folderPicking: agent.folderPicking,
    folderNotice: agent.folderNotice,
    foldersLive: agent.foldersLive,
    foldersPending: agent.foldersPending,
    linksAsText: agent.foldersLive || agent.chat.readFolders,
  };
}

const WIRE_ITEMS = 60;
/**
 * A detached window has no way to read past the cut, so a reply keeps most of
 * itself. The budget below bounds the total and drops older items instead.
 */
const WIRE_TEXT = 4000;
const WIRE_RESULT = 200;
/**
 * Bytes the agent's part of a snapshot may take. The whole snapshot is
 * republished on every store update while the agent works, and
 * DOCK_MAX_MESSAGE_BYTES (64KB) is the guide for all of it.
 */
const WIRE_BUDGET = 32 * 1024;
/** Past chats a detached window lists. About 150 bytes each, on top of the budget above. */
const WIRE_CHATS = 30;

function clip(text: string | undefined, max: number): string | undefined {
  if (text === undefined) return undefined;
  return clipText(text, max);
}

function slimItem(item: AgentItem): AgentItem {
  if (item.kind === 'tool') {
    const { image: _image, ...rest } = item;
    return { ...rest, input: {}, result: clip(rest.result, WIRE_RESULT) };
  }
  if (item.kind === 'text' || item.kind === 'user') return { ...item, text: clip(item.text, WIRE_TEXT) ?? '' };
  return item;
}

/**
 * The view for a detached window: small enough for the bus, whatever the chat
 * holds. The newest items go first, until either the item count or the byte
 * budget runs out; the newest one always goes, whatever its size.
 */
export function slimAgentView(view: AgentPanelView): AgentPanelView {
  const kept: AgentItem[] = [];
  let bytes = 0;
  for (let i = view.items.length - 1; i >= 0 && kept.length < WIRE_ITEMS; i--) {
    const item = slimItem(view.items[i]);
    const size = JSON.stringify(item).length;
    if (kept.length > 0 && bytes + size > WIRE_BUDGET) break;
    bytes += size;
    kept.unshift(item);
  }
  return {
    ...view,
    omitted: view.omitted + (view.items.length - kept.length),
    items: kept,
    chats: view.chats.slice(0, WIRE_CHATS).map((chat) => ({
      ...chat,
      title: clipText(chat.title, 60),
      projectName: chat.projectName === null ? null : clipText(chat.projectName, 40),
    })),
    // Three at most. A path is cut only at the length Rust refuses anyway,
    // because the remove intent has to send it back whole.
    folders: view.folders.map((folder) => ({
      name: clipText(folder.name, 80),
      path: clipText(folder.path, MAX_FOLDER_PATH),
      label: clipText(folder.label, 80),
    })),
    folderNotice: view.folderNotice === null ? null : clipText(view.folderNotice, 200),
    // The store holds ten at most. Each keeps as many words as a reply does,
    // since Stop puts them back in the box.
    queue: view.queue.slice(0, 10).map((item) => ({
      ...item,
      text: clipText(item.text, WIRE_TEXT),
      attachments: item.attachments.slice(0, 4).map((picture) => ({ ...picture, fileName: clipText(picture.fileName, 80) })),
    })),
    // codexModels carries what the menu needs of the list.
    codexDetection: view.codexDetection.result
      ? { ...view.codexDetection, result: { ...view.codexDetection.result, models: [] } }
      : view.codexDetection,
    codexModels: view.codexModels
      .slice(0, 21)
      .map((model) => ({ value: model.value, label: clipText(model.label, 60), efforts: model.efforts.slice(0, 8) })),
  };
}
