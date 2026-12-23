import { NextRequest, NextResponse } from "next/server";
import { processCustomerTurn } from "@/lib/agent/state-machine";
import type { ConversationRecord, ShipmentContext } from "@/lib/agent/types";
import { decryptSecret } from "@/lib/crypto/secrets";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { TmsClient } from "@/lib/tms/client";

const LOCK_TTL_MS = 30_000;

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const supabase = createServerSupabaseClient();

  const { data: conv } = await supabase
    .from("conversations")
    .select("id, awb, status, state, taken_over_by")
    .eq("id", id)
    .maybeSingle();

  if (!conv) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const { data: messages } = await supabase
    .from("messages")
    .select("id, sender, body, created_at")
    .eq("conversation_id", id)
    .order("created_at", { ascending: true });

  return NextResponse.json({
    conversation: conv,
    messages: messages ?? [],
  });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  let body: { text?: string };
  try {
    body = (await req.json()) as { text?: string };
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) {
    return NextResponse.json({ error: "text is required" }, { status: 400 });
  }

  const supabase = createServerSupabaseClient();
  const nowDate = new Date();
  const nowIso = nowDate.toISOString();
  const lockUntilIso = new Date(nowDate.getTime() + LOCK_TTL_MS).toISOString();

  const { data: conv } = await supabase
    .from("conversations")
    .select(
      "id, shipment_id, awb, language, status, state, pending_action, pending_payload, tms_api_key_enc, taken_over_by, turn_count"
    )
    .eq("id", id)
    .maybeSingle();

  if (!conv) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // Acquire expiring lock
  const { data: locked } = await supabase
    .from("conversations")
    .update({ locked_until: lockUntilIso })
    .eq("id", id)
    .or(`locked_until.is.null,locked_until.lt.${nowIso}`)
    .select("id");

  if (!locked || locked.length === 0) {
    return NextResponse.json(
      { error: "Conversation is busy, please try again" },
      { status: 409 }
    );
  }

  try {
    // Only stay silent when a human ops agent has actually taken over;
    // if state is HANDOVER with no human takeover, the bot still handles clear requests.
    if (conv.taken_over_by) {
      await supabase.from("messages").insert({
        conversation_id: id,
        sender: "customer",
        body: text,
      });
      await supabase
        .from("conversations")
        .update({
          turn_count: (conv.turn_count ?? 0) + 1,
          updated_at: new Date().toISOString(),
        })
        .eq("id", id);
    } else {
      const apiKey = conv.tms_api_key_enc
        ? decryptSecret(conv.tms_api_key_enc)
        : process.env.TMS_API_KEY?.trim();

      if (!apiKey) {
        return NextResponse.json(
          { error: "TMS_API_KEY is not configured" },
          { status: 500 }
        );
      }

      const tms = new TmsClient({
        apiKey,
        baseUrl: process.env.TMS_BASE_URL,
      });

      const { data: shipment } = await supabase
        .from("shipments")
        .select(
          "id, awb, brand, reason_code, city, customer_phone, preferred_language"
        )
        .eq("id", conv.shipment_id)
        .single();

      if (!shipment) {
        return NextResponse.json(
          { error: "Shipment not found" },
          { status: 404 }
        );
      }

      await processCustomerTurn(
        { supabase, tms, now: nowDate },
        conv as ConversationRecord,
        shipment as ShipmentContext,
        text
      );
    }

    const [{ data: messages }, { data: updatedConv }] = await Promise.all([
      supabase
        .from("messages")
        .select("id, sender, body, created_at")
        .eq("conversation_id", id)
        .order("created_at", { ascending: true }),
      supabase
        .from("conversations")
        .select("id, awb, status, state, taken_over_by")
        .eq("id", id)
        .maybeSingle(),
    ]);

    return NextResponse.json({
      ok: true,
      conversation: updatedConv,
      messages: messages ?? [],
    });
  } finally {
    await supabase
      .from("conversations")
      .update({ locked_until: null })
      .eq("id", id);
  }
}
