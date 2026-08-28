import { hashPassword, sendEmail, getVerificationEmailTemplate, corsHeaders, handleOptions } from './authUtils.js';

export async function onRequest(context) {
  const optionsResponse = handleOptions(context.request);
  if (optionsResponse) return optionsResponse;

  if (context.request.method !== "POST") {
    return new Response(JSON.stringify({
      code: "METHOD_NOT_ALLOWED",
      message: "Method not allowed"
    }), {
      status: 405,
      headers: { "Content-Type": "application/json", ...corsHeaders }
    });
  }

  try {
    const { request, env } = context;
    const db = env.DB;
    if (!db) {
      return new Response(JSON.stringify({
        code: "INTERNAL_ERROR",
        message: "Database binding DB is missing."
      }), {
        status: 500,
        headers: { "Content-Type": "application/json", ...corsHeaders }
      });
    }

    const body = await request.json();
    const name = body.name || body.username || "User";
    const email = body.email || body.username;
    const password = body.password;
    const confirmPassword = body.confirmPassword || body.password;

    // 1. Validation
    if (!email || !password) {
      return new Response(JSON.stringify({
        code: "VALIDATION_ERROR",
        message: "Email and password are required."
      }), {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsHeaders }
      });
    }

    if (password !== confirmPassword) {
      return new Response(JSON.stringify({
        code: "VALIDATION_ERROR",
        message: "Passwords do not match."
      }), {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsHeaders }
      });
    }

    if (password.length < 6) {
      return new Response(JSON.stringify({
        code: "VALIDATION_ERROR",
        message: "Password must be at least 6 characters."
      }), {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsHeaders }
      });
    }

    const cleanEmail = email.trim().toLowerCase();

    // 2. Check for existing user by normalized email
    const existingUser = await db.prepare("SELECT id FROM users WHERE LOWER(email) = ?").bind(cleanEmail).first();
    if (existingUser) {
      return new Response(JSON.stringify({
        code: "USER_ALREADY_EXISTS",
        message: "An account with this email already exists."
      }), {
        status: 409,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders }
      });
    }

    // 3. Hash password
    const pwdHash = await hashPassword(password);
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    const codeExpires = Date.now() + 24 * 60 * 60 * 1000; // 24 hours
    const userId = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    // 4. Save user to DB inside try/catch for duplicate constraint handling
    try {
      await db.prepare(
        "INSERT INTO users (id, full_name, email, password_hash, is_verified, verification_code, verification_code_expires, created_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?)"
      )
      .bind(userId, name.trim(), cleanEmail, pwdHash, code, codeExpires, nowIso)
      .run();
    } catch (dbErr) {
      if (dbErr.message && (dbErr.message.includes("UNIQUE") || dbErr.message.includes("already exists") || dbErr.message.includes("duplicate"))) {
        return new Response(JSON.stringify({
          code: "USER_ALREADY_EXISTS",
          message: "An account with this email already exists."
        }), {
          status: 409,
          headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders }
        });
      }
      throw dbErr;
    }

    // Create empty tracker data row
    await db.prepare("INSERT OR IGNORE INTO tracker_data (user_id) VALUES (?)").bind(userId).run();

    // Generate session JWT token
    const jwtSecret = env.JWT_SECRET || "default_jwt_secret";
    const token = await signJwt({
      sub: userId,
      email: cleanEmail,
      name: name.trim(),
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000
    }, jwtSecret);

    return new Response(JSON.stringify({
      success: true,
      token,
      user: {
        id: userId,
        name: name.trim(),
        email: cleanEmail,
        is_verified: true
      }
    }), {
      status: 201,
      headers: { "Content-Type": "application/json", ...corsHeaders }
    });

  } catch (error) {
    console.error("Cloudflare Worker Registration Error:", error);
    return new Response(JSON.stringify({
      code: "INTERNAL_ERROR",
      message: "The request could not be completed."
    }), {
      status: 500,
      headers: { "Content-Type": "application/json", ...corsHeaders }
    });
  }
}
