export async function onRequestPost(context) {
  try {
    const { password } = await context.request.json();

    if (!password || password.length < 4) {
      return new Response(JSON.stringify({ error: "পাসওয়ার্ড অন্তত ৪ অক্ষরের হতে হবে" }), {
        status: 400,
        headers: { "Content-Type": "application/json" }
      });
    }

    // পাসওয়ার্ড সরাসরি প্লেইন টেক্সটে না রেখে SHA-256 হ্যাশ তৈরি করা হচ্ছে
    const msgBuffer = new TextEncoder().encode(password);
    const hashBuffer = await crypto.subtle.digest("SHA-256", msgBuffer);
    const hashHex = Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    // এখানেই আগের কমেন্টের জায়গায় KV-তে পাসওয়ার্ড সেভ করার লজিক বসানো হয়েছে
    await context.env.FINANCE_KV.put("admin_finance_password_hash", hashHex);

    return new Response(JSON.stringify({ success: true, message: "ফিন্যান্স পাসওয়ার্ড সফলভাবে সেট হয়েছে" }), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" }
    });
  }
}export async function onRequestPost(context) {
  try {
    const data = await context.request.json();
    const { password } = data;

    // এখানে আপনার ডাটাবেস (যেমন D1 বা KV) বা পাসওয়ার্ড সেভ করার লজিক লিখুন

    return new Response(JSON.stringify({ success: true, message: "Password setup complete" }), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" }
    });
  }
}
