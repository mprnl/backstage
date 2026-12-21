import type {
  ModuleAgentAction,
  ModuleAgent,
} from "@backstage/module-kit";

import { chatCompletion, type UnifiedMessage, type UnifiedToolCall } from "@/lib/ai-providers";
import { getModel } from "@/lib/app-config";
import { buildSystemPrompt } from "@/lib/chat-prompts";
import { tools, toolPolicy, runTool } from "@/lib/chat-tools";
import { describeToolAction } from "@/lib/kernel/describe-tool-action";
import { normalizeToolName } from "@/lib/chat-tool-aliases";
import { renderToolText } from "@/lib/tool-result";

export type AgentRunOutput = Awaited<ReturnType<ModuleAgent["run"]>>;

function renderResult(name: string, status: string, rendered: string): string {
  return `<tool_result name="${name}" status="${status}">\n${rendered}\n</tool_result>`;
}

function parseArgs(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function toolCallsToMessages(calls: readonly UnifiedToolCall[]): NonNullable<UnifiedMessage["tool_calls"]> {
  return calls.map((call) => ({
    id: call.id,
    type: "function",
    function: { name: call.name, arguments: call.arguments },
  }));
}

/**
 * Execute un tour d'agent Backstage avec le meme modele, le meme prompt
 * systeme, la meme memoire et tous les outils que le chat.
 *
 * Les outils de lecture sont executes pendant l'analyse. Tout outil qui ecrit
 * ou qui a un effet externe est seulement collecte et signale au modele comme
 * en attente de validation par mail ; il n'est jamais execute ici.
 */
export async function runAgent(input: {
  readonly prompt: string;
  readonly systemContext?: string;
  readonly maxIterations?: number;
}): Promise<AgentRunOutput> {
  const { primary: model } = await getModel("general");
  const baseSystem = await buildSystemPrompt("general", []);
  const system = input.systemContext?.trim()
    ? `${baseSystem}\n\n${input.systemContext.trim()}`
    : baseSystem;
  const messages: UnifiedMessage[] = [
    { role: "system", content: system },
    { role: "user", content: input.prompt },
  ];
  const maxIterations = input.maxIterations ?? 12;
  const actions: ModuleAgentAction[] = [];
  let finalText = "";

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    const result = await chatCompletion(model, messages, tools);
    messages.push({
      role: "assistant",
      content: result.content || null,
      ...(result.toolCalls.length > 0 ? { tool_calls: toolCallsToMessages(result.toolCalls) } : {}),
    });
    finalText = result.content.trim();
    if (result.toolCalls.length === 0) break;

    for (const call of result.toolCalls) {
      const name = normalizeToolName(call.name);
      const args = parseArgs(call.arguments);
      if (!args) {
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: renderResult(name, "error", renderToolText("error", "Arguments d'outil invalides (JSON).")),
        });
        continue;
      }
      const policy = toolPolicy(name);
      if (policy.write || policy.requiresConfirmation) {
        actions.push({
          name,
          arguments: args,
          argumentsJson: JSON.stringify(args),
          label: describeToolAction(name, args),
        });
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: renderResult(
            name,
            "blocked",
            renderToolText("blocked", `Action en attente de validation par mail : ${describeToolAction(name, args)}`)
          ),
        });
        continue;
      }
      const run = await runTool(name, args);
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        content: renderResult(name, run.status, run.rendered),
      });
    }
  }

  return { text: finalText, actions };
}
