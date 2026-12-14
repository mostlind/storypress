import { createSupabaseServiceClient } from "@/lib/supabase-server";
import { DEFAULT_REGENERATION_LIMIT } from "@/lib/stripe";

export const MAX_PORTRAITS_PRE_UNLOCK = 20;
export const MAX_PORTRAITS_POST_UNLOCK = 40;
export const MAX_FULL_BOOK_GENERATIONS = 3;

function isMissingRpcError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    error.message?.includes("Could not find the function") === true
  );
}

export async function consumeRegenerationQuota(
  projectId: string,
  cost: number = 1,
): Promise<
  | { ok: true; count: number; limit: number }
  | { ok: false; count: number; limit: number }
> {
  const service = createSupabaseServiceClient();
  const { data, error } = await service.rpc("consume_regeneration", {
    p_project_id: projectId,
    p_cost: cost,
  });

  if (!error) {
    const row = Array.isArray(data) ? data[0] : data;
    if (row && typeof row.regeneration_count === "number") {
      return {
        ok: true,
        count: row.regeneration_count,
        limit: row.regeneration_limit ?? DEFAULT_REGENERATION_LIMIT,
      };
    }

    const { data: current } = await service
      .from("projects")
      .select("regeneration_count, regeneration_limit")
      .eq("id", projectId)
      .single();
    return {
      ok: false,
      count: current?.regeneration_count ?? 0,
      limit: current?.regeneration_limit ?? DEFAULT_REGENERATION_LIMIT,
    };
  }

  if (!isMissingRpcError(error)) {
    throw new Error(`Failed to consume regeneration quota: ${error.message}`);
  }

  // Fallback before migration 20261214000000_security_rls_and_status.sql is applied
  console.warn(
    "[quotas] consume_regeneration RPC not found — falling back to non-atomic update until migration is applied.",
  );
  const { data: project } = await service
    .from("projects")
    .select("ebook_unlocked, regeneration_count, regeneration_limit")
    .eq("id", projectId)
    .single();

  const count = project?.regeneration_count ?? 0;
  const limit = project?.regeneration_limit ?? DEFAULT_REGENERATION_LIMIT;
  if (!project?.ebook_unlocked || count + cost > limit) {
    return { ok: false, count, limit };
  }

  await service
    .from("projects")
    .update({ regeneration_count: count + cost })
    .eq("id", projectId);

  return { ok: true, count: count + cost, limit };
}

export async function refundRegenerationQuota(
  projectId: string,
  cost: number = 1,
): Promise<void> {
  const service = createSupabaseServiceClient();
  const { error } = await service.rpc("refund_regeneration", {
    p_project_id: projectId,
    p_cost: cost,
  });

  if (!error) return;
  if (!isMissingRpcError(error)) {
    console.warn("[quotas] refund_regeneration failed:", error.message);
    return;
  }

  const { data: project } = await service
    .from("projects")
    .select("regeneration_count")
    .eq("id", projectId)
    .single();
  const current = project?.regeneration_count ?? 0;
  await service
    .from("projects")
    .update({ regeneration_count: Math.max(0, current - cost) })
    .eq("id", projectId);
}

export async function consumePortraitQuota(
  projectId: string,
  ebookUnlocked: boolean,
): Promise<{ ok: true; count: number; limit: number } | { ok: false; limit: number }> {
  const limit = ebookUnlocked
    ? MAX_PORTRAITS_POST_UNLOCK
    : MAX_PORTRAITS_PRE_UNLOCK;
  const service = createSupabaseServiceClient();
  const { data, error } = await service.rpc("consume_portrait_generation", {
    p_project_id: projectId,
    p_limit: limit,
  });

  if (!error) {
    if (typeof data === "number") {
      return { ok: true, count: data, limit };
    }
    return { ok: false, limit };
  }

  if (!isMissingRpcError(error)) {
    throw new Error(`Failed to consume portrait quota: ${error.message}`);
  }

  console.warn(
    "[quotas] consume_portrait_generation RPC not found — skipping DB portrait cap until migration is applied.",
  );
  return { ok: true, count: 0, limit };
}

export async function claimFullGenerationSlot(
  projectId: string,
  maxRuns: number = MAX_FULL_BOOK_GENERATIONS,
): Promise<
  | { ok: true; runCount: number }
  | { ok: false; reason: "already_generating" | "limit_reached" | "locked" }
> {
  const service = createSupabaseServiceClient();
  const { data, error } = await service.rpc("claim_full_generation", {
    p_project_id: projectId,
    p_max_runs: maxRuns,
  });

  if (!error) {
    if (typeof data === "number") {
      return { ok: true, runCount: data };
    }

    const { data: current } = await service
      .from("projects")
      .select("status, ebook_unlocked")
      .eq("id", projectId)
      .single();

    if (!current?.ebook_unlocked) return { ok: false, reason: "locked" };
    if (current.status === "generating") {
      return { ok: false, reason: "already_generating" };
    }
    return { ok: false, reason: "limit_reached" };
  }

  if (!isMissingRpcError(error)) {
    throw new Error(`Failed to claim full generation slot: ${error.message}`);
  }

  // Fallback before migration is applied
  const { data: current } = await service
    .from("projects")
    .select("status, ebook_unlocked")
    .eq("id", projectId)
    .single();

  if (!current?.ebook_unlocked) return { ok: false, reason: "locked" };
  if (current.status === "generating") {
    return { ok: false, reason: "already_generating" };
  }

  await service
    .from("projects")
    .update({ status: "generating" })
    .eq("id", projectId);

  return { ok: true, runCount: 1 };
}
