export async function onRequestPost(context) {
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
