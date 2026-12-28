/** For the smoke test: a stand-in for the model API that plays a script. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface ModelRequest {
  readonly authorization: string | undefined;
  readonly body: string;
}

export const toolUse = (id: string, name: string, input: object) => ({ type: "tool_use", id, name, input });
export const text = (content: string) => ({ type: "text", text: content });

/** Serves `reply`, which gets each request's body and returns the content blocks to send. */
export async function scriptedModel(reply: (body: string) => object[]) {
  const requests: ModelRequest[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      if (!request.url?.startsWith("/v1/messages") || request.url.includes("count_tokens")) {
        response.writeHead(404).end("{}");
        return;
      }
      requests.push({ authorization: request.headers.authorization, body });
      const content = reply(body);
      const stop_reason = content.some((block) => "input" in block) ? "tool_use" : "end_turn";
      const usage = { input_tokens: 1, output_tokens: 1 };
      response.writeHead(200, { "content-type": "text/event-stream" });
      const send = (type: string, data: object) =>
        response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      send("message_start", {
        message: {
          ...{ id: "msg_1", type: "message", role: "assistant", model: "scripted" },
          ...{ content: [], stop_reason: null, stop_sequence: null, usage },
        },
      });
      content.forEach((block, index) => {
        const { input, text, ...start } = block as { input?: object; text?: string };
        send("content_block_start", {
          index,
          content_block: input ? { ...start, input: {} } : { ...start, text: "" },
        });
        send("content_block_delta", {
          index,
          delta: input
            ? { type: "input_json_delta", partial_json: JSON.stringify(input) }
            : { type: "text_delta", text },
        });
        send("content_block_stop", { index });
      });
      send("message_delta", { delta: { stop_reason, stop_sequence: null }, usage });
      send("message_stop", {});
      response.end();
    });
  });
  const hostAddress = "127.0.0.1";
  await new Promise<void>((done) => server.listen(0, hostAddress, done));
  const { port } = server.address() as AddressInfo;
  /** The results the model was given for its tool calls, by call id. */
  const resultOf = (id: string) =>
    JSON.stringify(
      requests
        .flatMap(({ body }) => JSON.parse(body).messages)
        .flatMap(({ content }) => (Array.isArray(content) ? content : []))
        .find(({ type, tool_use_id }) => type === "tool_result" && tool_use_id === id),
    );
  const close = () => {
    server.closeAllConnections();
    server.close();
  };
  return { url: `http://${hostAddress}:${port}`, requests, resultOf, close };
}

/** The tools a request offered the model. */
export function toolsIn({ body }: ModelRequest): string[] {
  // An inert entry Claude Code adds: "never call this tool".
  return (JSON.parse(body).tools ?? [])
    .map(({ name }: { name: string }) => name)
    .filter((name: string) => name !== "DeferredToolPlaceholder")
    .sort();
}
