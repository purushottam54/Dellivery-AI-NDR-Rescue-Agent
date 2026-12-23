import { NextRequest, NextResponse } from "next/server";
import { handleEvalMessage } from "@/lib/eval/handlers";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  return handleEvalMessage(id, body);
}
