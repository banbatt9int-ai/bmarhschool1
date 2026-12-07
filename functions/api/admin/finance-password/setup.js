export async function onRequestPost(context) {
  try {
    const { password, confirmPassword } = await context.request.json();

    // ১. পাসওয়ার্ড অন্তত ৬ অক্ষরের হতে হবে
    if (!password || password.length < 6) {
      return new Response(
        JSON.stringify({ error: "পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।" }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }

    // ২. দুটি পাসওয়ার্ড এক হতে হবে
    if (confirmPassword !== undefined && password !== confirmPassword) {
      return new Response(
        JSON.stringify({ error: "পাসওয়ার্ড দুটি মিলছে না।" }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }

    // ৩. SHA-256 হ্যাশ তৈরি ও সেভ করা
    const msgBuffer = new TextEncoder().encode(password);
    const hashBuffer = await crypto.subtle.digest("SHA-256", msgBuffer);
    const hashHex = Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    // এখানে আপনার ডাটাবেস (D1 বা KV) সেভ করার কোড বসান
    // await context.env.FINANCE_KV.put("admin_finance_password_hash", hashHex);

    return new Response(
      JSON.stringify({ success: true, message: "পাসওয়ার্ড সফলভাবে সংরক্ষণ করা হয়েছে।" }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: "সার্ভারে সমস্যা হয়েছে।" }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}
