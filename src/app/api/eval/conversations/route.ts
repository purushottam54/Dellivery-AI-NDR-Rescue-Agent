import { NextRequest, NextResponse } from "next/server";
import { handleCreateEvalConversation } from "@/lib/eval/handlers";

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  return handleCreateEvalConversation(body);
}
