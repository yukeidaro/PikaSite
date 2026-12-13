// Sends the welcome email to people who have just logged in to PikaSite for the first time.
// Called by the database when someone's first login completes (see migrations/0005). No AI: the text is fixed.
// Without the two mail settings below it does nothing, so nobody is marked as written to.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import nodemailer from "npm:nodemailer@6";
import { createClient } from "npm:@supabase/supabase-js@2";
import { type MailLang, ownerNotice, SENDER, welcomeMessage } from "./message.ts";

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
// A short machine reason for the record. Never the address or the server's full reply.
const reason = (error: unknown) => String((error as { code?: string })?.code ?? (error as Error)?.name ?? "error").slice(0, 40);

Deno.serve(async (request) => {
  if (request.method !== "POST") return reply({ error: "method" }, 405);
  const token = request.headers.get("x-pikasite-hook") ?? "";
  const body = await request.json().catch(() => ({})) as { probe?: boolean };
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const user = Deno.env.get("PIKASITE_SMTP_USER")?.trim();
  const pass = Deno.env.get("PIKASITE_SMTP_PASS")?.replace(/\s/g, "");
  const configured = Boolean(user && pass);
  // Port 465: this platform does not allow outgoing connections on 25 or 587.
  const transport = () => nodemailer.createTransport({
    host: Deno.env.get("PIKASITE_SMTP_HOST")?.trim() || "smtp.gmail.com", port: 465, secure: true,
    auth: configured ? { user, pass } : undefined,
  });

  if (body.probe) {
    const allowed = await admin.rpc("pikasite_welcome_allowed", { p_token: token });
    if (allowed.error || allowed.data !== true) return reply({ error: "not allowed" }, 403);
    try { await transport().verify(); return reply({ configured, mail: "ok" }); }
    catch (error) { return reply({ configured, mail: "failed", reason: reason(error) }); }
  }

  if (!configured) {
    const allowed = await admin.rpc("pikasite_welcome_allowed", { p_token: token });
    return allowed.error || allowed.data !== true ? reply({ error: "not allowed" }, 403) : reply({ configured: false, sent: 0, failed: 0 });
  }
  const claim = await admin.rpc("pikasite_welcome_claim", { p_token: token });
  if (claim.error) return reply({ error: "not allowed" }, 403);
  const people = (claim.data ?? []) as { user_id: string; email: string; lang: MailLang; signed_up: string }[];
  if (!people.length) return reply({ configured, sent: 0, failed: 0 });

  const mail = transport();
  const from = Deno.env.get("PIKASITE_MAIL_FROM")?.trim() || SENDER.address;
  const sent: { email: string; signedUp: string }[] = [];
  let failed = 0;
  for (const person of people) {
    const lang: MailLang = person.lang === "en" ? "en" : "ja";
    let note = "sent";
    try {
      await mail.sendMail({ from: { name: SENDER[lang], address: from }, to: person.email, replyTo: from, ...welcomeMessage(lang) });
      sent.push({ email: person.email, signedUp: person.signed_up });
    } catch (error) { failed++; note = reason(error); }
    await admin.rpc("pikasite_welcome_mark", { p_token: token, p_user: person.user_id, p_sent: note === "sent", p_note: note });
  }
  if (sent.length) {
    const owner = Deno.env.get("PIKASITE_OWNER_NOTICE")?.trim() || from;
    await mail.sendMail({ from: { name: "PikaSite", address: from }, to: owner, ...ownerNotice(sent) }).catch(() => undefined);
  }
  return reply({ configured, sent: sent.length, failed });
});
