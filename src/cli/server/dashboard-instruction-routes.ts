/** Read-only project instruction reports for the authenticated dashboard. */
import type { IncomingMessage, ServerResponse } from "node:http";
import { evaluateInstructions } from "../quality/instruction-evaluator.js";
import type { DashboardRouteContext } from "./dashboard-route-types.js";

/**
 * Serve a fresh report for an explicit project selection.
 * The returned handler writes response headers and JSON only for requests to this route.
 *
 * @param ctx - shared path policy and response writer for the current dashboard
 * @returns a handler that leaves unrelated requests for the remaining routes
 */
export function createInstructionRouteHandlers(ctx: DashboardRouteContext) {
  return {
    /** Write only the report or a fixed error. Return false to continue dispatch. */
    handleInstructionRequest: (
      req: IncomingMessage,
      url: URL,
      res: ServerResponse,
    ): boolean => {
      if (url.pathname !== "/api/instruction-evaluator") return false;
      if (req.method !== "GET") {
        res.setHeader("Allow", "GET");
        ctx.jsonResponse(res, 405, {
          error: "Use GET for instruction reports.",
        });
        return true;
      }
      const raw = url.searchParams.get("path");
      // The shared resolver defaults empty selections to the launch project.
      if (!raw?.trim()) {
        ctx.jsonResponse(res, 400, { error: "Select a project to evaluate." });
        return true;
      }
      res.setHeader("Cache-Control", "no-store");
      try {
        const project = ctx.validatedPath(raw, "project-read");
        ctx.jsonResponse(res, 200, evaluateInstructions(project));
      } catch (error) {
        // Validation and filesystem diagnostics can include private absolute paths.
        ctx.jsonResponse(res, ctx.responseStatusForError(error, 500), {
          error: "Could not evaluate this project.",
        });
      }
      return true;
    },
  };
}
