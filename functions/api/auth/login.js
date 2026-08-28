import { verifyPassword, signJwt, corsHeaders, handleOptions } from './authUtils.js';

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
    const email = body.email || body.username;
    const password = body.password;

    if (!email || !password) {
      return new Response(JSON.stringify({
        code: "VALIDATION_ERROR",
        message: "Email and password are required."
      }), {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsHeaders }
      });
    }

    const cleanEmail = email.trim().toLowerCase();

    // 1. Fetch user from DB by normalized email
    const user = await db.prepare("SELECT * FROM users WHERE LOWER(email) = ?").bind(cleanEmail).first();
    if (!user) {
      return new Response(JSON.stringify({
        code: "INVALID_CREDENTIALS",
        message: "The email or password is incorrect."
      }), {
        status: 401,
        headers: { "Content-Type": "application/json", ...corsHeaders }
      });
    }

    // 2. Verify password
    const passwordMatch = await verifyPassword(password, user.password_hash);
    if (!passwordMatch) {
      return new Response(JSON.stringify({
        code: "INVALID_CREDENTIALS",
        message: "The email or password is incorrect."
      }), {
        status: 401,
        headers: { "Content-Type": "application/json", ...corsHeaders }
      });
    }

    // 3. Generate JWT token
    const jwtSecret = env.JWT_SECRET || "default_jwt_secret";
    const userName = user.full_name || user.name || 'User';

    const payload = {
      sub: user.id,
      email: user.email,
      name: userName,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000 // 7 days expiration
    };

    const token = await signJwt(payload, jwtSecret);

    return new Response(JSON.stringify({
      success: true,
      token,
      user: {
        id: user.id,
        name: userName,
        email: user.email,
        is_verified: true
      }
    }), {
      status: 200,
      headers: { "Content-Type": "application/json", ...corsHeaders }
    });

  } catch (error) {
    console.error("Cloudflare Worker Login Error:", error);
    return new Response(JSON.stringify({
      code: "INTERNAL_ERROR",
      message: "The request could not be completed."
    }), {
      status: 500,
      headers: { "Content-Type": "application/json", ...corsHeaders }
    });
  }
}
