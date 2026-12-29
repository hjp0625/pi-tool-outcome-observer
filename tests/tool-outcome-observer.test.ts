import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { fauxAssistantMessage, fauxToolCall, type ToolCall, type ToolResultMessage } from "@earendil-works/pi-ai";
import { obj, str } from "@earendil-works/pi-schema";
import { expect, it } from "vitest";
import { observeToolOutcomes, type ToolOutcome } from "../../examples/extensions/tool-outcome-observer.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import { createHarness, type Harness } from "./harness.ts";
import fixture from "./tool-outcome-fixture.json" with { type: "json" };

it.each(fixture.cases)("tool outcome observer: $name", async (scenario) => {
	const { toolCallId, toolName, prompt } = fixture;
	const dir = mkdtempSync(join(tmpdir(), "pi-outcome-"));
	const order: string[] = [];
	const outcomes: ToolOutcome[] = [];
	const executedTexts: string[] = [];
	let executions = 0;
	const schema = obj({ text: str() });
	const tool: AgentTool<typeof schema> = {
		name: toolName,
		label: "Echo probe",
		description: "Echo a text value for the experiment",
		parameters: schema,
		async execute(id, { text }) {
			executions++;
			executedTexts.push(text);
			order.push(`execute:${id}`);
			if (text === "throw") throw new Error("echo body failed");
			return { content: [{ type: "text", text: `echo:${text}` }], details: {} };
		},
	};

	let harness: Harness | undefined;
	try {
		const sessionManager = SessionManager.create(dir, dir);
		harness = await createHarness({
			sessionManager,
			tools: [tool],
			initialActiveToolNames: [toolName],
			extensionFactories: [
				(pi) => {
					pi.on("tool_execution_start", (event) => {
						order.push(`tool_execution_start:${event.toolCallId}`);
					});
					pi.on("tool_call", (event) => {
						order.push(`tool_call:${event.toolCallId}`);
					});
					pi.on("tool_result", (event) => {
						order.push(`tool_result:${event.toolCallId}`);
					});
					pi.on("tool_execution_end", (event) => {
						order.push(`tool_execution_end:${event.toolCallId}`);
					});
					observeToolOutcomes(pi, (outcome) => {
						outcomes.push(outcome);
					});
				},
			],
		});
		const modelResults: ToolResultMessage[] = [];
		const args: ToolCall["arguments"] = {};
		if (scenario.args.text !== undefined) args.text = scenario.args.text;
		harness.setResponses([
			fauxAssistantMessage([fauxToolCall(toolName, args, { id: toolCallId })], { stopReason: "toolUse" }),
			(context) => {
				modelResults.push(...context.messages.filter((message) => message.role === "toolResult"));
				return fauxAssistantMessage("Finished.");
			},
		]);
		await harness.session.prompt(prompt);

		const end = harness.eventsOfType("tool_execution_end").map((event) => ({
			toolCallId: event.toolCallId,
			toolName: event.toolName,
			isError: event.isError,
			content: event.result.content,
			hasDuration: event.durationMs !== undefined,
		}));
		const sessionFile = sessionManager.getSessionFile();
		expect(sessionFile).toBeDefined();
		if (sessionFile === undefined) throw new Error("Expected a persisted session");
		const restored = SessionManager.open(sessionFile)
			.buildSessionContext()
			.messages.filter((message) => message.role === "toolResult");
		const trace = { input: scenario.args, executions, executedTexts, order, end, outcomes, modelResults, restored };
		const traceDir = process.env.PI_COURSE_TRACE_DIR;
		if (traceDir) {
			writeFileSync(join(traceDir, `${scenario.name}.json`), `${JSON.stringify(trace, null, 2)}\n`);
			const lines = readFileSync(sessionFile, "utf8").trimEnd().split("\n");
			const sanitized = lines.map((line) => {
				const entry = JSON.parse(line);
				if (entry.type === "session") {
					if ("cwd" in entry) entry.cwd = "<temporary directory>";
					if ("cwdUri" in entry) entry.cwdUri = "file:///temporary-directory";
				}
				if (entry.type === "message" && entry.message.role === "system") {
					entry.message.sections = { redacted: "<machine-specific system prompt sections>" };
				}
				return JSON.stringify(entry);
			});
			writeFileSync(join(traceDir, `${scenario.name}.session.jsonl`), `${sanitized.join("\n")}\n`);
		}

		expect(executions).toBe(scenario.executions);
		const expectedText = "expectedText" in scenario ? scenario.expectedText : scenario.args.text;
		expect(executedTexts).toEqual(scenario.executions ? [expectedText] : []);
		const expectedOrder = [`tool_execution_start:${toolCallId}`];
		if (scenario.executions) {
			expectedOrder.push(`tool_call:${toolCallId}`, `execute:${toolCallId}`, `tool_result:${toolCallId}`);
		}
		expectedOrder.push(`tool_execution_end:${toolCallId}`);
		expect(order).toEqual(expectedOrder);
		expect(end).toHaveLength(1);
		expect(end[0]).toMatchObject({ toolCallId, toolName, isError: scenario.isError });
		expect(restored).toHaveLength(1);
		expect(restored[0]).toMatchObject({ toolCallId, toolName, isError: scenario.isError, content: end[0].content });
		expect(modelResults).toEqual(restored);
		if (scenario.name === "missing") {
			expect(end[0].content[0]).toMatchObject({ type: "text", text: expect.stringContaining("Validation failed") });
			expect(end[0].content[0]).toMatchObject({ text: expect.stringContaining("text") });
		}
		if (scenario.name === "body-error") {
			expect(end[0].content).toEqual([{ type: "text", text: "echo body failed" }]);
		}
		if (!scenario.isError) {
			expect(end[0].content).toEqual([{ type: "text", text: `echo:${expectedText}` }]);
		}
		expect(outcomes).toEqual([{ toolCallId, toolName, isError: scenario.isError }]);
	} finally {
		harness?.cleanup();
		rmSync(dir, { recursive: true });
	}
});
