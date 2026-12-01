import * as fs from "fs";
import * as path from "path";
import type { Content, GenerateContentResponse, Part } from "@google/genai";

export interface PromptLog {
  write(
    name: string,
    contents: Content[],
    response: GenerateContentResponse,
  ): void;
}

function escapeHtml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderPart(part: Part): string {
  const notes: string[] = [];
  if (part.thought) notes.push("thought");
  if (part.mediaResolution?.level) notes.push(part.mediaResolution.level);
  if (part.thoughtSignature)
    notes.push(`thought signature (${part.thoughtSignature.length} chars)`);
  const note = notes.length
    ? `<div class="note">${escapeHtml(notes.join(" · "))}</div>`
    : "";

  if (part.text !== undefined)
    return `${note}<pre>${escapeHtml(part.text)}</pre>`;
  if (part.inlineData?.data) {
    const mime = escapeHtml(part.inlineData.mimeType ?? "image/jpeg");
    return `${note}<img src="data:${mime};base64,${part.inlineData.data}">`;
  }
  return `${note}<pre>${escapeHtml(JSON.stringify(part, null, 2))}</pre>`;
}

function renderContents(contents: Content[]): string {
  return contents
    .map((c, i) => {
      const role = escapeHtml(c.role ?? "user");
      const parts = (c.parts ?? []).map(renderPart).join("\n");
      return `<section class="${role}"><h3>#${i} ${role}</h3>${parts}</section>`;
    })
    .join("\n");
}

// Base64 payloads are already rendered as images above the JSON.
function stringifyWithoutBlobs(value: unknown) {
  return JSON.stringify(
    value,
    (key, v) =>
      (key === "data" || key === "thoughtSignature") &&
      typeof v === "string" &&
      v.length > 200
        ? `<${v.length} base64 chars>`
        : v,
    2,
  );
}

function renderHtml(
  name: string,
  contents: Content[],
  response: GenerateContentResponse,
) {
  const responseContent = response.candidates?.[0]?.content;
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>${escapeHtml(name)}</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 1100px; margin: 2rem auto; padding: 0 1rem; }
  section { border: 1px solid #ddd; border-radius: 8px; padding: 0.75rem 1rem; margin: 1rem 0; }
  section.model { background: #f3f7ff; }
  pre { white-space: pre-wrap; word-break: break-word; background: #fafafa; padding: 0.5rem; }
  img { max-width: 320px; margin: 0.25rem; border: 1px solid #ccc; vertical-align: top; }
  .note { font-size: 0.8rem; color: #777; }
</style></head><body>
<h1>${escapeHtml(name)}</h1>
<h2>Usage</h2>
<pre>${escapeHtml(stringifyWithoutBlobs(response.usageMetadata ?? null))}</pre>
<h2>Response</h2>
${responseContent ? renderContents([responseContent]) : "<p>No content</p>"}
<h2>Prompt (${contents.length} turns)</h2>
${renderContents(contents)}
<h2>Full response object</h2>
<pre>${escapeHtml(stringifyWithoutBlobs(response))}</pre>
</body></html>`;
}

// Writes one HTML file per response into a timestamped folder under
// PROMPT_LOG_DIR. Disabled when the variable is unset.
export function createPromptLog(label: string): PromptLog | null {
  const root = process.env.PROMPT_LOG_DIR;
  if (!root) return null;
  const dir = path.join(
    root,
    `${new Date().toISOString().replace(/[:.]/g, "-")}-${label}`,
  );

  return {
    write(name, contents, response) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(
          path.join(dir, `${name}.html`),
          renderHtml(name, contents, response),
        );
      } catch (err) {
        console.warn(
          `[prompt-log] Failed to write ${name}:`,
          (err as Error).message,
        );
      }
    },
  };
}
