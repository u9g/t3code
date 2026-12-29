import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import type {
  ForkSessionOptions,
  ForkSessionResult,
  McpServerStatus as ClaudeMcpServerStatus,
  Options as ClaudeQueryOptions,
  PermissionMode,
  Query as ClaudeQuery,
  SDKMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ProviderCapabilities,
  OrchestrationV2ProviderSession,
} from "@t3tools/contracts/orchestrationV2";
import {
  defaultInstanceIdForDriver,
  ProviderDriverKind,
} from "@t3tools/contracts/providerInstance";
import type * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import type * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import type { McpProviderSessionConfig } from "@t3tools/provider-core/server/mcpSession";
import * as ProviderEventLoggers from "@t3tools/provider-core/server/ProviderEventLoggers";
import * as Cache from "effect/Cache";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { catalogMaxAgeMs } from "../../mcp/StdioCatalog.ts";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";

import * as ServerConfig from "../../config.ts";
import { isProcessAlive } from "../../serverRuntimeState.ts";
import type * as PortScanner from "../../preview/PortScanner.ts";
import type * as ProviderInstallationGate from "../../provider/ProviderInstallationGate.ts";

export const CLAUDE_PROVIDER = ProviderDriverKind.make("claudeAgent");
/** The query exited before the turn attached, so the prompt was never offered. */
export const CLAUDE_QUERY_ENDED_BEFORE_TURN_DETAIL =
  "Claude provider query ended before the turn could start.";
export const CLAUDE_DEFAULT_INSTANCE_ID = defaultInstanceIdForDriver(CLAUDE_PROVIDER);

export const ClaudeProviderCapabilities = {
  sessions: {
    supportsMultipleProviderThreadsPerSession: false,
    supportsModelSwitchInSession: true,
    supportsProviderSwitchingViaHandoff: true,
    supportsRuntimeModeSwitchInSession: false,
    pendingRequestsSurviveRestart: false,
  },
  threads: {
    canCreateEmptyThread: true,
    canReadThreadSnapshot: false,
    canRollbackThread: true,
    canForkThread: true,
    canForkFromTurn: true,
    canForkWhileSourceRunning: true,
    canForkFromSubagentThread: false,
    exposesNativeThreadId: true,
  },
  turns: {
    exposesNativeTurnId: false,
    emitsTurnStarted: true,
    emitsTurnCompleted: true,
    supportsInterrupt: true,
    supportsNativeResume: true,
    supportsActiveSteering: true,
    activeSteeringInterruptsTools: false,
    // A "next" steer waits in Claude Code until the compaction ends, then joins the same turn.
    activeSteeringDuringCompaction: true,
    supportsSteeringByInterruptRestart: false,
    supportsQueuedMessages: true,
    terminalStatusQuality: "strong",
  },
  streaming: {
    streamsAssistantText: true,
    streamsReasoning: true,
    streamsToolOutput: false,
    streamsPlanText: false,
    emitsMessageCompleted: true,
  },
  tools: {
    exposesToolItemIds: true,
    emitsToolStarted: true,
    emitsToolCompleted: true,
    emitsToolOutput: true,
    supportsMcpTools: true,
    supportsDynamicToolCallbacks: true,
    supportsBackgroundWait: true,
  },
  approvals: {
    supportsCommandApproval: true,
    supportsFileReadApproval: true,
    supportsFileChangeApproval: true,
    supportsApplyPatchApproval: false,
    approvalsHaveNativeRequestIds: true,
    approvalCallbacksAreLiveOnly: true,
    approvalsCanOriginateFromSubagents: true,
  },
  planning: {
    emitsPlanUpdated: true,
    emitsTodoList: true,
    emitsProposedPlan: true,
    supportsStructuredQuestions: true,
    planDeltasHaveItemIds: false,
  },
  subagents: {
    supportsSubagents: true,
    exposesSubagentThreadIds: false,
    emitsSubagentLifecycle: true,
    canWaitForSubagents: false,
    canCloseSubagents: false,
    canForkSubagentThread: false,
  },
  context: {
    acceptsSystemContext: true,
    acceptsDeveloperContext: true,
    acceptsSyntheticUserContext: true,
    canGenerateSummaries: true,
    canConsumeHandoffSummaries: true,
    supportsDeltaHandoff: true,
    supportsFullThreadHandoff: true,
    maxRecommendedHandoffChars: null,
  },
  checkpointing: {
    appCanCheckpointFilesystem: true,
    supportsNestedCheckpointScopes: true,
    providerCanRollbackConversation: true,
    providerRollbackReturnsSnapshot: true,
    providerCanReadConversationSnapshot: false,
  },
  identity: {
    nativeThreadIds: "strong",
    nativeTurnIds: "weak",
    nativeItemIds: "strong",
    nativeRequestIds: "strong",
  },
  runtimePolicy: {
    enforcement: "native",
  },
} satisfies OrchestrationV2ProviderCapabilities;

export type ClaudeFlagSettings = Parameters<ClaudeQuery["applyFlagSettings"]>[0];

export interface ClaudePermissionRule {
  readonly behavior: "allow" | "deny" | "ask";
  readonly rule: string;
  readonly notInEffect?: boolean | undefined;
}

export type ClaudeAgentSdkThreadIdentity =
  | {
      readonly sessionId: string;
      readonly resume?: never;
    }
  | {
      readonly sessionId?: never;
      readonly resume: string;
    };

export type ClaudeAgentSdkQueryOptions = Omit<
  ClaudeQueryOptions,
  "maxTurns" | "model" | "permissionMode" | "resume" | "sessionId" | "tools"
> & {
  readonly model: string;
  readonly tools: NonNullable<ClaudeQueryOptions["tools"]>;
  readonly permissionMode: NonNullable<ClaudeQueryOptions["permissionMode"]>;
} & ClaudeAgentSdkThreadIdentity;

export interface ClaudeAgentSdkQueryOpenInput {
  readonly forgetMcpTimeouts?: () => void;
  readonly retryMcpInBackground?: (name: string) => boolean;
  readonly mcpSession?: McpProviderSessionConfig | undefined;
  readonly resume?: true;
  /** A helper process beside the thread's agent: Force stop and OOM reports keep the agent's. */
  readonly untracked?: true;
  readonly options: ClaudeAgentSdkQueryOptions;
  readonly threadId: ThreadId;
  readonly providerSessionId: OrchestrationV2ProviderSession["id"];
  /** Reports the step the CLI is on before the turn can start, such as `mcp`; `undefined` ends it. */
  readonly onStartupPhase?: (phase: string | undefined) => Effect.Effect<void>;
}

export interface ClaudeAgentSdkQuerySession {
  readonly messages: Stream.Stream<SDKMessage, ClaudeAgentSdkQueryRunnerError>;
  readonly offer: (
    message: SDKUserMessage,
    onQueued?: () => void,
  ) => Effect.Effect<void, ClaudeAgentSdkQueryRunnerError>;
  readonly setModel: (model: string) => Effect.Effect<void, ClaudeAgentSdkQueryRunnerError>;
  readonly applyFlagSettings: (
    settings: ClaudeFlagSettings,
  ) => Effect.Effect<void, ClaudeAgentSdkQueryRunnerError>;
  readonly setPermissionMode: (
    mode: PermissionMode,
  ) => Effect.Effect<void, ClaudeAgentSdkQueryRunnerError>;
  readonly renameSession: (title: string) => Effect.Effect<void, ClaudeAgentSdkQueryRunnerError>;
  readonly stopTask: (taskId: string) => Effect.Effect<void, ClaudeAgentSdkQueryRunnerError>;
  readonly backgroundTasks: (
    toolUseId: string,
  ) => Effect.Effect<boolean, ClaudeAgentSdkQueryRunnerError>;
  readonly lostStdioRoute?: () => boolean;
  readonly retriedMcpServers?: ReadonlyArray<string>;
  readonly failedStdio?: () => ReadonlyArray<string>;
  readonly mcpServerStatus: Effect.Effect<
    ReadonlyArray<ClaudeMcpServerStatus>,
    ClaudeAgentSdkQueryRunnerError
  >;
  readonly readMcpResource: (input: {
    readonly server: string;
    readonly uri: string;
  }) => Effect.Effect<
    { readonly contents: ReadonlyArray<unknown> },
    ClaudeAgentSdkQueryRunnerError
  >;
  /** Starts an MCP server's sign-in. The CLI never opens a browser; null means none is needed. */
  readonly mcpAuthenticate: (
    server: string,
  ) => Effect.Effect<string | null, ClaudeAgentSdkQueryRunnerError>;
  /** Finishes it with the address the browser was sent to; the CLI checks its state. */
  readonly mcpSubmitOAuthCallbackUrl: (input: {
    readonly server: string;
    readonly callbackUrl: string;
  }) => Effect.Effect<void, ClaudeAgentSdkQueryRunnerError>;
  readonly reconnectMcpServer: (
    server: string,
  ) => Effect.Effect<void, ClaudeAgentSdkQueryRunnerError>;
  /** Runs an MCP tool without a model turn and returns the server's raw `CallToolResult`. */
  readonly callMcpTool: (input: {
    readonly tool: string;
    readonly arguments: Record<string, unknown>;
  }) => Effect.Effect<unknown, ClaudeAgentSdkQueryRunnerError>;
  /** Where Claude auto-compacts this session, or undefined with auto-compaction off. */
  readonly autoCompactThreshold?: Effect.Effect<number | undefined, ClaudeAgentSdkQueryRunnerError>;
  readonly claimBackgroundCompaction?: Effect.Effect<boolean>;
  readonly listPermissionRules: Effect.Effect<
    ReadonlyArray<ClaudePermissionRule>,
    ClaudeAgentSdkQueryRunnerError
  >;
  readonly interrupt: Effect.Effect<
    ClaudeQueryInterruptReceipt | void,
    ClaudeAgentSdkQueryRunnerError
  >;
  readonly close: Effect.Effect<void, ClaudeAgentSdkQueryRunnerError>;
  /** Completes once the CLI process has exited, after its last transcript write. */
  readonly exited?: Effect.Effect<void>;
  /**
   * Whether a server the thread's agent started, such as a dev server or a database, is listening.
   * Closing this process ends it. Scans the host's ports, so ask only before closing.
   */
  readonly hasListeningServer: Effect.Effect<boolean>;
  /** User MCP servers left out after Claude never finished registering them. */
  readonly unavailableMcpServers?: ReadonlyArray<string>;
  /** Shown once, as notices in the first turn that uses this query. */
  readonly startupNotices?: ReadonlyArray<string>;
}

/**
 * What a remote session reports for an interrupt: prompts still waiting behind
 * the aborted turn, and prompts it dropped because the interrupt cancelled them.
 */
export interface ClaudeQueryInterruptReceipt {
  readonly stillQueued: ReadonlyArray<string>;
  readonly cancelled: ReadonlyArray<string>;
}

const CLAUDE_CLOUD_FAILURES = {
  no_project_folder:
    "Claude Cloud runs on a project's GitHub repository, and this thread has no project folder. Start the thread from a project.",
  not_a_repository:
    "Claude Cloud needs a project backed by a GitHub repository, and this thread's folder is not a git repository. Start the thread in a project cloned from GitHub.",
  no_remote:
    "Claude Cloud works on a GitHub repository, and this project has no git remote. Push it to GitHub first.",
  not_github:
    "Claude Cloud works on GitHub repositories, and this project's git remote is not on github.com. Push the project to GitHub first.",
  repository_unreadable:
    "Claude Cloud could not read this project's git repository. Check that git works in the project's folder.",
  repository_not_chosen:
    "This thread has no project, and Claude could not tell which GitHub repository it is for. Name the repository (owner/name or a github.com link) in your message, or start the thread from a project.",
  repository_choice_failed:
    "This thread has no project, and Claude on this machine could not choose a GitHub repository for it. Check that `claude` runs here, or start the thread from a project.",
  no_environment:
    "Claude Cloud found no cloud environment to run in. Create one at https://claude.ai/code, or choose one in this provider's settings.",
  login_missing: "Claude Cloud needs a Claude login. Sign in with `claude auth login`.",
  login_no_sessions_scope:
    "This Claude login cannot use Claude Code cloud sessions. Sign in with a Claude subscription using `claude auth login`.",
  login_expired:
    "The Claude login has expired. Run `claude` once to refresh it, or sign in again with `claude auth login`.",
  login_unreadable:
    "Claude Cloud could not read the Claude login. Sign in again with `claude auth login`.",
  login_rejected:
    "Claude rejected the Claude login. Run `claude` once to refresh it, or sign in again with `claude auth login`.",
  login_refused:
    "Claude refused this login access to the Claude Code cloud session. Sign in with `claude auth login` to the account that started it.",
  session_archived:
    "This Claude Code cloud session was archived, so it can't take new messages. Start a new thread to keep going.",
  session_failed:
    "This Claude Code cloud session failed, so it can't take new messages. Start a new thread to keep going.",
  session_missing:
    "This Claude Code cloud session no longer exists. Start a new thread to keep going.",
  session_inactive:
    "This Claude Code cloud session is no longer active. Start a new thread to keep going.",
  session_start_timed_out:
    "The Claude Code cloud session did not start in time. Send the message again.",
  branch_not_found:
    "The Claude Code cloud session couldn't check out the branch from GitHub, so it never started. Check that the branch is pushed and still exists on GitHub, then start a new thread.",
  session_start_failed:
    "The Claude Code cloud environment failed to start, so this session can't run. Start a new thread to try again.",
  environment_deleted:
    "The cloud environment this Claude Code session runs in was deleted. Start a new thread to keep going.",
  fork_unsupported: "Claude Code cloud sessions cannot be forked.",
  message_not_prepared:
    "T3 Code could not prepare the message for the Claude Code cloud session. Send it again.",
  message_not_received: "The Claude Code cloud session did not receive the message. Send it again.",
  model_change_failed: "The Claude Code cloud session could not change the model. Try again.",
  settings_change_failed: "The Claude Code cloud session could not change its settings. Try again.",
  permission_mode_change_failed:
    "The Claude Code cloud session could not change the permission mode. Try again.",
  task_stop_failed: "The Claude Code cloud session could not stop the task. Try again.",
  backgrounding_failed:
    "The Claude Code cloud session could not move the task to the background. Try again.",
  interrupt_failed: "The Claude Code cloud session could not stop the turn. Try again.",
  control_timed_out: "The Claude Code cloud session did not answer in time. Try again.",
  connection_lost:
    "T3 Code lost its connection to the Claude Code cloud session. Send the message again to reconnect.",
  disconnected:
    "T3 Code disconnected from this Claude Code cloud session. Send the message again to reconnect.",
  sent_file_too_large:
    "A file the Claude Code cloud session sent is larger than T3 Code downloads (256 MB).",
  sent_file_unsaved: "T3 Code could not save a file the Claude Code cloud session sent.",
  rate_limited: "Claude Cloud is rate limiting requests. Try again soon.",
  request_failed: "Claude Cloud could not complete the request. Try again in a moment.",
  unexpected_response:
    "Claude Cloud sent a response T3 Code did not understand. Try again in a moment, or update T3 Code if it keeps happening.",
} as const;

export type ClaudeCloudFailureReason = keyof typeof CLAUDE_CLOUD_FAILURES;

export class ClaudeAgentSdkQueryRunnerError extends Schema.TaggedError<ClaudeAgentSdkQueryRunnerError>()(
  "ClaudeAgentSdkQueryRunnerError",
  {
    method: Schema.String,
    cause: Schema.Defect(),
    /**
     * Set by the cloud runner, whose failures the user can act on. Local SDK
     * and CLI failures have none and keep the generic message.
     */
    reason: Schema.optional(
      Schema.Literals(Object.keys(CLAUDE_CLOUD_FAILURES) as Array<ClaudeCloudFailureReason>),
    ),
  },
) {
  override get message(): string {
    return this.reason === undefined
      ? "Claude Agent SDK query failed."
      : CLAUDE_CLOUD_FAILURES[this.reason];
  }
}

export interface ClaudeAgentSdkSessionForkInput {
  readonly sessionId: string;
  /** `readHead: false` skips reading the whole copy back for its `headMessageId`. */
  readonly options: ForkSessionOptions & { readonly readHead?: boolean };
  readonly environment: NodeJS.ProcessEnv;
  readonly timeout?: Duration.Input;
  readonly threadId: ThreadId;
  readonly providerSessionId: OrchestrationV2ProviderSession["id"];
}

export interface ClaudeAgentSdkSubagentLookupInput {
  readonly sessionId: string;
  readonly agentId: string;
  readonly dir: string | null;
  readonly environment: NodeJS.ProcessEnv;
  readonly threadId: ThreadId;
  readonly providerSessionId: OrchestrationV2ProviderSession["id"];
}

// What a remote session is for, which `allocateSessionIdFor` creates it from.
export type ClaudeAgentSdkSessionAllocateInput = Pick<
  ProviderAdapter.ProviderAdapterEnsureThreadInput,
  "threadId" | "title" | "modelSelection" | "runtimePolicy" | "messageText"
>;

export interface ClaudeAgentSdkQueryRunnerShape {
  readonly allocateSessionId: Effect.Effect<string, ClaudeAgentSdkQueryRunnerError>;
  readonly open: (
    input: ClaudeAgentSdkQueryOpenInput,
  ) => Effect.Effect<ClaudeAgentSdkQuerySession, ClaudeAgentSdkQueryRunnerError>;
  readonly forkSession: (
    input: ClaudeAgentSdkSessionForkInput,
  ) => Effect.Effect<
    ForkSessionResult & { readonly headMessageId?: string },
    ClaudeAgentSdkQueryRunnerError
  >;
  readonly subagentLaunchToolUseId: (
    input: ClaudeAgentSdkSubagentLookupInput,
  ) => Effect.Effect<string | null, ClaudeAgentSdkQueryRunnerError>;
  /** The model a subagent's transcript says it ran on. */
  readonly subagentModel: (
    input: ClaudeAgentSdkSubagentLookupInput,
  ) => Effect.Effect<string | null, ClaudeAgentSdkQueryRunnerError>;
  readonly assertComplete: Effect.Effect<void, ClaudeAgentSdkQueryRunnerError>;
  /**
   * Used instead of `allocateSessionId` when present. A runner that hosts
   * sessions remotely creates the session here, so it gets what the session
   * is for; a local runner only needs a fresh id.
   */
  readonly allocateSessionIdFor?: (
    input: ClaudeAgentSdkSessionAllocateInput,
  ) => Effect.Effect<string, ClaudeAgentSdkQueryRunnerError>;
  /**
   * Fails when a remote session can no longer take turns (for example it was
   * archived elsewhere), so resuming falls back to a fresh session.
   */
  readonly checkResumable?: (
    nativeThreadId: string,
  ) => Effect.Effect<void, ClaudeAgentSdkQueryRunnerError>;
  /**
   * Saves a file a remote session sent the user with SendUserFile on this
   * machine, and returns its path. Only remote runners have such files.
   */
  readonly fetchSentFile?: (
    input: ClaudeAgentSdkSentFileInput,
  ) => Effect.Effect<string, ClaudeAgentSdkQueryRunnerError>;
}

export interface ClaudeAgentSdkSentFileInput {
  readonly threadId: ThreadId;
  readonly fileUuid: string;
  /** Where the file was in the session's container. */
  readonly path: string;
}

export class ClaudeAgentSdkQueryRunner extends Context.Service<
  ClaudeAgentSdkQueryRunner,
  ClaudeAgentSdkQueryRunnerShape
>()("t3/orchestration-v2/Adapters/ClaudeAdapterSupport/ClaudeAgentSdkQueryRunner") {}

export type ClaudeQueryRunnerLayerEnv =
  | ChildProcessSpawner.ChildProcessSpawner
  | FileSystem.FileSystem
  | SecureRandom.SecureRandom
  | Path.Path
  | PortScanner.PortDiscovery
  | ProviderEventLoggers.ProviderEventLoggers;

export type ClaudeAdapterDriverEnv =
  | ChildProcessSpawner.ChildProcessSpawner
  | ClaudeAgentSdkQueryRunner
  | SecureRandom.SecureRandom
  | FileSystem.FileSystem
  | IdAllocator.IdAllocatorV2
  | McpProviderSessions.McpProviderSessions
  | Path.Path
  | ProviderInstallationGate.ProviderInstallationGate
  | ServerConfig.ServerConfig;

const cleanClaudeCatalogs = Effect.fn("ClaudeAdapter.cleanCatalogs")(
  function* (directory: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const cutoff = (yield* Clock.currentTimeMillis) - catalogMaxAgeMs;
    for (const name of yield* fs.readDirectory(directory)) {
      const file = path.join(directory, name);
      const owner = /^settings-(\d+)-[a-f0-9-]{36}\.json$/.exec(name);
      if (owner) {
        // Older versions wrote these, and another server running one may share this directory.
        const pid = Number(owner[1]);
        if (pid === process.pid || !isProcessAlive(pid)) yield* fs.remove(file).pipe(Effect.ignore);
        continue;
      }
      if (!/^[a-f0-9]{64}(?:\.(?:stale|[a-f0-9-]{36}))?$/.test(name)) continue;
      const stat = yield* fs.stat(file).pipe(Effect.orElseSucceed(() => undefined));
      if (stat && Option.isSome(stat.mtime) && stat.mtime.value.getTime() <= cutoff)
        yield* fs.remove(file).pipe(Effect.ignore);
    }
  },
  (effect) => Effect.ignore(effect),
);

export const layerQueryRunner: Layer.Layer<
  ClaudeAgentSdkQueryRunner,
  never,
  ClaudeQueryRunnerLayerEnv
> = Layer.effect(
  ClaudeAgentSdkQueryRunner,
  Effect.gen(function* () {
    const services = yield* Effect.context<ClaudeQueryRunnerLayerEnv>();
    const state = yield* Effect.serviceOption(ServerConfig.ServerConfig);
    if (Option.isSome(state)) {
      const path = yield* Path.Path;
      yield* cleanClaudeCatalogs(path.join(state.value.stateDir, "mcp-catalogs")).pipe(
        Effect.repeat(Schedule.spaced("15 minutes")),
        Effect.forkScoped,
      );
    }
    let loaded: ClaudeAgentSdkQueryRunnerShape | undefined;

    const cache = yield* Cache.makeWith(
      (_key: "runner") =>
        Effect.tryPromise({
          try: () => import("./ClaudeAdapter.ts"),
          catch: (cause) => new ClaudeAgentSdkQueryRunnerError({ cause, method: "load" }),
        }).pipe(
          Effect.flatMap(({ makeClaudeQueryRunner }) =>
            // The layer's own context, as an eager build had: merging would keep the first caller's span.
            makeClaudeQueryRunner().pipe(Effect.setContext(services)),
          ),
          Effect.tap((runner) =>
            Effect.sync(() => {
              loaded = runner;
            }),
          ),
        ),
      {
        capacity: 1,
        timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero),
      },
    );

    const getRunner = Cache.get(cache, "runner");

    return ClaudeAgentSdkQueryRunner.of({
      // The loaded runner owns the `ClaudeAgentSdkQueryRunner.*` spans.
      allocateSessionId: Effect.flatMap(getRunner, (runner) => runner.allocateSessionId),
      open: Effect.fnUntraced(function* (input) {
        const runner = yield* getRunner;
        return yield* runner.open(input);
      }),
      forkSession: Effect.fnUntraced(function* (input) {
        const runner = yield* getRunner;
        return yield* runner.forkSession(input);
      }),
      subagentLaunchToolUseId: Effect.fnUntraced(function* (input) {
        const runner = yield* getRunner;
        return yield* runner.subagentLaunchToolUseId(input);
      }),
      subagentModel: Effect.fnUntraced(function* (input) {
        const runner = yield* getRunner;
        return yield* runner.subagentModel(input);
      }),
      assertComplete: Effect.suspend(() => (loaded ? loaded.assertComplete : Effect.void)),
    });
  }),
);
